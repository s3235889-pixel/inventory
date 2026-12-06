/* Supabase dedicated roster cloud adapter. No secret keys in public JS. */
(() => {
"use strict";
const api=window.supabase.createClient("https://xgsoumyjrasuopprrfzy.supabase.co","sb_publishable_Uj1xHvGTdIVK8KVAcd5Q8A_M9uShHfo");
const el=id=>document.getElementById(id);
let active=null, memberships=[],readonly=false,busy=false,loading=false,dirty=false,saving=false,revision=0,blockSave=false,timer=null,prefsTimer=null;
const localSave=window.saveToLocalStorage;
const status=s=>{el("cloudStatus").textContent=(active?active.name+"｜":"")+s;};
const check=result=>{if(result.error)throw Error(result.error.message);return result.data;};
const monthStart=()=>String(currentYear)+"-"+String(currentMonth).padStart(2,"0")+"-01";
const monthKeyFor=(y,m)=>String(y)+"-"+String(m);
const endDate=(y,m)=>{const d=new Date(y,m,1);return String(d.getFullYear())+"-"+String(d.getMonth()+1).padStart(2,"0")+"-01";};
const canEdit=()=>!!active&&!readonly&&!busy;
function guard(){if(canEdit())return true;alert("目前未登入、僅有檢視權限或正在載入。");return false;}
function lockInputs(){
  readonly=active?.role==="viewer";
  for(const e of document.querySelectorAll(".shift-select"))e.disabled=readonly||busy;
  for(const e of document.querySelectorAll(".drag-handle,.delete-person"))e.style.pointerEvents=readonly||busy?"none":"";
  for(const e of document.querySelectorAll(".controls button,.controls label[for='fileInput']")){
    if(e.id==="imageBtn"||e.textContent.includes("存檔"))continue;
    e.style.pointerEvents=readonly||busy?"none":"";
  }
  el("cloudBranch").disabled=busy||dirty;
}
function snapshot(){
 syncCurrentViewToDB();
 const m=rosterDB[getMonthKey()]||{order:[],shifts:{}};
 const shiftsByName={};
 for(const name of m.order)shiftsByName[name]=Array.from({length:daysInMonth()},(_,i)=>String(m.shifts?.[name]?.[i]||""));
 return {order:[...m.order],shifts:shiftsByName,month_start:monthStart()};
}
async function flush(){
 clearTimeout(timer);
 if(saving||!dirty||!active||loading||readonly||blockSave)return;
 saving=true;
 const branch=active, data=snapshot(), expected=revision;
 dirty=false;status("正在儲存…");
 try{
  revision=Number(check(await api.rpc("roster_save_month",{
    p_branch_id:branch.id,p_month_start:data.month_start,p_expected_revision:expected,
    p_order:data.order,p_shifts:data.shifts
  })));
  status("雲端已同步 ✓");
 }catch(e){
  dirty=true;
  blockSave=true;
  const msg=/REVISION_CONFLICT|40001/.test(e.message)?
   "雲端資料版本衝突，已停止自動同步，避免覆蓋其他人變更。請先按「存檔」備份 JSON，再按「更新」載入。":
   "雲端儲存失敗，已保留本機資料："+e.message;
  status(msg);alert(msg);
 }finally{
  saving=false;lockInputs();
  if(dirty&&!blockSave)setTimeout(()=>void flush(),100);
 }
}
function markDirty(){if(!active||readonly||loading)return;dirty=true;localSave();status("尚未同步…");clearTimeout(timer);timer=setTimeout(()=>void flush(),500);}
window.saveToLocalStorage=function(){markDirty();};
function renderCloud(){renderCalendar();lockInputs();}
async function loadMonth(y,m){
 loading=true;busy=true;lockInputs();status("讀取班表…");
 try{
  const start=String(y)+"-"+String(m).padStart(2,"0")+"-01",end=endDate(y,m);
  const [people,entries,rev]=await Promise.all([
   api.from("roster_month_staff").select("sort_order,staff_id,roster_people(name)").eq("branch_id",active.id).eq("month_start",start).order("sort_order"),
   api.from("roster_shift_entries").select("staff_id,shift_date,shift_code,roster_people(name)").eq("branch_id",active.id).gte("shift_date",start).lt("shift_date",end),
   api.from("roster_month_revisions").select("revision").eq("branch_id",active.id).eq("month_start",start).maybeSingle()
  ]);
  const ms=check(people),es=check(entries),v=check(rev);
  const mdata={order:[],shifts:{}};
  for(const item of ms){const n=item.roster_people?.name;if(!n||mdata.order.includes(n))continue;mdata.order.push(n);mdata.shifts[n]=[];}
  for(const item of es){const n=item.roster_people?.name;if(!n)continue;if(!mdata.order.includes(n)){mdata.order.push(n);mdata.shifts[n]=[];}
    mdata.shifts[n][Number(item.shift_date.substring(8))-1]=item.shift_code;}
  currentYear=y;currentMonth=m;rosterDB={};rosterDB[monthKeyFor(y,m)]=mdata;revision=Number(v?.revision||0);
  dirty=false;blockSave=false;historyStack=[];updateUndoButton();
  view.start=1;view.end=daysInMonth();view.all=true;
  renderCloud();localSave();status("已連線 ✓");
 }catch(e){status("讀取失敗："+e.message);alert(e.message);throw e;}
 finally{loading=false;busy=false;lockInputs();}
}
async function loadBranch(b){
 if(!b)return;
 active=b;busy=true;loading=true;status("讀取分店…");
 try{
  const [ts,settings]=await Promise.all([
   api.from("roster_shift_types").select("*").eq("branch_id",b.id).order("sort_order"),
   api.from("roster_display_settings").select("*").eq("branch_id",b.id).maybeSingle()
  ]);
  shifts=check(ts).map(x=>({val:x.code,label:x.label,bgColor:x.bg_color,isCustom:x.is_custom}));
  if(!shifts.some(x=>x.val===""))shifts.unshift(JSON.parse(JSON.stringify(defaultShifts[0])));
  const prefs=check(settings);
  if(prefs){applyZoom(Number(prefs.zoom));applyCellWidth(Number(prefs.cell_width));}
  await loadMonth(currentYear,currentMonth);
  document.body.classList.remove("cloud-locked");
  el("cloudLogin").hidden=true;el("cloudBranch").value=b.id;
 }finally{loading=false;busy=false;lockInputs();}
}
async function listBranches(){
 const user=check(await api.auth.getUser()).user;
 const rows=check(await api.from("roster_memberships").select("branch_id,role,roster_branches(id,code,name,sort_order)").eq("user_id",user.id));
 memberships=rows.filter(x=>x.roster_branches).map(x=>({...x.roster_branches,role:x.role})).sort((a,b)=>a.sort_order-b.sort_order);
 el("cloudBranch").replaceChildren();
 for(const b of memberships)el("cloudBranch").add(new Option(b.name,b.id));
 if(!memberships.length)throw Error("帳號尚未獲得分店權限。請管理者將帳號 UUID 加入 roster_memberships。");
}
async function start(){try{const r=await api.auth.getSession();if(!r.data.session)return;await listBranches();await loadBranch(memberships[0]);}catch(e){el("cloudLoginMsg").textContent=e.message;}}
el("cloudLoginForm").addEventListener("submit",async event=>{
 event.preventDefault();el("cloudLoginBtn").disabled=true;el("cloudLoginMsg").textContent="驗證中…";
 try{
  check(await api.auth.signInWithPassword({email:el("cloudEmail").value.trim(),password:el("cloudPassword").value}));
  await listBranches();await loadBranch(memberships[0]);el("cloudPassword").value="";el("cloudLoginMsg").textContent="";
 }catch(e){el("cloudLoginMsg").textContent=e.message;}
 finally{el("cloudLoginBtn").disabled=false;}
});
el("cloudLogoutBtn").addEventListener("click",async()=>{
 if(dirty||saving){alert("尚有未同步修改，請先按「存檔」備份並完成同步。");return;}
 await api.auth.signOut();active=null;rosterDB={};historyStack=[];
 document.body.classList.add("cloud-locked");el("cloudLogin").hidden=false;el("cloudPassword").value="";
});
el("cloudRefreshBtn").addEventListener("click",async()=>{
 if(dirty&&!confirm("尚有未同步修改，請先存檔備份。確定放棄本機修改並重新載入？"))return;
 dirty=false;blockSave=false;
 try{await loadBranch(active);}catch(e){alert(e.message);}
});
el("cloudBranch").addEventListener("change",async()=>{
 if(dirty||saving){alert("請先同步修改");el("cloudBranch").value=active.id;return;}
 try{await loadBranch(memberships.find(x=>x.id===el("cloudBranch").value));}catch(e){alert(e.message);}
});
const originalMonth=window.changeMonth;
window.changeMonth=async delta=>{
 if(!active||busy)return;
 if(dirty)await flush();
 if(dirty||saving)return;
 const d=new Date(currentYear,currentMonth-1+delta,1);
 if(d.getFullYear()<1000||d.getFullYear()>9999)return;
 try{await loadMonth(d.getFullYear(),d.getMonth()+1);}catch(e){}
};
const oldRender=window.renderCalendar;
window.renderCalendar=function(...args){oldRender(...args);lockInputs();};
for(const method of ["updateShift","addNewPerson","deletePerson","undoAction"]){
 const old=window[method];window[method]=function(...args){if(!guard())return;return old(...args);};
}
const oldImport=window.importFromFile;
window.importFromFile=input=>{input.value="";alert("雲端版暫時不支援直接匯入 JSON，避免覆蓋其他月份。可按「存檔」備份。");};
window.addNewShift=async function(){
 if(!guard())return;
 const label=el("newShiftLabel").value.trim();if(!label){alert("請輸入班別名稱");return;}
 const code="custom-"+Date.now()+"-"+Math.random().toString(36).slice(2,8);
 try{
  check(await api.from("roster_shift_types").insert({branch_id:active.id,code,label,bg_color:el("newShiftBgColor").value,is_off:label.includes("休"),is_custom:true,sort_order:shifts.length}));
  shifts.push({val:code,label,bgColor:el("newShiftBgColor").value,isCustom:true});el("newShiftLabel").value="";
  renderShiftList();renderCloud();
 }catch(e){alert("新增班別失敗："+e.message);}
};
window.deleteShift=async function(index){
 if(!guard())return;const shift=shifts[index];if(!shift?.isCustom)return;
 if(!confirm("確定刪除自訂班別？已排班的紀錄仍保留代碼。"))return;
 try{check(await api.from("roster_shift_types").delete().eq("branch_id",active.id).eq("code",shift.val));
 shifts.splice(index,1);renderShiftList();renderCloud();}catch(e){alert(e.message);}
};
function savePrefs(){
 if(!active||readonly||loading)return;
 clearTimeout(prefsTimer);
 prefsTimer=setTimeout(async()=>{
  const res=await api.from("roster_display_settings").upsert({branch_id:active.id,cell_width:view.cellWidth,zoom:view.zoom,name_width:120});
  if(res.error)status("設定同步失敗："+res.error.message);
 },700);
}
const oldWidth=window.updateCellWidth;
window.updateCellWidth=function(value){if(!active||busy)return;loading=true;oldWidth(value);loading=false;savePrefs();};
const oldZoom=window.updateZoom;
window.updateZoom=function(value){if(!active||busy)return;loading=true;oldZoom(value);loading=false;savePrefs();};
const oldApplyZoom=window.applyZoom;
window.applyZoom=function(value){oldApplyZoom(value);if(!loading)savePrefs();};
const oldLocal=localSave;
window.addEventListener("online",()=>{if(dirty&&!blockSave)void flush();});
window.addEventListener("pagehide",()=>{if(dirty)console.warn("Roster pending cloud changes; backup via JSON export.");});
void start();
})();