import {sb,state,$,esc,money,dateTime,safeUrl,statusName,paymentName,deliveryName,toast,art,showDialog,closeDialog,csvDownload,fetchProducts,fetchSettings} from "./core.js";
let loading=false,busy=false,filterQuery="";
const byId=id=>state.orders.find(o=>o.id===Number(id));
const pById=id=>state.products.find(p=>p.id===id);
const allItems=order=>(order.dy_order_items||[]).slice().sort((a,b)=>a.id-b.id);
const noteTop=(title,subtitle="",actions="")=>'<div class="admin-title-row"><div><h1>'+title+'</h1><p>'+subtitle+'</p></div><div class="admin-toolbar">'+actions+'</div></div>';
const statusTag=o=>'<span class="status-pill '+esc(o.status)+'">'+esc(statusName[o.status]||o.status)+'</span>';
const statusOptions=(selected)=>Object.keys(statusName).map(x=>'<option value="'+x+'" '+(selected===x?"selected":"")+'>'+statusName[x]+'</option>').join("");
const paymentOptions=(selected)=>Object.keys(paymentName).map(x=>'<option value="'+x+'" '+(selected===x?"selected":"")+'>'+paymentName[x]+'</option>').join("");

export async function openAdmin(){
 $("siteHeader").hidden=true;$("storefront").hidden=true;$("footer").hidden=true;
 $("adminView").hidden=false;document.body.classList.remove("no-scroll");$("cartDrawer").hidden=true;$("overlay").hidden=true;
 try{if(location.hash!=="#admin")history.replaceState(null,"","#admin")}catch{}
 window.scrollTo(0,0);await verifyAdmin();
}
function backToShop(){
 $("adminView").hidden=true;$("siteHeader").hidden=false;$("storefront").hidden=false;$("footer").hidden=false;
 try{history.replaceState(null,"","#home")}catch{}window.scrollTo(0,0);
}
async function verifyAdmin(){
 try{
  const {data,error}=await sb.auth.getUser();if(error&&error.message!=="Auth session missing!")throw error;
  state.user=data?.user||null;
  state.isAdmin=false;
  if(state.user){const {data:admin,error:roleError}=await sb.rpc("dy_is_admin");if(roleError)throw roleError;state.isAdmin=!!admin}
  $("adminLogout").hidden=!state.user;
  $("adminAuth").hidden=state.isAdmin;$("adminLayout").hidden=!state.isAdmin;
  $("authForm").hidden=!!state.user;$("authSignup").hidden=!!state.user;$("claimBox").hidden=!state.user;
  if(state.isAdmin)await loadAdminData();
 }catch(e){toast("帳號檢查失敗："+e.message);$("adminAuth").hidden=false;$("adminLayout").hidden=true}
}
async function loadAdminData(){
 if(loading)return;loading=true;
 $("adminLayout").hidden=false;$("adminAuth").hidden=true;
 $("adminContent").innerHTML='<p class="admin-blank">正在載入管理資料…</p>';
 try{
  const [pr,or,sr]=await Promise.all([
   sb.from("dy_products").select("*").order("sort_order"),
   sb.from("dy_orders").select("*,dy_order_items(*)").order("created_at",{ascending:false}).limit(500),
   sb.from("dy_settings").select("*").eq("id",1).maybeSingle()
  ]);
  for(const r of [pr,or,sr])if(r.error)throw r.error;
  state.products=pr.data||[];state.orders=or.data||[];state.settings=sr.data||{};
  renderAdmin();document.dispatchEvent(new Event("dy:productsUpdated"));
 }catch(e){$("adminContent").innerHTML='<div class="admin-alert">資料載入失敗：'+esc(e.message)+'</div><button class="admin-btn" id="adminReload">重新載入</button>'}
 finally{loading=false}
}
function renderAdmin(){
 if(!state.isAdmin)return;
 document.querySelectorAll("[data-admin-tab]").forEach(b=>b.classList.toggle("active",b.dataset.adminTab===state.adminTab));
 if(state.selectedOrderId&&["orders","shipping"].includes(state.adminTab)){renderOrderDetail(state.selectedOrderId);return}
 if(state.editProductId!==null&&state.adminTab==="products"){renderProductForm();return}
 if(state.adminTab==="dashboard"){renderDashboard();return}
 if(state.adminTab==="orders"){renderOrders(false);return}
 if(state.adminTab==="shipping"){renderOrders(true);return}
 if(state.adminTab==="products"){renderProductList();return}
 if(state.adminTab==="settings"){renderSettings();return}
}
function orderTable(rows,shippingOnly=false){
 if(!rows.length)return '<div class="admin-empty">尚無符合條件的訂單</div>';
 return '<div class="table-wrap"><table class="admin-table"><thead><tr><th>訂單編號</th><th>客戶／店家</th><th>下單日期</th><th>類型</th><th>訂單狀態</th><th>金額</th>'+(shippingOnly?"<th>物流單號</th>":"")+'<th>操作</th></tr></thead><tbody>'+rows.map(o=>'<tr><td><strong>'+esc(o.order_no)+'</strong></td><td>'+esc(o.company_name||o.customer_name)+'<small>'+esc(o.customer_name)+'</small></td><td>'+esc(dateTime(o.created_at))+'</td><td>'+(o.order_type==="wholesale"?"批發":"零售")+'</td><td>'+statusTag(o)+'</td><td>'+money(o.total_amount)+'</td>'+(shippingOnly?"<td>"+esc(o.tracking_no||"待安排")+"</td>":"")+'<td><button class="admin-btn" data-admin-order="'+o.id+'">查看／處理</button></td></tr>').join("")+'</tbody></table></div>';
}
function renderDashboard(){
 const orders=state.orders,unhandled=orders.filter(o=>["new","quoted"].includes(o.status)).length,shipping=orders.filter(o=>["confirmed","preparing"].includes(o.status)).length,paid=orders.filter(o=>o.payment_status==="paid").reduce((a,o)=>a+(o.total_amount||0),0);
 $("adminContent").innerHTML=noteTop("營運總覽","大營商行 · 即時訂單摘要","<button class='admin-btn' id='adminReload'>重新整理 ↻</button>")+
 '<div class="stat-grid"><div class="stat-card"><small>近期訂單</small><b>'+orders.length+'</b><span>近 500 筆</span></div><div class="stat-card"><small>等待處理</small><b>'+unhandled+'</b><span>新訂單及待確認報價</span></div><div class="stat-card"><small>待備貨／安排</small><b>'+shipping+'</b><span>已確認尚未出貨</span></div><div class="stat-card"><small>已標記付款金額</small><b style="font-size:23px">'+money(paid)+'</b><span>近 500 筆已付款訂單</span></div></div>'+
 '<div class="admin-panel"><h2>最新訂單</h2>'+orderTable(orders.slice(0,8))+'</div><div class="admin-panel"><h2>快速管理</h2><div class="admin-toolbar"><button class="admin-btn primary" data-admin-tab="products">新增／調整商品</button><button class="admin-btn" data-admin-tab="shipping">管理出貨</button><button class="admin-btn" data-admin-tab="settings">設定聯絡與配送資訊</button></div></div>';
}
function renderOrders(shippingOnly){
 const list=state.orders.filter(o=>(!shippingOnly||["confirmed","preparing","shipped","completed"].includes(o.status))&&(state.adminOrderFilter==="all"||o.status===state.adminOrderFilter)&&(!filterQuery||[o.order_no,o.customer_name,o.company_name,o.phone,o.tracking_no].some(x=>String(x||"").toLowerCase().includes(filterQuery.toLowerCase()))));
 $("adminContent").innerHTML=noteTop(shippingOnly?"出貨管理":"訂單管理",shippingOnly?"查看備貨、已出貨訂單與物流單號":"檢視報價、訂單狀態、付款與客戶資料",'<button class="admin-btn" id="adminExportOrders">匯出 CSV（Excel 可開啟）</button><button class="admin-btn" id="adminReload">重新整理 ↻</button>')+
 '<div class="admin-panel"><div class="admin-toolbar" style="margin-bottom:16px"><select id="adminStatusFilter"><option value="all">全部狀態</option>'+statusOptions(state.adminOrderFilter)+'</select><input id="adminOrderSearch" value="'+esc(filterQuery)+'" placeholder="搜尋訂單／姓名／電話"><span style="font-size:11px;color:#9ca99e">共 '+list.length+' 筆</span></div>'+orderTable(list,shippingOnly)+'</div>';
}
function renderOrderDetail(id){
 const o=byId(id);if(!o){state.selectedOrderId=null;renderAdmin();return}
 const items=allItems(o);
 const isShipping=state.adminTab==="shipping";
 $("adminContent").innerHTML=noteTop("訂單 "+esc(o.order_no),"建立時間 "+esc(dateTime(o.created_at)),'<button class="admin-btn" id="adminBackOrders">← 返回'+(isShipping?"出貨":"訂單")+'清單</button>')+
 '<div class="admin-panel"><div class="order-detail-top"><strong>'+statusTag(o)+' <span class="status-pill">'+(o.order_type==="wholesale"?"批發":"零售")+'</span></strong><span style="font-size:12px;color:#879888">訂單序號：'+o.id+'</span></div><div class="order-meta">'+
 '<div><small>客戶名稱</small>'+esc(o.customer_name)+'</div><div><small>電話</small>'+esc(o.phone)+'</div><div><small>公司／店家</small>'+esc(o.company_name||"—")+'</div><div><small>統編</small>'+esc(o.tax_id||"—")+'</div><div><small>電子郵件</small>'+esc(o.email||"—")+'</div><div><small>配送方式</small>'+esc(deliveryName[o.delivery_method]||o.delivery_method)+'</div><div><small>收件地址</small>'+esc(o.shipping_address||"自行取貨")+'</div><div><small>希望到貨日</small>'+esc(o.desired_date||"—")+'</div><div style="grid-column:1/-1"><small>客戶備註</small>'+esc(o.note||"—")+'</div></div>'+
 '<h2>商品明細與報價</h2><form id="adminQuoteForm" data-order-id="'+o.id+'">'+items.map(x=>'<div class="quote-row"><div><strong>'+esc(x.product_name)+'</strong><small style="display:block;color:#9baca0">'+esc(x.specification)+' / SKU '+esc(x.sku)+'</small></div><b>×'+x.quantity+'</b><input data-quote-item="'+x.id+'" aria-label="'+esc(x.product_name)+'單價" type="number" min="0" max="200000000" step="1" placeholder="單價 NT$" value="'+(x.unit_price??"")+'"></div>').join("")+
 '<div class="form-grid" style="margin:18px 0"><label class="field">運費（未定留空）<input type="number" name="shipping_fee" min="0" max="200000" value="'+(o.shipping_fee??"")+'" placeholder="運費另計"></label><div><small>商品小計：'+money(o.items_subtotal)+'</small><br><strong>總額：'+money(o.total_amount)+'</strong></div></div><button class="admin-btn primary" type="submit">儲存報價與運費</button></form></div>'+
 '<div class="admin-panel"><h2>訂單狀態與庫存</h2><div class="admin-form"><label>變更狀態<select id="orderStatus">'+statusOptions(o.status)+'</select></label><div style="display:flex;align-items:end"><button class="admin-btn primary" id="saveOrderStatus" data-order-id="'+o.id+'">更新訂單狀態</button></div><div class="admin-notice" style="grid-column:1/-1">切換至「已確認／備貨中／已出貨／已完成」時，有限量庫存會在首次確認時扣除。取消訂單會返還已扣庫存。請先完成缺價品項的報價。</div></div></div>'+
 '<div class="admin-panel"><h2>物流、出貨與付款管理</h2><form id="adminShippingForm" data-order-id="'+o.id+'" class="admin-form"><label>物流公司／方式<input name="carrier" maxlength="120" value="'+esc(o.carrier)+'" placeholder="例如：低溫宅配"></label><label>物流追蹤單號<input name="tracking_no" maxlength="120" value="'+esc(o.tracking_no)+'" placeholder="追蹤編號"></label><label>付款狀態<select name="payment_status">'+paymentOptions(o.payment_status)+'</select></label><label class="wide">內部出貨備註<textarea name="admin_note" maxlength="2000">'+esc(o.admin_note)+'</textarea></label><div class="form-actions"><button class="admin-btn primary" type="submit">儲存出貨資料</button></div></form></div>';
}
function renderProductList(){
 const products=state.products;
 $("adminContent").innerHTML=noteTop("商品管理","可新增、編輯、調價、調整庫存與商品圖片",'<button class="admin-btn primary" id="adminNewProduct">＋ 上架新商品</button><button class="admin-btn" id="adminExportProducts">匯出商品表</button>')+
 '<div class="admin-panel">'+(products.length?'<div class="table-wrap"><table class="admin-table"><thead><tr><th>商品名稱／SKU</th><th>分類</th><th>零售價</th><th>批發價</th><th>庫存</th><th>狀態</th><th>管理</th></tr></thead><tbody>'+products.map(p=>'<tr><td><strong>'+esc(p.name)+'</strong><small>'+esc(p.sku)+'</small></td><td>'+(p.category==="ice"?"冰品原料":"拉麵原料")+'</td><td>'+money(p.retail_price)+'</td><td>'+money(p.wholesale_price)+'</td><td>'+(p.stock_qty===null?"不限量":p.stock_qty)+'</td><td><span class="status-pill '+(p.active?"confirmed":"canceled")+'">'+(p.active?"已上架":"已下架")+'</span></td><td><button class="admin-btn" data-admin-product="'+p.id+'">編輯</button> <button class="admin-btn" data-admin-toggle="'+p.id+'">'+(p.active?"下架":"重新上架")+'</button></td></tr>').join("")+'</tbody></table></div>':'<div class="admin-empty">尚未有商品，點選新增商品開始。</div>')+'</div><p class="admin-notice">* 正式售價未確認前請維持空白，網站會顯示「歡迎詢價」；規格、保存方式與食安標示需依實際商品填寫。</p>';
}
function renderProductForm(){
 const p=state.editProductId==="new"?null:pById(state.editProductId);const v=(k,def="")=>esc(p?.[k]??def),checked=k=>p?.[k]?"checked":"";
 $("adminContent").innerHTML=noteTop(p?"編輯商品":"上架新商品","所有更改儲存後同步到網站前台",'<button class="admin-btn" id="adminCancelProduct">← 返回商品管理</button>')+
 '<div class="admin-panel"><form class="admin-form" id="adminProductForm">'+
 '<label>商品名稱 *<input name="name" required maxlength="120" value="'+v("name")+'" placeholder="例如：芋泥"></label>'+
 '<label>商品編號 SKU *<input name="sku" required maxlength="60" value="'+v("sku")+'" placeholder="ICE-TARO-002"></label>'+
 '<label>商品分類 *<select name="category"><option value="ice" '+(p?.category==="ice"?"selected":"")+'>冰品原料</option><option value="ramen" '+(p?.category==="ramen"?"selected":"")+'>拉麵原料</option></select></label>'+
 '<label>商品規格<input name="specification" maxlength="120" value="'+v("specification")+'" placeholder="例如：1kg / 包"></label>'+
 '<label>零售單價 NT$（空白為詢價）<input name="retail_price" type="number" min="0" step="1" value="'+v("retail_price")+'" placeholder="待報價"></label>'+
 '<label>批發單價 NT$（空白為詢價）<input name="wholesale_price" type="number" min="0" step="1" value="'+v("wholesale_price")+'" placeholder="待報價"></label>'+
 '<label>批發最低數量<input name="wholesale_min_qty" type="number" min="1" max="999" required value="'+v("wholesale_min_qty",5)+'"></label>'+
 '<label>可售庫存（空白為不限量）<input name="stock_qty" type="number" min="0" step="1" value="'+v("stock_qty")+'" placeholder="不限量"></label>'+
 '<label class="wide">商品短標語<input name="tagline" maxlength="180" value="'+v("tagline")+'" placeholder="一句產品特色"></label>'+
 '<label class="wide">商品說明<textarea name="description" maxlength="3000" placeholder="原料特色、用途、相關說明">'+v("description")+'</textarea></label>'+
 '<label class="wide">保存與處理方式<textarea name="storage_note" maxlength="1000" placeholder="請依實際包裝標示填寫">'+v("storage_note")+'</textarea></label>'+
 '<label class="wide">商品照片網址（選填）<input name="image_url" type="url" value="'+v("image_url")+'" placeholder="https://..."></label>'+
 '<label class="wide">上傳商品照片（JPG、PNG、WebP，上限 5MB）<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>'+
 '<label>排序（數字愈小愈靠前）<input name="sort_order" type="number" value="'+v("sort_order",100)+'"></label>'+
 '<label>展示選項<div><label><input type="checkbox" name="active" '+(p?checked("active"):"checked")+'>上架顯示</label> <label><input type="checkbox" name="featured" '+checked("featured")+'>精選商品</label></div></label>'+
 '<div class="form-actions"><button type="button" class="admin-btn" id="adminCancelProduct">取消</button><button type="submit" class="admin-btn primary" id="adminSaveProduct">儲存商品</button></div></form></div>';
}
function renderSettings(){
 const s=state.settings||{},v=k=>esc(s[k]||"");
 $("adminContent").innerHTML=noteTop("商店設定","更改公告、客服聯絡與配送須知會同步到網站前台")+
 '<div class="admin-panel"><form id="adminSettingsForm" class="admin-form">'+
 '<label class="wide">網站公告<input name="announcement" maxlength="250" value="'+v("announcement")+'"></label>'+
 '<label>商行客服電話<input name="contact_phone" maxlength="70" value="'+v("contact_phone")+'" placeholder="輸入正式對外聯絡電話"></label>'+
 '<label>客服 Email<input name="contact_email" type="email" maxlength="180" value="'+v("contact_email")+'"></label>'+
 '<label class="wide">LINE 官方帳號連結<input name="line_url" type="url" value="'+v("line_url")+'" placeholder="https://lin.ee/..."></label>'+
 '<label class="wide">配送與運費公告<textarea name="shipping_note" maxlength="2000">'+v("shipping_note")+'</textarea></label>'+
 '<label class="wide">頁尾交易／食安提醒<textarea name="footer_note" maxlength="2000">'+v("footer_note")+'</textarea></label>'+
 '<div class="form-actions"><button class="admin-btn primary" type="submit">儲存設定</button></div></form></div>';
}
async function saveProduct(form){
 if(busy)return;busy=true;
 const btn=$("adminSaveProduct");if(btn)btn.disabled=true;
 try{
  const fd=new FormData(form);
  const optInt=key=>fd.get(key)===""?null:Number(fd.get(key));
  const obj={name:String(fd.get("name")).trim(),sku:String(fd.get("sku")).trim(),category:fd.get("category"),
   specification:String(fd.get("specification")||"").trim(),retail_price:optInt("retail_price"),
   wholesale_price:optInt("wholesale_price"),wholesale_min_qty:Number(fd.get("wholesale_min_qty")),
   stock_qty:optInt("stock_qty"),tagline:String(fd.get("tagline")||"").trim(),description:String(fd.get("description")||"").trim(),
   storage_note:String(fd.get("storage_note")||"").trim(),sort_order:Number(fd.get("sort_order")||100),
   active:fd.has("active"),featured:fd.has("featured"),image_url:String(fd.get("image_url")||"").trim()||null,updated_at:new Date().toISOString()};
  if(obj.image_url&&!safeUrl(obj.image_url))throw Error("照片網址必須是 https://");
  if(!obj.name||!obj.sku)throw Error("請輸入商品名稱與 SKU");
  const existing=state.editProductId!=="new"?state.editProductId:null;
  let result=existing?await sb.from("dy_products").update(obj).eq("id",existing).select("id").single():await sb.from("dy_products").insert(obj).select("id").single();
  if(result.error)throw result.error;
  const id=result.data.id;
  const file=fd.get("photo");
  if(file instanceof File&&file.size>0){
   if(file.size>5242880||!["image/jpeg","image/png","image/webp"].includes(file.type))throw Error("商品文字已儲存，圖片須為 JPG / PNG / WebP 且小於5MB");
   const ext={"image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[file.type];
   const path=id+"/"+crypto.randomUUID()+"."+ext;
   const uploaded=await sb.storage.from("dy-products").upload(path,file,{cacheControl:"3600",contentType:file.type,upsert:false});
   if(uploaded.error)throw Error("商品已儲存但圖片上傳失敗："+uploaded.error.message);
   const {data:urlData}=sb.storage.from("dy-products").getPublicUrl(path);
   const photoUpdate=await sb.from("dy_products").update({image_url:urlData.publicUrl}).eq("id",id);
   if(photoUpdate.error)throw photoUpdate.error;
  }
  toast("商品已成功儲存");state.editProductId=null;await loadAdminData();
 }catch(e){toast("儲存失敗："+e.message)}
 finally{busy=false;if($("adminSaveProduct"))$("adminSaveProduct").disabled=false}
}
async function saveQuote(form){
 const id=Number(form.dataset.orderId);
 const prices=[...form.querySelectorAll("[data-quote-item]")].filter(x=>x.value.trim()!=="").map(x=>({id:Number(x.dataset.quoteItem),price:Number(x.value)}));
 const fee=form.elements.shipping_fee.value.trim()===""?null:Number(form.elements.shipping_fee.value);
 await runTask(async()=>{const {error}=await sb.rpc("dy_admin_quote_order",{p_id:id,p_prices:prices,p_shipping_fee:fee});if(error)throw error;toast("報價與運費已儲存");await loadAdminData()});
}
async function saveShipping(form){
 const id=Number(form.dataset.orderId),fd=new FormData(form);
 const data={carrier:String(fd.get("carrier")||"").slice(0,120),tracking_no:String(fd.get("tracking_no")||"").slice(0,120),payment_status:String(fd.get("payment_status")),admin_note:String(fd.get("admin_note")||"").slice(0,2000)};
 await runTask(async()=>{const {error}=await sb.from("dy_orders").update(data).eq("id",id);if(error)throw error;toast("出貨／付款資料已儲存");await loadAdminData()});
}
async function saveSettings(form){
 const fd=new FormData(form),val=key=>String(fd.get(key)||"").trim();
 const data={announcement:val("announcement"),contact_phone:val("contact_phone"),contact_email:val("contact_email"),line_url:val("line_url"),shipping_note:val("shipping_note"),footer_note:val("footer_note"),updated_at:new Date().toISOString()};
 if(data.line_url&&!safeUrl(data.line_url)){toast("LINE 連結必須使用 https://");return}
 await runTask(async()=>{const {error}=await sb.from("dy_settings").update(data).eq("id",1);if(error)throw error;state.settings={...state.settings,...data};document.dispatchEvent(new Event("dy:settingsUpdated"));toast("商店設定已儲存")});
}
async function runTask(cb){if(busy)return;busy=true;try{await cb()}catch(e){toast("操作失敗："+e.message)}finally{busy=false}}
function exportOrders(){
 const rows=[["訂單編號","建立時間","客戶姓名","公司","電話","Email","統一編號","類型","配送方式","地址","狀態","付款狀態","商品","小計","運費","總額","物流公司","物流單號","客戶備註","內部備註"]];
 state.orders.forEach(o=>rows.push([o.order_no,dateTime(o.created_at),o.customer_name,o.company_name,o.phone,o.email,o.tax_id,o.order_type,deliveryName[o.delivery_method]||"",o.shipping_address,statusName[o.status]||o.status,paymentName[o.payment_status]||o.payment_status,allItems(o).map(x=>x.product_name+"×"+x.quantity).join(" / "),o.items_subtotal,o.shipping_fee,o.total_amount,o.carrier,o.tracking_no,o.note,o.admin_note]));
 csvDownload("大營商行_訂單_"+new Date().toISOString().slice(0,10)+".csv",rows);toast("訂單 CSV 已匯出");
}
function exportProducts(){const rows=[["SKU","名稱","分類","規格","零售價","批發價","批發最低量","庫存","上架","短標語","商品說明"]];state.products.forEach(p=>rows.push([p.sku,p.name,p.category,p.specification,p.retail_price,p.wholesale_price,p.wholesale_min_qty,p.stock_qty,p.active?"上架":"下架",p.tagline,p.description]));csvDownload("大營商行_商品_"+new Date().toISOString().slice(0,10)+".csv",rows)}
async function login(e){e.preventDefault();const email=$("authEmail").value.trim(),password=$("authPassword").value;if(!email||!password)return;const btn=$("authLoginBtn");btn.disabled=true;try{const {error}=await sb.auth.signInWithPassword({email,password});if(error)throw error;toast("登入成功");await verifyAdmin()}catch(err){toast("登入失敗："+err.message)}finally{btn.disabled=false}}
async function signup(){const email=$("authEmail").value.trim(),password=$("authPassword").value;if(!email||password.length<6){toast("請先輸入 Email 與至少6位數密碼");return}const redirect=location.origin+location.pathname+"#admin";try{const {data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:redirect}});if(error)throw error;if(data.session){toast("帳號已建立，請輸入管理員啟用碼");await verifyAdmin()}else toast("已送出驗證信，請前往信箱完成驗證，再回到網站登入")}catch(e){toast("註冊失敗："+e.message)}}
async function claimAdmin(){const code=$("claimCode").value.trim();if(!code){toast("請輸入一次性啟用碼");return}try{const {error}=await sb.rpc("dy_claim_admin",{p_code:code});if(error)throw error;$("claimCode").value="";toast("管理員啟用成功");await verifyAdmin()}catch(e){toast("啟用失敗："+e.message)}}
async function logout(){await sb.auth.signOut();state.user=null;state.isAdmin=false;state.orders=[];$("authPassword").value="";toast("已登出");await verifyAdmin()}
function addShippingTab(){const side=document.querySelector(".admin-sidebar");if(!side||side.querySelector('[data-admin-tab="shipping"]'))return;const btn=document.createElement("button");btn.dataset.adminTab="shipping";btn.innerHTML='↗ <span>出貨管理</span>';side.insertBefore(btn,side.querySelector(".admin-side-foot"))}
function switchTab(tab){state.adminTab=tab;state.selectedOrderId=null;state.editProductId=null;state.adminOrderFilter="all";filterQuery="";renderAdmin()}
document.addEventListener("click",e=>{
 if($("adminView").hidden)return;
 const el=e.target.closest("button");if(!el)return;
 if(el.id==="adminBack"){backToShop();return}
 if(el.id==="adminLogout"){logout();return}
 if(el.id==="authSignup"){signup();return}
 if(el.id==="claimBtn"){claimAdmin();return}
 if(el.dataset.adminTab){switchTab(el.dataset.adminTab);return}
 if(el.id==="adminReload"){loadAdminData();return}
 if(el.id==="adminNewProduct"){state.editProductId="new";renderAdmin();return}
 if(el.dataset.adminProduct){state.editProductId=el.dataset.adminProduct;renderAdmin();return}
 if(el.id==="adminCancelProduct"){state.editProductId=null;renderAdmin();return}
 if(el.dataset.adminOrder){state.selectedOrderId=Number(el.dataset.adminOrder);renderAdmin();return}
 if(el.id==="adminBackOrders"){state.selectedOrderId=null;renderAdmin();return}
 if(el.dataset.adminToggle){const p=pById(el.dataset.adminToggle);if(p&&confirm("確定要"+(p.active?"下架":"重新上架")+"「"+p.name+"」嗎？"))runTask(async()=>{const {error}=await sb.from("dy_products").update({active:!p.active,updated_at:new Date().toISOString()}).eq("id",p.id);if(error)throw error;toast("商品狀態已更新");await loadAdminData()});return}
 if(el.id==="saveOrderStatus"){const id=Number(el.dataset.orderId),status=$("orderStatus").value;runTask(async()=>{const {error}=await sb.rpc("dy_admin_set_status",{p_id:id,p_status:status});if(error)throw error;toast("訂單狀態已更新");await loadAdminData()});return}
 if(el.id==="adminExportOrders"){exportOrders();return}
 if(el.id==="adminExportProducts"){exportProducts();return}
});
document.addEventListener("submit",e=>{
 if($("adminView").hidden)return;
 if(e.target.id==="authForm"){login(e);return}
 if(e.target.id==="adminProductForm"){e.preventDefault();saveProduct(e.target);return}
 if(e.target.id==="adminQuoteForm"){e.preventDefault();saveQuote(e.target);return}
 if(e.target.id==="adminShippingForm"){e.preventDefault();saveShipping(e.target);return}
 if(e.target.id==="adminSettingsForm"){e.preventDefault();saveSettings(e.target);return}
});
document.addEventListener("change",e=>{if(e.target.id==="adminStatusFilter"){state.adminOrderFilter=e.target.value;renderAdmin()}});
document.addEventListener("input",e=>{if(e.target.id==="adminOrderSearch"){filterQuery=e.target.value;const s=e.target.selectionStart||0;renderAdmin();const inp=$("adminOrderSearch");inp.focus();inp.setSelectionRange(s,s)}});
addShippingTab();
