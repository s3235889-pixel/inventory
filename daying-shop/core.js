import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.10/+esm";
export const sb=createClient("https://rjetwgrelmvciatouwiw.supabase.co","sb_publishable_Zvf4B53wK4tXQAIWOGiaYQ_KSxVO5MZ",{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
export const state={products:[],settings:{},orders:[],user:null,isAdmin:false,adminTab:"dashboard",selectedOrderId:null,editProductId:null,adminOrderFilter:"all"};
export const $=id=>document.getElementById(id);
export const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const money=n=>n===null||n===undefined?"待報價":"NT$ "+Number(n).toLocaleString("zh-TW");
export const dateTime=d=>d?new Date(d).toLocaleString("zh-TW",{timeZone:"Asia/Taipei",hour12:false}):"—";
export const safeUrl=v=>{try{const u=new URL(v);return u.protocol==="https:"?u.href:""}catch{return ""}};
export const statusName={new:"新訂單",quoted:"已報價",confirmed:"已確認",preparing:"備貨中",shipped:"已出貨",completed:"已完成",canceled:"已取消"};
export const paymentName={unpaid:"未付款",awaiting:"待確認",paid:"已付款",refunded:"已退款"};
export const deliveryName={cold_delivery:"低溫宅配（待確認）",pickup:"自行取貨（待確認）",business_delivery:"商業配送（待確認）"};
let toastTimer=0;
export function toast(msg){const n=$("toast");n.textContent=String(msg||"操作完成");n.classList.add("visible");clearTimeout(toastTimer);toastTimer=setTimeout(()=>n.classList.remove("visible"),3600)}
export function art(p){
 const artType=p.sku==="ICE-TARO-001"?"bowl":p.sku==="ICE-BALL-001"?"bowl balls":p.sku==="RAM-NOODLE-001"?"plate":p.sku==="RAM-SOUP-001"?"packet":p.sku==="RAM-CHASHU-001"?"meat":p.sku==="RAM-TONKOTSU-001"?"jar":p.category==="ice"?"bowl":"packet";
 const url=safeUrl(p.image_url);
 const isGenerated=url.startsWith("https://s3235889-pixel.github.io/inventory/daying-shop/images/generated/");
 return url?'<img src="'+esc(url)+'" alt="'+esc(p.name)+(isGenerated?' 食材示意圖':' 商品照片')+'" loading="lazy" decoding="async">'+(isGenerated?'<span class="product-photo-note">AI 生成示意圖</span>':''):'<div class="product-art"><div class="art-shape '+artType+'"></div></div>';
}
export function showDialog(html){$("dialogContent").innerHTML=html;const d=$("infoDialog");if(!d.open)d.showModal()}
export function closeDialog(){$("infoDialog").close()}
export function csvDownload(filename,rows){const safe=s=>{let t=String(s??"");if(/^[=+\-@\t\r]/.test(t))t="'"+t;return '"'+t.replaceAll('"','""')+'"'};const body=rows.map(row=>row.map(safe).join(",")).join("\r\n");const blob=new Blob(["\ufeff",body],{type:"text/csv;charset=utf-8"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
export async function fetchProducts(){const {data,error}=await sb.from("dy_products").select("*").order("sort_order",{ascending:true}).order("created_at",{ascending:true});if(error)throw error;state.products=data||[];return state.products}
export async function fetchSettings(){const {data,error}=await sb.from("dy_settings").select("*").eq("id",1).maybeSingle();if(error)throw error;state.settings=data||{};return state.settings}
