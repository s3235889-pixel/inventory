import {sb,state,$,esc,money,dateTime,safeUrl,statusName,paymentName,deliveryName,toast,art,showDialog,closeDialog,fetchProducts,fetchSettings} from "./core.js";
import {openAdmin} from "./admin.js";

let cart={mode:"retail",items:[]};
try{const saved=JSON.parse(localStorage.getItem("dy-cart-v1")||"null");if(saved&&["retail","wholesale"].includes(saved.mode)&&Array.isArray(saved.items))cart={mode:saved.mode,items:saved.items.filter(x=>typeof x.id==="string"&&Number.isInteger(x.quantity)&&x.quantity>0).slice(0,30)}}catch{}
let category="all",query="",checkout=false,orderBusy=false;
const getProduct=id=>state.products.find(p=>p.id===id&&p.active);
const cartItems=()=>cart.items.map(item=>({p:getProduct(item.id),quantity:item.quantity})).filter(x=>x.p);
const saveCart=()=>{try{localStorage.setItem("dy-cart-v1",JSON.stringify(cart))}catch{}$("cartCount").textContent=cart.items.reduce((s,x)=>s+x.quantity,0)};
const currentPrice=p=>cart.mode==="wholesale"?p.wholesale_price:p.retail_price;
const totalInfo=()=>{const items=cartItems();let missing=items.some(x=>currentPrice(x.p)==null);return {missing,subtotal:missing?null:items.reduce((s,x)=>s+currentPrice(x.p)*x.quantity,0)}};
function renderProducts(){
 const products=state.products.filter(p=>p.active&&(category==="all"||p.category===category)&&(p.name+p.tagline+p.description+p.sku).toLowerCase().includes(query.toLowerCase()));
 $("resultCount").textContent=String(products.length).padStart(2,"0");
 $("productGrid").innerHTML=products.length?products.map(p=>{
   const price=currentPrice(p),soldout=p.stock_qty===0;
   return '<article class="product-card"><div class="product-image category-'+p.category+'">'+art(p)+'<span class="product-badge">'+(p.category==="ice"?"ICE INGREDIENTS":"RAMEN INGREDIENTS")+'</span></div><div class="product-info"><div class="product-category">'+(p.category==="ice"?"冰品甜點原料":"日式拉麵原料")+' · '+esc(p.specification||"規格洽詢")+'</div><div class="product-title"><h3><button data-product="'+p.id+'" style="font:inherit;letter-spacing:inherit;border:0;background:transparent;padding:0;text-align:left;color:inherit">'+esc(p.name)+'</button></h3><span class="arrow">↗</span></div><p class="product-tagline">'+esc(p.tagline||"嚴選專業原料")+'</p><div class="product-bottom"><div class="price '+(price==null?"price-quote":"")+'">'+(price==null?"歡迎詢價":money(price))+'<small>'+(cart.mode==="wholesale"?"批發採購"+(p.wholesale_min_qty?" · 最少"+p.wholesale_min_qty+"份":""):"零售採購")+'</small></div><button class="add-btn" data-add="'+p.id+'" '+(soldout?"disabled title=\"目前缺貨\"":"")+' aria-label="將'+esc(p.name)+'加入訂購清單">'+(soldout?"—":"+")+'</button></div></div></article>'
 }).join(""):'<div class="empty-state">尚無符合條件的商品，請試試其他分類或關鍵字。</div>';
 document.querySelectorAll("[data-filter]").forEach(b=>{b.classList.toggle("active",b.dataset.filter===category);b.setAttribute("aria-selected",String(b.dataset.filter===category))});
 document.querySelectorAll("[data-mode]").forEach(b=>b.classList.toggle("active",b.dataset.mode===cart.mode));
}
function setMode(mode){if(!["retail","wholesale"].includes(mode))return;cart.mode=mode;for(const it of cart.items){const p=getProduct(it.id);if(p&&mode==="wholesale")it.quantity=Math.max(it.quantity,p.wholesale_min_qty||1)}saveCart();renderProducts();if(!$("cartDrawer").hidden)renderCart();toast(mode==="wholesale"?"已切換批發模式":"已切換零售模式")}
function addToCart(id){const p=getProduct(id);if(!p){toast("商品目前無法訂購");return}if(p.stock_qty===0){toast("此商品目前缺貨");return}const start=cart.mode==="wholesale"?p.wholesale_min_qty||1:1;const item=cart.items.find(x=>x.id===id);const next=(item?item.quantity:0)+start;if(next>999||(p.stock_qty!==null&&next>p.stock_qty)){toast("訂購數量超過可售庫存");return}if(item)item.quantity=next;else cart.items.push({id,quantity:start});saveCart();renderCart();toast("已加入訂購清單 · "+p.name)}
function changeQuantity(id,delta){const item=cart.items.find(x=>x.id===id);const p=getProduct(id);if(!item||!p)return;const min=cart.mode==="wholesale"?p.wholesale_min_qty||1:1;const next=item.quantity+delta;if(next<min){toast("最低採購量為 "+min+" 份，可使用移除按鈕刪除");return}if(next>999||(p.stock_qty!==null&&next>p.stock_qty)){toast("超過可訂購數量");return}item.quantity=next;saveCart();renderCart()}
function removeCart(id){cart.items=cart.items.filter(x=>x.id!==id);saveCart();renderCart()}
function openCart(){checkout=false;$("cartDrawer").hidden=false;$("overlay").hidden=false;document.body.classList.add("no-scroll");renderCart()}
function closeCart(){$("cartDrawer").hidden=true;$("overlay").hidden=true;document.body.classList.remove("no-scroll");checkout=false}
function renderCart(){
 if($("cartDrawer").hidden)return;
 $("drawerTitle").textContent=checkout?"填寫訂購資料":"您的訂購清單";
 const items=cartItems(),{missing,subtotal}=totalInfo();
 if(!checkout){
  $("cartBody").innerHTML=items.length?items.map(({p,quantity})=>'<div class="cart-row"><div class="cart-thumb">'+esc(p.name.slice(0,1))+'</div><div><h4>'+esc(p.name)+'</h4><small>'+esc(p.specification||"規格洽詢")+'</small><div class="cart-qty"><button class="qty-btn" data-qty="'+p.id+'" data-delta="-1" aria-label="減少">−</button><span>'+quantity+'</span><button class="qty-btn" data-qty="'+p.id+'" data-delta="1" aria-label="增加">+</button></div></div><div class="cart-price">'+(currentPrice(p)==null?"待報價":money(currentPrice(p)*quantity))+'<button class="remove-btn" data-remove="'+p.id+'">移除</button></div></div>').join(""):'<div class="cart-empty"><div class="empty-icon">◌</div><h3>訂購清單還是空的</h3><p>探索喜歡的原料，加入後即可一次送出需求。</p><button class="btn-primary" id="browseFromCart">開始選購 →</button></div>';
  $("cartBottom").innerHTML=items.length?'<div class="drawer-total"><span>商品小計</span><b>'+(missing?"部分商品待報價":money(subtotal))+'</b></div><p class="drawer-notice">配送費用另行確認。未標售價之商品會以詢價方式處理；送出後不會立即扣款。</p><button class="btn-primary full" id="goCheckout">填寫訂購資料 <span>→</span></button>':'';
 }else{
  $("cartBody").innerHTML='<form id="checkoutForm" class="checkout-form"><h3>訂購人資料</h3><div class="checkout-nudge">目前為'+(cart.mode==="wholesale"?"批發合作":"一般零售")+'模式。送出後商行將確認報價、運費及付款安排。</div><div class="form-grid"><label class="field">聯絡人姓名 *<input name="name" required minlength="2" maxlength="80" autocomplete="name" placeholder="請輸入姓名"></label><label class="field">聯絡電話 *<input name="phone" required minlength="8" maxlength="18" type="tel" autocomplete="tel" placeholder="09xxxxxxxx"></label></div><label class="field">Email（選填）<input type="email" name="email" maxlength="180" autocomplete="email" placeholder="收取訂單聯繫資訊"></label><div class="form-grid"><label class="field">店家／公司名稱'+(cart.mode==="wholesale"?" *":"")+'<input name="company" maxlength="120" '+(cart.mode==="wholesale"?"required":"")+' placeholder="批發客戶請填寫"></label><label class="field">統一編號（選填）<input name="taxId" inputmode="numeric" maxlength="20" placeholder="8位統編"></label></div><h3>收貨與配送</h3><label class="field">配送方式 *<select name="delivery" id="deliverySelect"><option value="cold_delivery">低溫宅配（待確認）</option><option value="business_delivery">商業配送（待確認）</option><option value="pickup">自行取貨（待確認）</option></select></label><label class="field">收件地址 *<textarea name="address" id="addressInput" required maxlength="300" placeholder="縣市、區、道路、門牌、樓層"></textarea></label><label class="field">希望到貨日期（選填）<input name="date" type="date"></label><label class="field">其他需求（選填）<textarea name="note" maxlength="700" placeholder="例如需求規格、配送時段、固定補貨頻率等"></textarea></label><div class="checkout-nudge">訂單送出後才會由人員確認交易內容；此頁不收取信用卡或金流資料。</div><label class="field" style="display:block;font-size:12px;line-height:1.8"><input type="checkbox" required name="agree" style="width:auto;vertical-align:middle;accent-color:#58765d"> 我已閱讀並同意 <a href="./terms.html" target="_blank" rel="noopener" style="color:#557b61;text-decoration:underline">訂購須知與隱私說明</a></label></form>';
  $("cartBottom").innerHTML='<div class="drawer-total"><span>商品預估</span><b>'+(missing?"待報價":money(subtotal))+'</b></div><button type="submit" form="checkoutForm" class="btn-primary full" id="checkoutSubmit">'+(orderBusy?"送出中…":"送出訂購／詢價單")+' →</button><button class="link-btn full" id="backToCart">← 返回商品清單</button>';
 }
}
async function submitOrder(form){
 if(orderBusy||!cartItems().length)return;
 orderBusy=true;renderSubmitBusy(true);
 try{
  const f=new FormData(form);
  const lines=cartItems().map(x=>({id:x.p.id,quantity:x.quantity}));
  const customer={name:f.get("name"),phone:f.get("phone"),email:f.get("email"),company:f.get("company"),taxId:f.get("taxId"),delivery:f.get("delivery"),address:f.get("address"),date:f.get("date"),note:f.get("note")};
  if(customer.delivery!=="pickup"&&String(customer.address).trim().length<6)throw Error("請填寫完整收件地址");
  const {data,error}=await sb.rpc("dy_place_order",{p_customer:customer,p_lines:lines,p_type:cart.mode});
  if(error)throw error;
  cart.items=[];saveCart();closeCart();
  try{localStorage.setItem("dy-last-order-token",data.tracking_token)}catch{}
  showDialog('<div class="micro-title">ORDER RECEIVED</div><h2 class="dialog-heading">訂購需求已成功送出</h2><p class="dialog-subtext">商行將依訂購內容確認商品售價、配送與付款條件。<strong>本次尚未扣款。</strong> 請保存以下資訊，以便查詢進度。</p><div class="order-number">'+esc(data.order_no)+'</div><small>專屬訂單查詢碼（請妥善保管）</small><div class="tracking-token" id="createdToken">'+esc(data.tracking_token)+'</div><div class="dialog-actions"><button class="btn-primary" id="copyTrackingToken">複製查詢碼</button><button class="admin-btn" id="trackingAfterOrder">查看訂單進度</button></div>');
 }catch(e){toast("送出失敗："+(e.message||"請稍後再試"))}
 finally{orderBusy=false;renderSubmitBusy(false)}
}
function renderSubmitBusy(b){const btn=$("checkoutSubmit");if(btn){btn.disabled=b;btn.textContent=b?"送出中…":"送出訂購／詢價單 →"}}
function productDetail(id){const p=getProduct(id);if(!p)return;const price=currentPrice(p);showDialog('<div class="product-image category-'+p.category+'" style="height:240px;margin:-1px -1px 24px">'+art(p)+'</div><p class="micro-title">'+(p.category==="ice"?"ICE INGREDIENTS":"RAMEN INGREDIENTS")+'</p><h2 class="dialog-heading">'+esc(p.name)+'</h2><p class="dialog-subtext">'+esc(p.description||p.tagline)+'</p><div class="tracking-result"><div class="track-line"><span>規格</span><b>'+esc(p.specification||"待確認")+'</b></div><div class="track-line"><span>保存說明</span><b>'+esc(p.storage_note||"依包裝標示")+'</b></div><div class="track-line"><span>採購模式</span><b>'+(cart.mode==="wholesale"?"批發（單項至少 "+p.wholesale_min_qty+" 份）":"零售")+'</b></div><div class="track-line"><span>價格</span><b>'+money(price)+'</b></div></div><button data-add="'+p.id+'" class="btn-primary full">加入訂購清單 <span>+</span></button>')}
function applySettings(){const s=state.settings;$("announcementText").textContent=s.announcement||"以好食材，成就每一道好味道。";$("shippingNote").textContent=s.shipping_note||"低溫配送與運費將另行確認。";const contact=[];if(s.contact_phone)contact.push('<span>客服電話：'+esc(s.contact_phone)+'</span>');if(s.contact_email)contact.push('<a href="mailto:'+esc(s.contact_email)+'">'+esc(s.contact_email)+'</a>');if(s.line_url&&safeUrl(s.line_url))contact.push('<a href="'+esc(safeUrl(s.line_url))+'" target="_blank" rel="noopener">LINE 客服 ↗</a>');$("footerContact").innerHTML=contact.join(" · ")||"請透過線上訂購清單留下聯絡資料";}
function showTracking(){let token="";try{token=localStorage.getItem("dy-last-order-token")||""}catch{}showDialog('<p class="micro-title">ORDER TRACKING</p><h2 class="dialog-heading">訂單進度查詢</h2><p class="dialog-subtext">請輸入下單後取得的專屬查詢碼，以保護訂購人資料。</p><form id="trackingForm" class="tracking-form"><input id="trackingInput" required value="'+esc(token)+'" placeholder="輸入48碼訂單查詢碼" maxlength="48"><button type="submit" class="btn-primary">查詢</button></form><div id="trackingResult"></div>')}
async function trackOrder(form){const token=form.querySelector("input").value.trim();const n=$("trackingResult");n.textContent="查詢中…";try{const {data,error}=await sb.rpc("dy_track_order",{p_token:token});if(error)throw error;if(!data){n.innerHTML='<p style="color:#ad7d6f">找不到訂單，請確認查詢碼是否完整。</p>';return}const lines=(data.items||[]).map(x=>'<div class="track-line"><span>'+esc(x.name)+' × '+x.quantity+'</span><b>'+(x.price==null?"待報價":money(x.total))+'</b></div>').join("");n.innerHTML='<div class="tracking-result"><h4>訂單：'+esc(data.order_no)+'</h4><div class="track-line"><span>訂單狀態</span><b>'+esc(statusName[data.status]||data.status)+'</b></div><div class="track-line"><span>付款狀態</span><b>'+esc(paymentName[data.payment_status]||data.payment_status)+'</b></div>'+lines+'<div class="track-line"><span>商品小計</span><b>'+money(data.subtotal)+'</b></div><div class="track-line"><span>物流費</span><b>'+money(data.shipping_fee)+'</b></div><div class="track-line"><span>訂單總額</span><b>'+money(data.total)+'</b></div><div class="track-line"><span>配送物流</span><b>'+esc(data.carrier||"尚未安排")+'</b></div><div class="track-line"><span>物流單號</span><b>'+esc(data.tracking_no||"尚未產生")+'</b></div><small>建立時間：'+esc(dateTime(data.created_at))+'</small></div>'}catch(e){n.textContent="查詢失敗："+e.message}}
function copyToken(){const token=$("createdToken")?.textContent||"";if(!token)return;navigator.clipboard?.writeText(token).then(()=>toast("已複製查詢碼")).catch(()=>toast("請長按查詢碼複製"))}
async function bootstrap(){
 $("year").textContent=String(new Date().getFullYear());saveCart();
 const errors=[];
 try{await Promise.all([fetchProducts(),fetchSettings()])}catch(e){errors.push(e.message);try{await fetchProducts()}catch{}try{await fetchSettings()}catch{}}
 renderProducts();applySettings();
 if(errors.length)toast("部分資料載入失敗，請重新整理");
 if(location.hash==="#admin")openAdmin();
}
document.addEventListener("click",e=>{
 const el=e.target.closest("button,a");if(!el)return;
 if(el.id==="adminOpen"||el.id==="footerAdmin"){e.preventDefault();openAdmin();return}
 if(el.dataset.mode){setMode(el.dataset.mode);return}
 if(el.dataset.filter){category=el.dataset.filter;renderProducts();return}
 if(el.dataset.category){e.preventDefault();category=el.dataset.category;renderProducts();$("products").scrollIntoView({behavior:"smooth"});return}
 if(el.dataset.add){addToCart(el.dataset.add);if($("infoDialog").open)closeDialog();return}
 if(el.dataset.product){productDetail(el.dataset.product);return}
 if(el.dataset.qty){changeQuantity(el.dataset.qty,Number(el.dataset.delta));return}
 if(el.dataset.remove){removeCart(el.dataset.remove);return}
 if(el.id==="cartOpen"){openCart();return}
 if(el.id==="cartClose"||el.id==="overlay"){closeCart();return}
 if(el.id==="browseFromCart"){closeCart();$("products").scrollIntoView({behavior:"smooth"});return}
 if(el.id==="goCheckout"){if(!cart.items.length)return;checkout=true;renderCart();return}
 if(el.id==="backToCart"){checkout=false;renderCart();return}
 if(el.id==="dialogClose"){closeDialog();return}
 if(el.id==="copyTrackingToken"){copyToken();return}
 if(el.id==="trackingAfterOrder"){showTracking();return}
 if(el.id==="trackingOpen"||el.id==="footerTracking"){showTracking();return}
});
document.addEventListener("change",e=>{if(e.target.id==="deliverySelect"){const addr=$("addressInput");addr.required=e.target.value!=="pickup";addr.placeholder=e.target.value==="pickup"?"自取可不填地址":"縣市、區、道路、門牌、樓層"}});
document.addEventListener("submit",e=>{if(e.target.id==="checkoutForm"){e.preventDefault();submitOrder(e.target)}if(e.target.id==="trackingForm"){e.preventDefault();trackOrder(e.target)}});
$("productSearch").addEventListener("input",e=>{query=e.target.value.trim();renderProducts()});
$("infoDialog").addEventListener("click",e=>{if(e.target===$("infoDialog"))closeDialog()});
document.addEventListener("dy:productsUpdated",()=>{renderProducts();renderCart()});
document.addEventListener("dy:settingsUpdated",()=>applySettings());
bootstrap();
