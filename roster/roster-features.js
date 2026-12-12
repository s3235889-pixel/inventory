/* Fixed monthly pre-off, searchable shift picker and shift editor.
   Uses the existing rosterCloudBridge so no secret or service_role key is exposed. */
(() => {
  "use strict";
  const el = id => document.getElementById(id);
  const cloud = () => window.rosterCloudBridge;
  const canEdit = () => Boolean(cloud()?.canEdit());
  const byCode = code => shifts.find(s => s.val === code);
  const colorOf = item => item?.bgColor || ({
    off:"#e5e5ea",pre_off:"#ffd6d6","10-6":"#d1f2d1",
    "1030":"#d1f2eb","12-8":"#fff9c4","11-7":"#ffcccc","6-10":"#d1e9ff"
  }[item?.val] || "#ffffff");
  const groupOf = item => item.isFavorite ? 0 : (item.label || "").startsWith("木") ? 1 : 2;
  const groupTitle = ["★ 常用班別","木開頭班別","其他班別"];
  const shiftMatches = (s,query) => {
    const q=query.trim().toLocaleLowerCase();
    return !q || (s.label+" "+s.val).toLocaleLowerCase().includes(q) ||
      (s.val === "" && "清空班別".includes(q));
  };
  const make = (tag,cls,text) => {
    const item=document.createElement(tag);
    if(cls)item.className=cls;
    if(text!==undefined)item.textContent=text;
    return item;
  };
  const notify = (text,bad=false) => {
    const box=el("shiftManagerStatus");
    if(box){box.textContent=text;box.style.color=bad?"#a42b27":"#565b68";}
    if(bad)console.warn("班別管理：",text);
  };

  let currentEdit = null;
  let pickerSelect = null;
  let dragging = null;
  let weeklyMonth = null;

  // Restore the previous editable manager instead of the old custom-only list.
  const shiftModal=el("shiftModal");
  const manage=shiftModal?.querySelector(".modal-content");
  if(!manage)return;
  manage.classList.add("roster-feature-modal");
  manage.innerHTML=[
    '<div class="roster-feature-title"><span>⚙️ 班別管理</span><button type="button" class="roster-feature-close" id="closeShiftManager" aria-label="關閉">×</button></div>',
    '<input id="shiftSearch" type="search" class="roster-feature-input" placeholder="快速搜尋班別，例如：木、10、休" aria-label="搜尋班別">',
    '<p id="shiftCount" class="roster-feature-hint"></p>',
    '<div id="existingShiftsList" class="roster-manager-list"></div>',
    '<p id="shiftManagerStatus" class="roster-feature-hint" aria-live="polite">★ 可將常用班別置頂；按住 ☰ 拖曳排序。搜尋時其他班別位置不變。</p>',
    '<div class="roster-feature-actions"><button type="button" id="shiftAddButton" class="action-btn">＋ 新增班別</button></div>',
    '<form id="shiftEditForm" class="roster-manager-editor" hidden>',
      '<div id="shiftEditTitle" class="roster-feature-title" style="font-size:14px">新增班別</div>',
      '<div class="roster-manager-editor-row">',
        '<div><label class="roster-feature-label" for="newShiftLabel">班別名稱</label><input id="newShiftLabel" class="roster-feature-input" maxlength="100" required></div>',
        '<div><label class="roster-feature-label" for="newShiftBgColor">底色</label><input id="newShiftBgColor" type="color" class="roster-manager-color" value="#e3f2fd"></div>',
      '</div>',
      '<label class="roster-manager-check"><input type="checkbox" id="shiftEditOff"> 這個班別計入休假統計</label>',
      '<label class="roster-manager-check"><input type="checkbox" id="shiftEditFavorite"> ★ 設為常用班別（置頂）</label>',
      '<div class="roster-feature-actions">',
        '<button type="submit" id="saveShiftBtn" class="action-btn">儲存班別</button>',
        '<button type="button" id="cancelShiftEditBtn" class="action-btn" style="background:#717780">取消</button>',
      '</div>',
    '</form>'
  ].join("");

  // Same pre-off choices as the user's earlier local roster: per employee and month.
  const weeklyModal=make("div","roster-feature-overlay");
  weeklyModal.id="weeklyOffModal";
  weeklyModal.innerHTML=[
    '<section class="roster-feature-modal" role="dialog" aria-modal="true" aria-labelledby="weeklyOffTitle" style="background:white;width:min(100%,480px)">',
      '<div class="roster-feature-title"><span id="weeklyOffTitle">當月固定預休</span>',
      '<button type="button" class="roster-feature-close" id="weeklyOffClose" aria-label="關閉">×</button></div>',
      '<label class="roster-feature-label" for="weeklyOffPerson">員工</label>',
      '<select id="weeklyOffPerson" class="roster-feature-input"></select>',
      '<label class="roster-feature-label">每週固定預休星期（可複選）</label>',
      '<div class="roster-feature-weekdays" id="weeklyOffDays"></div>',
      '<label class="roster-feature-label" for="weeklyOffMode">遇到已有班別</label>',
      '<select class="roster-feature-input" id="weeklyOffMode">',
        '<option value="blank">只填空白，保留已有班別</option>',
        '<option value="overwrite">覆蓋所選日期的原班別</option>',
      '</select>',
      '<div id="weeklyOffPreview" class="roster-feature-status" role="status"></div>',
      '<p class="roster-feature-hint">只套用這位員工目前月份的全部日期（含未顯示日期）；未勾選的日期不清除，下月不自動沿用，修改後可用「復原」。</p>',
      '<div class="roster-feature-actions">',
        '<button type="button" id="weeklyOffApply" class="action-btn">套用當月預休</button>',
        '<button type="button" id="weeklyOffCancel" class="action-btn" style="background:#707580">取消</button>',
      '</div>',
    '</section>'
  ].join("");
  document.body.append(weeklyModal);
  const weekdayLabels=["日","一","二","三","四","五","六"];
  [1,2,3,4,5,6,0].forEach(day=>{
    const label=make("label");
    const input=make("input");input.type="checkbox";input.value=String(day);
    input.addEventListener("change",renderWeeklyPreview);
    label.append(input,document.createTextNode("週"+weekdayLabels[day]));
    el("weeklyOffDays").append(label);
  });

  // A searchable picker replaces the OS's unsearchable select *visually*.
  // The original select stays in the DOM so JSON/image export and cloud sync work.
  // Non-modal popover: a few quick chips near the tapped cell. It never
  // covers the entire screen or blocks normal vertical/horizontal scrolling.
  const picker=make("div","roster-quick-picker");
  picker.id="shiftPickerModal";
  picker.hidden=true;
  picker.setAttribute("role","dialog");
  picker.setAttribute("aria-modal","false");
  picker.setAttribute("aria-labelledby","shiftPickerTitle");
  picker.innerHTML=[
    '<div class="roster-quick-header">',
      '<strong id="shiftPickerTitle" class="roster-quick-title">快速選擇班別</strong>',
      '<button type="button" id="shiftPickerClose" class="roster-feature-close" aria-label="關閉選班">×</button>',
    '</div>',
    '<input id="shiftPickerSearch" type="search" class="roster-feature-input roster-quick-search" ',
      'placeholder="搜尋名稱或代碼，例如：木、10、預休" aria-label="搜尋其他班別" hidden>',
    '<div id="shiftPickerList" class="roster-quick-options" role="group" aria-label="選擇班別"></div>',
    '<button type="button" id="shiftPickerMore" class="roster-quick-more">⌕ 搜尋／更多班別</button>'
  ].join("");
  document.body.append(picker);

  const featureButton=make("button","action-btn roster-feature-btn","📅 固定預休");
  featureButton.type="button";featureButton.id="monthlyPreOffBtn";
  featureButton.addEventListener("click",openWeeklyOff);
  const controls=document.querySelector(".toolbar > .controls");
  const shiftBtn=controls?.querySelector(".btn-custom");
  if(shiftBtn)shiftBtn.after(featureButton);
  else controls?.prepend(featureButton);
  const smallButton=make("button","","📅 預休");
  smallButton.type="button";smallButton.id="mobilePreOffBtn";
  smallButton.addEventListener("click",openWeeklyOff);
  const quick=el("mobileFitBtn");
  if(quick)quick.before(smallButton);

  const readOnly = () => !canEdit();
  const showShiftModal=()=>{
    if(typeof cancelPersonDrag==="function")cancelPersonDrag();
    renderShiftList();
    shiftModal.style.display="flex";
    el("shiftSearch").focus();
  };
  const closeShiftModal=()=>{
    shiftModal.style.display="none";
    clearDrag();
    closeEditor();
  };
  window.openModal=showShiftModal;
  window.closeModal=closeShiftModal;
  el("closeShiftManager").addEventListener("click",closeShiftModal);
  shiftModal.addEventListener("click",e=>{if(e.target===shiftModal)closeShiftModal();});
  el("shiftSearch").addEventListener("input",renderShiftList);

  function closeEditor(){
    currentEdit=null;
    el("shiftEditForm").hidden=true;
  }
  function editShift(code=null){
    if(readOnly()){notify("這個連結僅可查看班別，不能修改。",true);return;}
    const item=code===null?null:byCode(code);
    if(code!==null&&!item){notify("找不到要修改的班別",true);return;}
    if(item?.val===""){notify("清空班別不能修改",true);return;}
    currentEdit=code;
    el("shiftEditTitle").textContent=item?"修改班別： "+item.label:"新增班別";
    el("newShiftLabel").value=item?.label||"";
    el("newShiftBgColor").value=colorOf(item)==="#ffffff"?"#e3f2fd":colorOf(item);
    el("shiftEditOff").checked=Boolean(item?.isOff);
    el("shiftEditFavorite").checked=Boolean(item?.isFavorite);
    el("shiftEditOff").disabled=code==="off"||code==="pre_off";
    if(el("shiftEditOff").disabled)el("shiftEditOff").checked=true;
    el("shiftEditForm").hidden=false;
    el("newShiftLabel").focus();
    el("shiftEditForm").scrollIntoView({block:"nearest"});
  }
  el("shiftAddButton").addEventListener("click",()=>editShift());
  el("cancelShiftEditBtn").addEventListener("click",closeEditor);
  el("shiftEditForm").addEventListener("submit",e=>{e.preventDefault();void saveShift();});

  async function saveShift(){
    if(readOnly())return;
    const label=el("newShiftLabel").value.trim();
    if(!label){notify("請輸入班別名稱",true);return;}
    const payload={
      label,bg_color:el("newShiftBgColor").value,
      is_off:el("shiftEditOff").checked,is_favorite:el("shiftEditFavorite").checked
    };
    const save=el("saveShiftBtn");save.disabled=true;
    try{
      if(currentEdit!==null)payload.code=currentEdit;
      const result=await cloud().request(currentEdit===null?"add_shift":"edit_shift",payload);
      cloud().setShiftTypes(result.shift_types);
      closeEditor();
      renderShiftList();
      notify("班別資訊已同步到雲端 ✓");
    }catch(err){notify("儲存失敗："+err.message,true);}
    finally{save.disabled=false;}
  }
  window.addNewShift=saveShift;
  async function deleteShift(codeOrIndex){
    if(readOnly())return;
    const item=typeof codeOrIndex==="number"?shifts[codeOrIndex]:byCode(codeOrIndex);
    if(!item?.isCustom||!item.val.startsWith("custom-"))return;
    if(!confirm("確定刪除班別「"+item.label+"」？已使用的班別不可刪除，可直接修改名稱及顏色。"))return;
    try{
      const result=await cloud().request("delete_shift",{code:item.val});
      cloud().setShiftTypes(result.shift_types);
      if(currentEdit===item.val)closeEditor();
      notify("已刪除班別");
    }catch(err){notify("無法刪除："+err.message,true);}
  }
  window.deleteShift=deleteShift;
  async function toggleFavorite(item){
    if(readOnly())return;
    try{
      const result=await cloud().request("favorite_shift",{code:item.val,is_favorite:!item.isFavorite});
      cloud().setShiftTypes(result.shift_types);
      notify("常用班別順序已同步 ✓");
    }catch(err){notify("常用設定失敗："+err.message,true);}
  }
  function sortedShifts(){
    const original=shifts.filter(s=>s.val!=="");
    return [...original].sort((a,b)=>
      groupOf(a)-groupOf(b) || (Number(a.sortOrder||0)-Number(b.sortOrder||0)) ||
      a.label.localeCompare(b.label,"zh-Hant")
    );
  }
  function visibleShifts(){
    const search=el("shiftSearch")?.value||"";
    return sortedShifts().filter(s=>shiftMatches(s,search));
  }
  function renderShiftList(){
    const list=el("existingShiftsList");
    if(!list)return;
    list.replaceChildren();
    const matches=visibleShifts();
    el("shiftCount").textContent="符合 "+matches.length+" / "+shifts.filter(s=>s.val!=="").length+" 個班別";
    if(!matches.length){list.append(make("p","roster-feature-hint","沒有符合條件的班別"));return;}
    let previousGroup=-1;
    for(const item of matches){
      const group=groupOf(item);
      if(group!==previousGroup){
        list.append(make("div","roster-manager-group",groupTitle[group]));
        previousGroup=group;
      }
      const row=make("div","roster-manager-row");
      row.dataset.code=item.val;
      const grip=make("button","roster-manager-grip","☰");
      grip.type="button";grip.title="按住拖曳排序，也可按上下方向鍵";
      grip.setAttribute("aria-label","拖曳排序 "+item.label);
      grip.disabled=readOnly();
      grip.addEventListener("pointerdown",e=>startDrag(e,item.val));
      grip.addEventListener("keydown",e=>{
        if(!["ArrowUp","ArrowDown"].includes(e.key))return;
        e.preventDefault();
        const same=visibleShifts().filter(s=>groupOf(s)===group).map(s=>s.val);
        const current=same.indexOf(item.val), next=current+(e.key==="ArrowDown"?1:-1);
        if(next>=0&&next<same.length)void reorderVisible(item.val,same[next],e.key==="ArrowDown");
      });
      const swatch=make("span","roster-manager-swatch");
      swatch.style.backgroundColor=colorOf(item);
      const name=make("span","roster-manager-name",item.label||item.val);
      const favorite=make("button","roster-manager-mini"+(item.isFavorite?" roster-favorite":""),item.isFavorite?"★ 常用":"☆ 置頂");
      favorite.type="button";favorite.disabled=readOnly();
      favorite.setAttribute("aria-label",(item.isFavorite?"取消常用 ":"設為常用 ")+item.label);
      favorite.addEventListener("click",()=>void toggleFavorite(item));
      const edit=make("button","roster-manager-mini","修改");
      edit.type="button";edit.disabled=readOnly();
      edit.addEventListener("click",()=>editShift(item.val));
      row.append(grip,swatch,name,favorite,edit);
      if(item.isCustom){
        const del=make("button","roster-manager-mini","×");
        del.type="button";del.disabled=readOnly();del.title="刪除班別";
        del.addEventListener("click",()=>void deleteShift(item.val));
        row.append(del);
      }
      list.append(row);
    }
  }
  window.renderShiftList=renderShiftList;

  // Move only the currently visible members of this *same* category.
  // Hidden search results keep their original global slots.
  async function reorderVisible(source,target,after){
    if(readOnly()||source===target)return;
    const all=sortedShifts();
    const from=byCode(source),to=byCode(target);
    if(!from||!to||groupOf(from)!==groupOf(to)){
      notify("不同分組不能互換；可用「☆ 置頂」將班別移到常用區。",true);
      return;
    }
    const eligible=visibleShifts().filter(s=>groupOf(s)===groupOf(from)).map(s=>s.val);
    if(!eligible.includes(source)||!eligible.includes(target))return;
    const next=eligible.filter(code=>code!==source);
    next.splice(next.indexOf(target)+(after?1:0),0,source);
    if(next.every((x,i)=>x===eligible[i]))return;
    let idx=0;const set=new Set(eligible);
    const reordered=all.map(s=>set.has(s.val)?byCode(next[idx++]):s);
    const codes=[...shifts.filter(s=>s.val==="").map(s=>s.val),...reordered.map(s=>s.val)];
    try{
      notify("正在儲存排序…");
      const result=await cloud().request("reorder_shifts",{codes});
      cloud().setShiftTypes(result.shift_types);
      renderShiftList();
      notify("班別順序已同步；未顯示的項目維持原本位置 ✓");
    }catch(err){notify("排序失敗："+err.message,true);}
  }
  function clearDrag(){
    if(!dragging)return;
    const state=dragging;dragging=null;
    document.removeEventListener("pointermove",state.move);
    document.removeEventListener("pointerup",state.up);
    document.removeEventListener("pointercancel",state.cancel);
    el("existingShiftsList")?.querySelectorAll(".roster-dragging,.roster-drop").forEach(e=>
      e.classList.remove("roster-dragging","roster-drop"));
  }
  function startDrag(event,code){
    if(readOnly()||dragging||event.isPrimary===false||event.pointerType==="mouse"&&event.button!==0)return;
    event.preventDefault();
    const list=el("existingShiftsList");
    const row=event.currentTarget.closest(".roster-manager-row");
    row?.classList.add("roster-dragging");
    const id=event.pointerId;
    let target=null,after=false;
    const move=e=>{
      if(e.pointerId!==id)return;
      const hovered=document.elementFromPoint(e.clientX,e.clientY)?.closest(".roster-manager-row");
      list.querySelectorAll(".roster-drop").forEach(x=>x.classList.remove("roster-drop"));
      if(!hovered || hovered===row){target=null;return;}
      target=hovered.dataset.code;
      after=e.clientY>=hovered.getBoundingClientRect().top+hovered.getBoundingClientRect().height/2;
      hovered.classList.add("roster-drop");
      const rect=list.getBoundingClientRect();
      if(e.clientY < rect.top+26)list.scrollTop-=12;
      else if(e.clientY>rect.bottom-26)list.scrollTop+=12;
    };
    const up=e=>{
      if(e.pointerId!==id)return;
      const targetCode=target,isAfter=after;clearDrag();
      if(targetCode)void reorderVisible(code,targetCode,isAfter);
    };
    const cancel=e=>{if(e.pointerId===id)clearDrag();};
    dragging={move,up,cancel};
    document.addEventListener("pointermove",move,{passive:false});
    document.addEventListener("pointerup",up);
    document.addEventListener("pointercancel",cancel);
  }

  // Searchable shift selector inside every daily roster cell.
  function decorateTable(){
    const selects=el("rosterBody")?.querySelectorAll(".shift-select")||[];
    for(const sel of selects){
      const cell=sel.parentElement;
      if(!cell||cell.querySelector(".roster-shift-trigger"))continue;
      sel.classList.add("roster-native-hidden");
      const button=make("button","roster-shift-trigger");
      button.type="button";
      button.setAttribute("aria-label",sel.getAttribute("aria-label")||"搜尋班別");
      const text=sel.selectedOptions[0]?.textContent?.trim()||"";
      button.textContent=text;
      button.addEventListener("click",()=>{
        if(!canEdit())return;
        openPicker(sel);
      });
      cell.append(button);
    }
    updateTriggers();
  }
  function updateTriggers(){
    const selects=el("rosterBody")?.querySelectorAll(".shift-select")||[];
    for(const select of selects){
      const button=select.parentElement?.querySelector(".roster-shift-trigger");
      if(!button)continue;
      const item=byCode(select.value);
      button.textContent=item?.label||select.selectedOptions[0]?.textContent?.trim()||"";
      button.disabled=!canEdit();
    }
  }
  // A short, branch-specific recent-use list is kept on this device.
  // Only shift codes are saved; no employee names or roster records.
  let pickerExpanded=false;
  const recentBase="Roster_QuickShiftCodes_v1";
  function recentKey(){
    return recentBase+"_"+(cloud()?.getBranch()?.id||"local");
  }
  function recentCodes(){
    try{
      const v=JSON.parse(localStorage.getItem(recentKey())||"[]");
      return Array.isArray(v)?v.filter(code=>typeof code==="string").slice(0,10):[];
    }catch(error){return [];}
  }
  function rememberShift(code){
    if(!code)return;
    try{
      const codes=[code,...recentCodes().filter(item=>item!==code)].slice(0,10);
      localStorage.setItem(recentKey(),JSON.stringify(codes));
    }catch(error){/* The picker remains usable when storage is disabled. */}
  }
  function quickShifts(){
    const found=[],seen=new Set(),add=item=>{
      if(!item||seen.has(item.val))return;
      seen.add(item.val);found.push(item);
    };
    add(byCode(""));
    add(byCode("off"));
    add(byCode("pre_off"));
    const ordered=sortedShifts();
    for(const item of ordered)if(item.isFavorite)add(item);
    for(const code of recentCodes())add(byCode(code));
    if(pickerSelect?.value)add(byCode(pickerSelect.value));
    for(const item of ordered)add(item);
    return found.slice(0,12);
  }
  function positionPicker(){
    if(picker.hidden||!pickerSelect?.isConnected)return;
    const anchor=pickerSelect.parentElement?.querySelector(".roster-shift-trigger")||pickerSelect.parentElement;
    if(!anchor)return;
    const rect=anchor.getBoundingClientRect();
    const viewport=window.visualViewport;
    const topEdge=viewport?.offsetTop||0;
    const viewportHeight=viewport?.height||window.innerHeight;
    // The quick grid stays small. Expanded "其他班別" has a DEFINITE
    // height so its internal option list can actually scroll on iOS Safari.
    // Adapt when the keyboard shrinks visualViewport, but keep the
    // search box/header outside the scrollable options.
    if(pickerExpanded){
      const available=Math.max(150,viewportHeight-16);
      const expandedHeight=Math.min(420,Math.max(166,Math.floor(viewportHeight*0.80)),available);
      picker.style.height=expandedHeight+"px";
      picker.style.maxHeight=expandedHeight+"px";
    }else{
      picker.style.height="";
      picker.style.maxHeight=Math.max(140,Math.min(286,Math.floor(viewportHeight*0.42)))+"px";
    }
    const bottomEdge=topEdge+viewportHeight;
    const width=Math.min(window.innerWidth-16,356);
    picker.style.width=width+"px";
    const panelHeight=picker.getBoundingClientRect().height;
    const below=rect.bottom+7;
    const above=rect.top-panelHeight-7;
    const ideal=below+panelHeight<=bottomEdge-8?below:above;
    const top=Math.min(bottomEdge-panelHeight-8,Math.max(topEdge+8,ideal));
    const left=Math.min(window.innerWidth-width-8,Math.max(8,rect.left-12));
    picker.style.top=Math.max(8,top)+"px";
    picker.style.left=Math.max(8,left)+"px";
  }
  function openPicker(select){
    if(!canEdit())return;
    pickerSelect=select;
    pickerExpanded=false;
    picker.classList.remove("roster-expanded");
    picker.style.height="";
    const name=select.closest("tr")?.dataset.personName||"員工";
    const day=Number(select.dataset.dayIndex)+1;
    el("shiftPickerTitle").textContent=name+"｜"+currentMonth+"月"+day+"日";
    const search=el("shiftPickerSearch");
    search.value="";
    search.hidden=true;
    el("shiftPickerMore").textContent="⌕ 搜尋／更多班別";
    picker.hidden=false;
    renderPicker();
    // Do not auto-focus the search field: on iPhone that would bring up the
    // keyboard and shrink the available roster space.
    requestAnimationFrame(positionPicker);
  }
  function closePicker(){
    pickerSelect=null;
    pickerExpanded=false;
    picker.classList.remove("roster-expanded");
    picker.style.height="";
    picker.style.maxHeight="";
    picker.hidden=true;
    el("shiftPickerSearch").value="";
  }
  function renderPicker(){
    const list=el("shiftPickerList");
    if(!list)return;
    list.replaceChildren();
    const blank=byCode("");
    const q=el("shiftPickerSearch").value;
    const all=[...(blank?[blank]:[]),...sortedShifts()];
    const options=pickerExpanded?all.filter(s=>shiftMatches(s,q)):quickShifts();
    if(!options.length){
      list.append(make("div","roster-feature-hint","沒有符合的班別"));
      requestAnimationFrame(positionPicker);
      return;
    }
    for(const item of options){
      const button=make("button","roster-quick-option");
      button.type="button";
      button.title=item.val===""?"清空班別":item.label;
      button.setAttribute("aria-pressed",String(pickerSelect?.value===item.val));
      const dot=make("span","roster-quick-dot");
      dot.style.backgroundColor=colorOf(item);
      const text=make("span","roster-quick-option-text",item.val===""?"清空":item.label);
      button.append(dot,text);
      if(item.isFavorite)button.append(make("span","roster-quick-star","★"));
      button.addEventListener("click",()=>chooseShift(item.val));
      list.append(button);
    }
    requestAnimationFrame(positionPicker);
  }
  function chooseShift(code){
    const sel=pickerSelect;
    if(!sel||!canEdit())return;
    if(sel.value!==code){
      if(![...sel.options].some(option=>option.value===code))
        sel.add(new Option(byCode(code)?.label||code,code));
      sel.value=code;
      sel.dispatchEvent(new Event("change",{bubbles:true}));
    }
    rememberShift(code);
    closePicker();
    updateTriggers();
  }
  el("shiftPickerMore").addEventListener("click",()=>{
    pickerExpanded=!pickerExpanded;
    picker.classList.toggle("roster-expanded",pickerExpanded);
    const search=el("shiftPickerSearch");
    search.hidden=!pickerExpanded;
    search.value="";
    el("shiftPickerMore").setAttribute("aria-expanded",String(pickerExpanded));
    el("shiftPickerMore").textContent=pickerExpanded
      ?"↕ 上下滑動更多班別　｜　收合"
      :"⌕ 搜尋／更多班別";
    el("shiftPickerList").scrollTop=0;
    renderPicker();
    // Do not focus the search field automatically. On iPhone, doing so
    // brings up the keyboard and consumes the space meant for scrolling.
    // Users may tap the search field themselves when they want to type.
    requestAnimationFrame(positionPicker);
  });
  el("shiftPickerSearch").addEventListener("input",()=>{
    el("shiftPickerList").scrollTop=0;
    renderPicker();
  });
  el("shiftPickerClose").addEventListener("click",closePicker);
  document.addEventListener("pointerdown",event=>{
    if(!picker.hidden && !picker.contains(event.target) &&
       !event.target.closest(".roster-shift-trigger"))closePicker();
  },true);
  // Let the document keep its normal scrolling; dismiss a small popover
  // when a user scrolls the roster or the date columns.
  window.addEventListener("scroll",event=>{
    if(picker.hidden||(event.target instanceof Node&&picker.contains(event.target)))return;
    // iOS may scroll the visual viewport when focusing the explicit search box.
    // Reposition instead of unexpectedly dismissing the search UI.
    if(pickerExpanded&&document.activeElement===el("shiftPickerSearch")){
      requestAnimationFrame(positionPicker);
      return;
    }
    closePicker();
  },true);
  window.addEventListener("resize",()=>{
    if(!picker.hidden)requestAnimationFrame(positionPicker);
  },{passive:true});
  window.visualViewport?.addEventListener("resize",()=>{
    if(!picker.hidden)requestAnimationFrame(positionPicker);
  },{passive:true});

  // Fixed monthly pre-off controls; selection persists in the month in Supabase.
  function openWeeklyOff(){
    if(!canEdit()){alert("目前無法編輯固定預休。");return;}
    syncCurrentViewToDB();
    const m=rosterDB[getMonthKey()];
    if(!m?.order?.length){alert("請先新增員工，再設定整月固定預休。");return;}
    weeklyMonth=getMonthKey();
    el("weeklyOffTitle").textContent=currentYear+"年"+currentMonth+"月｜固定預休";
    const persons=el("weeklyOffPerson");
    persons.replaceChildren();
    for(const name of m.order)persons.add(new Option(name,name));
    el("weeklyOffMode").value="blank";
    loadWeeklyOffSelection();
    weeklyModal.classList.add("visible");
  }
  function closeWeeklyOff(){weeklyMonth=null;weeklyModal.classList.remove("visible");}
  function loadWeeklyOffSelection(){
    const m=rosterDB[weeklyMonth];
    const person=el("weeklyOffPerson").value;
    const days=m?.weeklyOffRules?.[person]||[];
    el("weeklyOffDays").querySelectorAll('input[type="checkbox"]').forEach(input=>{
      input.checked=days.includes(Number(input.value));
    });
    el("weeklyOffMode").value="blank";
    renderWeeklyPreview();
  }
  function selectedDays(){
    return [...el("weeklyOffDays").querySelectorAll('input[type="checkbox"]:checked')]
      .map(input=>Number(input.value)).sort((a,b)=>a-b);
  }
  function planWeeklyOff(){
    const m=rosterDB[weeklyMonth];
    const name=el("weeklyOffPerson").value;
    const days=new Set(selectedDays());
    const overwrite=el("weeklyOffMode").value==="overwrite";
    const output={matches:[],changes:[],conflicts:[],already:[]};
    if(!m?.order.includes(name))return output;
    const values=m.shifts?.[name]||[];
    for(let day=1;day<=daysInMonth();day++){
      if(!days.has(new Date(currentYear,currentMonth-1,day).getDay()))continue;
      output.matches.push(day);
      const old=values[day-1]||"";
      if(old==="pre_off"){output.already.push(day);continue;}
      if(old)output.conflicts.push(day);
      if(!old||overwrite)output.changes.push(day);
    }
    return output;
  }
  function renderWeeklyPreview(){
    const days=selectedDays(),plan=planWeeklyOff();
    const overwrite=el("weeklyOffMode").value==="overwrite";
    el("weeklyOffApply").disabled=!days.length||!canEdit();
    el("weeklyOffApply").textContent=plan.changes.length?"套用 "+plan.changes.length+" 天預休":"儲存固定星期";
    const status=el("weeklyOffPreview");
    status.textContent=days.length?
      "符合日期："+plan.matches.join("、")+" 日\n"+
      "將填入預休："+(plan.changes.length?plan.changes.join("、")+" 日":"無")+"\n"+
      "已有預休："+plan.already.length+" 天；"+
      (overwrite?"將覆蓋 ":"保留 ") +plan.conflicts.length+" 天原班別。":
      "請至少勾選一個星期，例如週二、週四。";
  }
  function applyWeeklyOff(){
    if(!canEdit()||weeklyMonth!==getMonthKey())return;
    const name=el("weeklyOffPerson").value,days=selectedDays();
    if(!days.length)return;
    const m=rosterDB[weeklyMonth];if(!m?.order.includes(name))return;
    const plan=planWeeklyOff(),overwrite=el("weeklyOffMode").value==="overwrite";
    if(overwrite&&plan.conflicts.length&&!confirm(
      "將「"+name+"」的 "+currentMonth+" 月 "+plan.conflicts.join("、")+" 日原班別覆蓋為預休。確定套用？"
    ))return;
    saveToHistory();
    const values=[...(m.shifts?.[name]||[])];
    for(const day of plan.changes)values[day-1]="pre_off";
    setPersonShifts(name,values);
    if(!m.weeklyOffRules)m.weeklyOffRules={};
    m.weeklyOffRules[name]=days;
    renderCalendar();
    saveToLocalStorage();
    closeWeeklyOff();
    alert("已設定 "+name+" 的本月固定預休，新增 "+plan.changes.length+" 天。"+
      (!overwrite&&plan.conflicts.length?"已保留 "+plan.conflicts.length+" 天原班別。":""));
  }
  el("weeklyOffPerson").addEventListener("change",loadWeeklyOffSelection);
  el("weeklyOffMode").addEventListener("change",renderWeeklyPreview);
  el("weeklyOffApply").addEventListener("click",applyWeeklyOff);
  el("weeklyOffCancel").addEventListener("click",closeWeeklyOff);
  el("weeklyOffClose").addEventListener("click",closeWeeklyOff);
  weeklyModal.addEventListener("click",e=>{if(e.target===weeklyModal)closeWeeklyOff();});

  const oldRenderCalendar=window.renderCalendar;
  window.renderCalendar=function(...args){
    const result=oldRenderCalendar.apply(this,args);
    decorateTable();
    if(shiftModal.style.display==="flex")renderShiftList();
    return result;
  };
  const oldUpdateShift=window.updateShift;
  window.updateShift=function(...args){
    const result=oldUpdateShift.apply(this,args);
    updateTriggers();
    return result;
  };
  window.addEventListener("roster:branch-loaded",()=>{
    closeWeeklyOff();closePicker();closeShiftModal();
  });
  window.addEventListener("roster:month-loaded",()=>{
    closeWeeklyOff();closePicker();
  });
  document.addEventListener("keydown",e=>{
    if(e.key!=="Escape")return;
    if(!picker.hidden)closePicker();
    else if(weeklyModal.classList.contains("visible"))closeWeeklyOff();
    else if(shiftModal.style.display==="flex")closeShiftModal();
  });

  // Re-render once after both the original app and the cloud bridge finish loading.
  decorateTable();
})();
