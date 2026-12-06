/* No-login share-link roster.
   No credential is bundled into GitHub source. Read a random 256-bit key from URL fragment.
   Server enforces branch/role permissions. Treat the complete private URL like a password. */
(() => {
"use strict";
const API = "https://xgsoumyjrasuopprrfzy.supabase.co/functions/v1/roster-share";
const $ = id => document.getElementById(id);
const loginForm=document.getElementById("cloudLoginForm");
loginForm.innerHTML='<h1>☁️ 門市排班系統</h1>'+
 '<p>免輸入帳號及密碼，使用管理者提供的專屬網址即可存取授權分店。</p>'+
 '<p id="cloudLoginMsg" role="alert">正在連接雲端資料…</p>'+
 '<button type="submit" class="action-btn">↻ 重試連線</button>'+
 '<p>專屬連結具備資料存取權限，請勿公開轉傳。</p>';

let key="", branches=[],active=null,readonly=false,loading=false,busy=false;
let dirty=false,saving=false,revision=0,blocked=false,saveTimer=null,settingsTimer=null,lastSynced="";
const monthKeyOf=(y,m)=>String(y)+"-"+String(m);
const firstDate=(y=currentYear,m=currentMonth)=>String(y)+"-"+String(m).padStart(2,"0")+"-01";
const report=s=>{$("cloudStatus").textContent=(active?active.name+"｜":"")+s;};
function api(action, fields={}) {
 if(!/^[0-9a-f]{64}$/i.test(key))return Promise.reject(Error("無效的專屬連結"));
 return fetch(API,{method:"POST",headers:{"Content-Type":"application/json","x-roster-key":key},
   body:JSON.stringify({action,...fields}),cache:"no-store"})
  .then(async response=>{
   let value;try{value=await response.json();}catch{throw Error("雲端伺服器回應格式不正確");}
   if(!response.ok)throw Error(value.error||("雲端連線失敗："+response.status));
   return value;
  });
}
function allowed(){return !!active&&!readonly&&!busy&&!blocked;}
function guard(){if(allowed())return true;alert("目前尚未取得編輯權限，或正在讀取資料。");return false;}
function lockUi(){
 readonly=active?.role==="viewer";
 for(const e of document.querySelectorAll(".shift-select"))e.disabled=readonly||busy||blocked;
 for(const e of document.querySelectorAll(".roster-shift-trigger"))e.disabled=readonly||busy||blocked;
 for(const e of document.querySelectorAll(".drag-handle,.delete-person"))e.style.pointerEvents=readonly||busy||blocked?"none":"";
 for(const e of document.querySelectorAll(".controls button,.controls label[for='fileInput']")){
  if(e.id==="imageBtn"||e.textContent.includes("存檔"))continue;
  e.style.pointerEvents=readonly||busy||blocked?"none":"";
 }
 $("cloudBranch").disabled=busy||dirty||saving;
}
function snapshot(){
 syncCurrentViewToDB();
 const m=rosterDB[getMonthKey()]||{order:[],shifts:{}};
 const monthShifts={};
 for(const name of m.order){
  const values=m.shifts?.[name]||[];
  monthShifts[name]=Array.from({length:daysInMonth()},(_,i)=>String(values[i]||""));
 }
 const weeklyOffRules={};
 for(const name of m.order){
  const days=m.weeklyOffRules?.[name];
  if(Array.isArray(days)&&days.length)weeklyOffRules[name]=[...new Set(days)].sort((a,b)=>a-b);
 }
 return {order:[...m.order],shifts:monthShifts,weekly_off_rules:weeklyOffRules,month_start:firstDate()};
}
function fingerprint(s){return JSON.stringify({order:s.order,shifts:s.shifts,weekly_off_rules:s.weekly_off_rules});}
// Remove the redundant right-hand staff reference column from both screen and image export.
// Keep the left sticky name column, shift cells, and the monthly leave-statistics column.
const noRightNameStyle=document.createElement("style");
noRightNameStyle.textContent=[
 "#rosterTable td.stat-cell, #rosterTable thead th:last-child, "+
 "table.exporting td.stat-cell, table.exporting thead th:last-child {",
 "position:static;right:auto;left:auto;z-index:auto;",
 "border-left:.5px solid #d1d1d6;",
 "width:calc(var(--stat-w) * var(--zoom));",
 "min-width:calc(var(--stat-w) * var(--zoom));",
 "max-width:calc(var(--stat-w) * var(--zoom));",
 "}"
].join("");
document.head.append(noRightNameStyle);
function removeRightReferenceName(){
 const dateRow=$("dateRow"), dayRow=$("dayRow");
 if(dateRow?.lastElementChild?.textContent==="人員" &&
    dateRow.children.length>2) dateRow.lastElementChild.remove();
 if(dayRow?.lastElementChild?.textContent==="人名" &&
    dayRow.children.length>2) dayRow.lastElementChild.remove();
 for(const row of $("rosterBody").rows){
   const finalCell=row.lastElementChild;
   if(finalCell && !finalCell.classList.contains("stat-cell"))
     finalCell.remove();
 }
}
const baseRender=window.renderCalendar;
window.renderCalendar=function(...args){
 baseRender(...args);
 removeRightReferenceName();
 lockUi();
};
function refreshFromMemory(){renderCalendar();lockUi();}
function changed(){
 if(!active||readonly||loading)return;
 const current=fingerprint(snapshot());
 if(current===lastSynced)return;
 dirty=true;report("變更尚未儲存…");
 clearTimeout(saveTimer);saveTimer=setTimeout(()=>{void saveMonth();},450);
}
window.saveToLocalStorage=function(){changed();};
async function saveMonth(){
 clearTimeout(saveTimer);
 if(saving||loading||!dirty||!active||readonly||blocked)return;
 saving=true;const branch=active,payload=snapshot(),sent=fingerprint(payload),expected=revision;
 dirty=false;report("正在同步…");
 try{
  const value=await api("save",{branch_id:branch.id,month_start:payload.month_start,
    expected_revision:expected,order:payload.order,shifts:payload.shifts,weekly_off_rules:payload.weekly_off_rules});
  revision=Number(value.revision);
  lastSynced=sent;
  report("已儲存到雲端 ✓");
 }catch(e){
  dirty=true;blocked=true;
  const conflict=/REVISION_CONFLICT|40001/.test(e.message);
  const message=conflict?
   "其他裝置已修改同一個月份。為避免覆蓋資料，已暫停儲存；請先使用「存檔」備份 JSON，再按「更新」重新讀取。":
   "無法儲存到雲端："+e.message+"。請先使用「存檔」備份 JSON，再按「更新」重新嘗試。";
  report(message);alert(message);
 }finally{
  saving=false;lockUi();
  if(dirty&&!blocked)setTimeout(()=>void saveMonth(),0);
 }
}
async function ensureSaved(){
 if(dirty&&!blocked)await saveMonth();
 return !dirty&&!saving&&!blocked;
}
async function readMonth(y,m){
 if(!active)return;
 loading=true;busy=true;lockUi();report("正在讀取班表…");
 try{
  const value=await api("month",{branch_id:active.id,month_start:firstDate(y,m)});
  currentYear=y;currentMonth=m;rosterDB={};
  rosterDB[monthKeyOf(y,m)]={order:value.order||[],shifts:value.shifts||{},weeklyOffRules:value.weekly_off_rules||{}};
  revision=Number(value.revision||0);
  historyStack=[];updateUndoButton();
  view.start=1;view.end=daysInMonth();view.all=true;
  dirty=false;blocked=false;
  refreshFromMemory();lastSynced=fingerprint(snapshot());
  window.dispatchEvent(new Event("roster:month-loaded"));
  report("班表已載入 ✓");
 }catch(e){report(e.message);throw e;}
 finally{loading=false;busy=false;lockUi();}
}
function mapType(t){
 const fallback=defaultShifts.find(item=>item.val===t.code);
 return {val:t.code,label:t.label,bgColor:t.bg_color ||fallback?.bgColor,
   isCustom:Boolean(t.is_custom),isOff:Boolean(t.is_off),
   isFavorite:Boolean(t.is_favorite),sortOrder:Number(t.sort_order||0)};
}
async function readBranch(branch){
 if(!branch)return;
 if(!await ensureSaved())return;
 active=branch;busy=true;loading=true;lockUi();report("正在讀取分店設定…");
 try{
  const value=await api("branch",{branch_id:branch.id});
  shifts=value.shift_types.map(mapType);
  if(!shifts.some(s=>s.val===""))shifts.unshift(JSON.parse(JSON.stringify(defaultShifts[0])));
  if(value.settings){
   applyZoom(Number(value.settings.zoom));applyCellWidth(Number(value.settings.cell_width));
  }
  await readMonth(currentYear,currentMonth);
  document.body.classList.remove("cloud-locked");
  $("cloudLogin").hidden=true;
  $("cloudBranch").value=branch.id;
  window.dispatchEvent(new Event("roster:branch-loaded"));
  report(branch.role==="viewer"?"只讀模式":"免登入雲端同步 ✓");
 }finally{loading=false;busy=false;lockUi();}
}
async function start(){
 try{
  const params=new URLSearchParams(location.hash.slice(1));
  key=params.get("key")||"";
  if(!/^[0-9a-f]{64}$/i.test(key)){
   $("cloudLoginMsg").textContent="請使用管理者提供的「專屬排班連結」開啟。一般網站網址不包含存取權限。";
   $("cloudLogin").hidden=false;return;
  }
  $("cloudLoginMsg").textContent="驗證專屬連結中…";
  const result=await api("bootstrap");
  branches=result.branches.map(b=>({...b,role:result.role}));
  if(!branches.length)throw Error("此連結沒有獲授權的分店");
  $("cloudBranch").replaceChildren();
  for(const b of branches)$("cloudBranch").add(new Option(b.name,b.id));
  const d=new Date();currentYear=d.getFullYear();currentMonth=d.getMonth()+1;
  await readBranch(branches[0]);
  $("cloudLoginMsg").textContent="";
 }catch(e){
  document.body.classList.add("cloud-locked");$("cloudLogin").hidden=false;
  $("cloudLoginMsg").textContent="連線失敗："+e.message;
  console.error("Roster share-link setup:",e);
 }
}
$("cloudLoginForm").addEventListener("submit",event=>{event.preventDefault();void start();});
$("cloudLogoutBtn").textContent="離開";
$("cloudLogoutBtn").addEventListener("click",()=>{
 if(dirty||saving){alert("尚有變更未同步；請先按「存檔」備份。");return;}
 location.replace(location.pathname+location.search);
});
$("cloudRefreshBtn").addEventListener("click",async()=>{
 if(dirty&&!confirm("有未同步的修改。請先按「存檔」備份；確定要放棄本機變更重新載入？"))return;
 dirty=false;blocked=false;
 try{await readBranch(active);}catch(e){alert("更新失敗："+e.message);}
});
$("cloudBranch").addEventListener("change",async()=>{
 if(!await ensureSaved()){$("cloudBranch").value=active.id;return;}
 try{await readBranch(branches.find(b=>b.id===$("cloudBranch").value));}
 catch(e){alert(e.message);$("cloudBranch").value=active.id;}
});
window.changeMonth=async delta=>{
 if(!active||busy)return;
 if(!await ensureSaved())return;
 const d=new Date(currentYear,currentMonth-1+delta,1);
 if(d.getFullYear()<1000||d.getFullYear()>9999)return;
 try{await readMonth(d.getFullYear(),d.getMonth()+1);$("tableContainer").scrollTo(0,0);}
 catch(e){alert(e.message);}
};
for(const name of ["updateShift","addNewPerson","deletePerson","undoAction"]){
 const old=window[name];
 window[name]=function(...args){if(!guard())return;return old(...args);};
}
window.importFromFile=input=>{
 input.value="";
 alert("雲端版目前只提供 JSON 備份匯出，避免直接匯入覆蓋其他分店或月份。");
};
window.addNewShift=async function(){
 if(!guard())return;
 const label=$("newShiftLabel").value.trim();
 if(!label){alert("請輸入班別名稱");return;}
 try{
  const value=await api("add_shift",{branch_id:active.id,label,bg_color:$("newShiftBgColor").value});
  shifts=value.shift_types.map(mapType);$("newShiftLabel").value="";
  renderShiftList();refreshFromMemory();
 }catch(e){alert("班別新增失敗："+e.message);}
};
window.deleteShift=async function(index){
 if(!guard())return;
 const item=shifts[index];if(!item||!item.isCustom)return;
 if(!confirm("確定刪除這個自訂班別？已有排班仍會保留原代碼。"))return;
 try{
  const value=await api("delete_shift",{branch_id:active.id,code:item.val});
  shifts=value.shift_types.map(mapType);
  renderShiftList();refreshFromMemory();
 }catch(e){alert("刪除班別失敗："+e.message);}
};
function savePrefs(){
 if(!active||readonly||loading)return;
 clearTimeout(settingsTimer);
 settingsTimer=setTimeout(async()=>{
  try{await api("settings",{branch_id:active.id,cell_width:view.cellWidth,zoom:view.zoom});}
  catch(e){report("顯示設定未同步："+e.message);}
 },600);
}
const oldWidth=window.updateCellWidth;
window.updateCellWidth=function(value){
 if(!active||busy)return;
 loading=true;oldWidth(value);loading=false;savePrefs();
};
const oldZoom=window.updateZoom;
window.updateZoom=function(value){
 if(!active||busy)return;
 loading=true;oldZoom(value);loading=false;savePrefs();
};
const oldApplyZoom=window.applyZoom;
window.applyZoom=function(value){oldApplyZoom(value);if(!loading)savePrefs();};
window.addEventListener("online",()=>{if(dirty&&!blocked)void saveMonth();});
window.addEventListener("pagehide",()=>{if(dirty)console.warn("Roster has unsynced edits; export JSON before leaving.");});
// Expose only the authenticated share-link API wrapper; the random secret stays
// confined to this closure and is never placed in the public source code.
window.rosterCloudBridge={
  canEdit:()=>allowed(),
  getBranch:()=>active,
  hasUnsaved:()=>dirty||saving||blocked,
  ensureSaved:()=>ensureSaved(),
  request:(action,data={})=>{
    if(!allowed())return Promise.reject(Error("目前沒有編輯權限"));
    return api(action,{branch_id:active.id,...data});
  },
  setShiftTypes:(items)=>{
    if(!active)return;
    syncCurrentViewToDB();
    shifts=items.map(mapType);
    if(!shifts.some(item=>item.val===""))shifts.unshift(JSON.parse(JSON.stringify(defaultShifts[0])));
    renderShiftList();
    refreshFromMemory();
  }
};
void start();
})();
