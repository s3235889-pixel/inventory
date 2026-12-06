// No-login roster share-link API. Uses server-side service role credentials only.
// Requests must include a 256-bit randomly generated secret in x-roster-key.
import { createClient } from "npm:@supabase/supabase-js@2.95.3";
const baseUrl = Deno.env.get("SUPABASE_URL") || "";
const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const db = createClient(baseUrl, secret, {auth:{persistSession:false,autoRefreshToken:false}});
const validOrigin = (origin: string | null) =>
  !!origin && (/^https:\/\/s3235889-pixel\.github\.io$/.test(origin) || /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin));
function headers(origin: string|null) {
 const o=validOrigin(origin) ? origin! : "https://s3235889-pixel.github.io";
 return {"Access-Control-Allow-Origin":o,"Access-Control-Allow-Headers":"content-type,x-roster-key,apikey","Access-Control-Allow-Methods":"POST,OPTIONS","Vary":"Origin","Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"};
}
const result=(data:unknown,status:number,origin:string|null)=>new Response(JSON.stringify(data),{status,headers:headers(origin)});
function ensure<T>(r:{data:T|null,error:any}):T {if(r.error)throw Error(r.error.message);return r.data as T;}
const dateValid=(s:any)=>typeof s==="string" && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(s);
function nextMonth(month:string){const [y,m]=month.split("-").map(Number);const d=new Date(Date.UTC(y,m,1));return d.toISOString().slice(0,10);}
const longEnough=(s:any)=>typeof s==="string"&&/^[0-9a-f]{64}$/i.test(s);
const valString=(s:any,max:number)=>typeof s==="string"&&s.length<=max;
async function fingerprint(key:string) {
 const bytes=new TextEncoder().encode(key);
 return [...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function checkLink(req:Request) {
 const token=req.headers.get("x-roster-key")?.trim();
 if(!longEnough(token))throw Object.assign(Error("請使用有效的排班專屬連結"),{code:403});
 const hash=await fingerprint(token!);
 const key=ensure(await db.from("roster_access_keys").select("id,branch_id,role,active,expires_at").eq("token_hash",hash).maybeSingle());
 if(!key || !key.active || (key.expires_at && Date.parse(key.expires_at)<Date.now()))throw Object.assign(Error("連結無效或已停用"),{code:403});
 return {key,hash};
}
function authorized(key:any,branchId:any,edit=false){
 if(typeof branchId!=="string" || !/^[0-9a-f-]{36}$/i.test(branchId))throw Object.assign(Error("分店代碼不正確"),{code:400});
 if(key.branch_id && key.branch_id!==branchId)throw Object.assign(Error("沒有此分店權限"),{code:403});
 if(edit && key.role==="viewer")throw Object.assign(Error("此連結僅能檢視"),{code:403});
}
async function loadBranches(key:any) {
 let query=db.from("roster_branches").select("id,code,name,sort_order").order("sort_order");
 if(key.branch_id)query=query.eq("id",key.branch_id);
 return ensure(await query);
}
async function listShifts(branchId:string){
 const items=ensure(await db.from("roster_shift_types").select("code,label,bg_color,is_off,is_custom,is_favorite,sort_order").eq("branch_id",branchId).order("sort_order")) as any[];
 const group=(s:any)=>s.code===""?-1:s.is_favorite?0:s.label.startsWith("木")?1:2;
 return items.sort((a,b)=>group(a)-group(b) || a.sort_order-b.sort_order || a.label.localeCompare(b.label,"zh-Hant"));
}
async function settings(branchId:string){
 return ensure(await db.from("roster_display_settings").select("cell_width,name_width,zoom").eq("branch_id",branchId).maybeSingle());
}
async function loadMonth(branchId:string,month:string){
 const end=nextMonth(month);
 const [members,entries,rev,fixedRules]=await Promise.all([
   db.from("roster_month_staff").select("sort_order,staff_id,roster_people(name)").eq("branch_id",branchId).eq("month_start",month).order("sort_order"),
   db.from("roster_shift_entries").select("staff_id,shift_date,shift_code,roster_people(name)").eq("branch_id",branchId).gte("shift_date",month).lt("shift_date",end),
   db.from("roster_month_revisions").select("revision").eq("branch_id",branchId).eq("month_start",month).maybeSingle(),
   db.from("roster_month_fixed_preoff").select("staff_id,weekdays").eq("branch_id",branchId).eq("month_start",month)
 ]);
 const order:string[]=[];const byName:Record<string,string[]>={};
 for(const row of ensure(members) as any[]){
   const n=row.roster_people?.name;if(typeof n==="string"&&!order.includes(n)){order.push(n);byName[n]=[];}
 }
 for(const row of ensure(entries) as any[]){
   const n=row.roster_people?.name;if(typeof n!=="string")continue;
   if(!order.includes(n)){order.push(n);byName[n]=[];}
   byName[n][Number(row.shift_date.slice(8,10))-1]=row.shift_code;
 }
 // For a never-entered month, display active personnel inherited from the branch.
 if(!order.length && !(ensure(rev) as any)){
   const people=ensure(await db.from("roster_people").select("name").eq("branch_id",branchId).eq("is_active",true).order("sort_order")) as any[];
   for(const p of people)if(!order.includes(p.name)){order.push(p.name);byName[p.name]=[];}
 }
 const ids=new Map((ensure(members) as any[]).map((m:any)=>[m.staff_id,m.roster_people?.name]));
 const weeklyOffRules:Record<string,number[]>={};
 for(const rule of (ensure(fixedRules) as any[])){
   const name=ids.get(rule.staff_id);
   if(typeof name==="string") weeklyOffRules[name]=(rule.weekdays||[]).map(Number);
 }
 return {order,shifts:byName,weekly_off_rules:weeklyOffRules,revision:Number((ensure(rev) as any)?.revision||0)};
}
async function handler(req:Request):Promise<Response>{
 const origin=req.headers.get("Origin");
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:headers(origin)});
 if(req.method!=="POST")return result({error:"POST only"},405,origin);
 if(origin&&!validOrigin(origin))return result({error:"Invalid origin"},403,origin);
 if(!secret)return result({error:"Server is not configured"},503,origin);
 let key:any,hash:string;let input:any;
 try{
  if(Number(req.headers.get("content-length")||0)>200000)return result({error:"Request too large"},413,origin);
  input=await req.json();
  ({key,hash}=await checkLink(req));
  const action=String(input?.action||"");
  if(action==="bootstrap"){
   return result({branches:await loadBranches(key),role:key.role},200,origin);
  }
  const branch=input?.branch_id;authorized(key,branch,action!=="month"&&action!=="branch");
  if(action==="branch"){
   const [types,prefs]=await Promise.all([listShifts(branch),settings(branch)]);
   return result({shift_types:types,settings:prefs},200,origin);
  }
  if(action==="month"){
   if(!dateValid(input?.month_start))return result({error:"Invalid month"},400,origin);
   return result(await loadMonth(branch,input.month_start),200,origin);
  }
  if(action==="save"){
   if(!dateValid(input?.month_start)||!Array.isArray(input?.order)||typeof input?.shifts!=="object" || !input.shifts||Array.isArray(input.shifts))return result({error:"Invalid payload"},400,origin);
   if(input.order.length>200||Object.keys(input.shifts).length>250)return result({error:"Too much data"},413,origin);
   const rev=Number(input.expected_revision);
   if(!Number.isSafeInteger(rev)||rev<0)return result({error:"Invalid revision"},400,origin);
   // Older browser versions may send no weekly_off_rules field. Preserve their
   // existing choices rather than unintentionally removing them on save.
   let fixedRules=input.weekly_off_rules;
   if(fixedRules===undefined){
     fixedRules={};
     const [monthPeople,monthRules]=await Promise.all([
       db.from("roster_month_staff").select("staff_id,roster_people(name)").eq("branch_id",branch).eq("month_start",input.month_start),
       db.from("roster_month_fixed_preoff").select("staff_id,weekdays").eq("branch_id",branch).eq("month_start",input.month_start)
     ]);
     const names=new Map((ensure(monthPeople) as any[]).map(p=>[p.staff_id,p.roster_people?.name]));
     const activeNames=new Set(input.order);
     for(const rule of (ensure(monthRules) as any[])){
       const name=names.get(rule.staff_id);
       if(typeof name==="string"&&activeNames.has(name))fixedRules[name]=rule.weekdays;
     }
   }
   if(!fixedRules||typeof fixedRules!=="object"||Array.isArray(fixedRules))return result({error:"Invalid weekly off rules"},400,origin);
   const next=ensure(await db.rpc("roster_save_month_v2_by_link",{
     p_key_hash:hash,p_branch_id:branch,p_month_start:input.month_start,
     p_expected_revision:rev,p_order:input.order,p_shifts:input.shifts,
     p_fixed_preoffs:fixedRules
   }));
   return result({revision:next},200,origin);
  }
  if(action==="add_shift"){
   if(!valString(input.label,100)||!input.label.trim()||!/^#[0-9a-f]{6}$/i.test(input.bg_color))return result({error:"Invalid shift"},400,origin);
   const code="custom-"+crypto.randomUUID();
   const previous=ensure(await db.from("roster_shift_types").select("sort_order").eq("branch_id",branch).order("sort_order",{ascending:false}).limit(1)) as any[];
   ensure(await db.from("roster_shift_types").insert({
     branch_id:branch,code,label:input.label.trim(),bg_color:input.bg_color,
     is_off:Boolean(input.is_off),is_custom:true,is_favorite:Boolean(input.is_favorite),
     sort_order:(Number(previous[0]?.sort_order||0)+1)
   }));
   return result({shift_types:await listShifts(branch)},200,origin);
  }
  if(action==="edit_shift"){
   if(!valString(input.code,100)||input.code==="" ||
      !valString(input.label,100)||!input.label.trim() ||
      !/^#[0-9a-f]{6}$/i.test(input.bg_color) ||
      typeof input.is_off!=="boolean"||typeof input.is_favorite!=="boolean")return result({error:"Invalid shift data"},400,origin);
   const isOff=["off","pre_off"].includes(input.code)?true:input.is_off;
   const updated=ensure(await db.from("roster_shift_types").update({
     label:input.label.trim(),bg_color:input.bg_color,
     is_off:isOff,is_favorite:input.is_favorite
   }).eq("branch_id",branch).eq("code",input.code).select("code")) as any[];
   if(!updated.length)return result({error:"Shift does not exist"},404,origin);
   return result({shift_types:await listShifts(branch)},200,origin);
  }
  if(action==="favorite_shift"){
   if(!valString(input.code,100)||input.code==="" ||typeof input.is_favorite!=="boolean")return result({error:"Invalid favorite"},400,origin);
   const updated=ensure(await db.from("roster_shift_types").update({is_favorite:input.is_favorite}).eq("branch_id",branch).eq("code",input.code).select("code")) as any[];
   if(!updated.length)return result({error:"Shift does not exist"},404,origin);
   return result({shift_types:await listShifts(branch)},200,origin);
  }
  if(action==="reorder_shifts"){
   const codes=input.codes;
   if(!Array.isArray(codes)||codes.length>300||codes.some((code:any)=>typeof code!=="string"||code.length>100)||
      new Set(codes).size!==codes.length)return result({error:"Invalid shift ordering"},400,origin);
   ensure(await db.rpc("roster_reorder_shift_types_by_link",{p_key_hash:hash,p_branch_id:branch,p_codes:codes}));
   return result({shift_types:await listShifts(branch)},200,origin);
  }
  if(action==="delete_shift"){
   if(!valString(input.code,100)||!input.code.startsWith("custom-"))return result({error:"Invalid shift code"},400,origin);
   const used=ensure(await db.from("roster_shift_entries").select("staff_id").eq("branch_id",branch).eq("shift_code",input.code).limit(1)) as any[];
   if(used.length)return result({error:"這個班別已有排班紀錄，請直接修改名稱或顏色。"},409,origin);
   ensure(await db.from("roster_shift_types").delete().eq("branch_id",branch).eq("code",input.code).eq("is_custom",true));
   return result({shift_types:await listShifts(branch)},200,origin);
  }
  if(action==="settings"){
   const width=Number(input.cell_width),zoom=Number(input.zoom);
   if(!Number.isInteger(width)||width<40||width>200||!Number.isFinite(zoom)||zoom<.3||zoom>1.6)return result({error:"Invalid display settings"},400,origin);
   ensure(await db.from("roster_display_settings").upsert({branch_id:branch,cell_width:width,zoom,name_width:120,updated_at:new Date().toISOString()}));
   return result({ok:true},200,origin);
  }
  return result({error:"Unknown action"},400,origin);
 }catch(e){
  const error=e instanceof Error?e.message:String(e);
  const status=(e as any)?.code === 403?403:(e as any)?.code===400?400:400;
  // Intentionally do not log link tokens.
  return result({error},status,origin);
 }
}
Deno.serve(handler);