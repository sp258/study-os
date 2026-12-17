// Course windows describe occupied time only; they never create study sessions.
(() => {
  const DAYS=Object.freeze(['','周一','周二','周三','周四','周五','周六','周日']);
  const MAX_PER_DAY=14;
  const state={uid:null,baseline:[],cloud:[],draft:[],available:false,saving:false,conflict:false,rpcUnavailable:false,loadError:'',notice:'',loadToken:0,authEpoch:0,nextKey:0,initialized:false,structure:'',historyDate:null};
  const byId=id=>typeof $==='function'?$(id):document.getElementById(id);
  const account=()=>typeof user!=='undefined'?user:null;
  const client=()=>typeof sb!=='undefined'?sb:null;
  const safe=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const copy=slots=>slots.map(({weekday,start_time,end_time})=>({weekday,start_time,end_time}));
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const active=()=>Boolean(state.uid&&state.uid===account()?.id);
  const refresh=()=>{if(typeof refreshForUpdate==='function')refreshForUpdate()};
  const text=(id,value)=>{const element=byId(id);if(element)element.textContent=value};
  const timeValid=value=>typeof value==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3,5));
  const newKey=()=>`school-${++state.nextKey}`;
  function normalizeSlots(rows){
    const errors={},slots=[];
    if(!Array.isArray(rows))return {ok:false,slots:[],errors:{all:'课表格式无效，请重新同步。'},error:'课表格式无效，请重新同步。'};
    for(const row of rows){
      const weekday=Number(row?.weekday),start=row?.start_time,end=row?.end_time;
      if(!Number.isInteger(weekday)||weekday<1||weekday>7){errors.all='星期格式无效，请重新同步。';continue}
      if(!timeValid(start)||!timeValid(end)){errors[weekday]=`${DAYS[weekday]}：请填写完整的开始和结束时间。`;continue}
      if(start>=end){errors[weekday]=`${DAYS[weekday]}：开始时间必须早于结束时间，跨夜课程请分开记录。`;continue}
      slots.push({weekday,start_time:start,end_time:end});
    }
    slots.sort((a,b)=>a.weekday-b.weekday||a.start_time.localeCompare(b.start_time)||a.end_time.localeCompare(b.end_time));
    for(let weekday=1;weekday<=7;weekday++){
      const rowsForDay=rows.filter(row=>Number(row?.weekday)===weekday),day=slots.filter(row=>row.weekday===weekday);
      if(rowsForDay.length>MAX_PER_DAY)errors[weekday]=`${DAYS[weekday]}：最多添加 ${MAX_PER_DAY} 个时间段。`;
      for(let index=1;index<day.length;index++)if(day[index].start_time<day[index-1].end_time)errors[weekday]=`${DAYS[weekday]}：课程时间段不能重叠；相邻时间段可以首尾相接。`;
    }
    const messages=Object.values(errors);
    return {ok:messages.length===0,slots,errors,error:messages.join(' ')};
  }
  function normalizeCloud(rows){
    if(!Array.isArray(rows))return normalizeSlots(null);
    return normalizeSlots(rows.map(row=>({weekday:row?.weekday,start_time:typeof row?.start_time==='string'?row.start_time.replace(/^(\d{2}:\d{2}):00(?:\.0+)?$/,'$1'):row?.start_time,end_time:typeof row?.end_time==='string'?row.end_time.replace(/^(\d{2}:\d{2}):00(?:\.0+)?$/,'$1'):row?.end_time})));
  }
  function draftDirty(){const result=normalizeSlots(state.draft);return !result.ok||!same(result.slots,state.baseline)}
  function hasUnsavedChanges(){return active()&&(state.saving||draftDirty())}
  function replaceDraft(slots){state.draft=slots.map(slot=>({...slot,key:newKey()}))}
  function acceptCloud(slots){
    const wasDirty=draftDirty(),draft=normalizeSlots(state.draft);
    state.cloud=copy(slots);
    if(!wasDirty){
      if(!draft.ok||!same(draft.slots,slots))replaceDraft(slots);
      state.baseline=copy(slots);state.conflict=false;
    }else if(draft.ok&&same(draft.slots,slots)){
      state.baseline=copy(slots);state.conflict=false;state.notice='当前草稿已与云端课表一致。';
    }else{
      state.conflict=!same(slots,state.baseline);
      if(state.conflict)state.notice='云端课表已在其他设备发生变化。当前草稿已保留，请对照云端课表后再处理。';
    }
  }
  function scheduleForDate(value=new Date()){
    let date;
    if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)){
      date=new Date(`${value}T12:00:00`);
      if(!Number.isFinite(date.getTime())||`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`!==value)date=null;
    }else date=value instanceof Date?value:new Date(value);
    const weekday=date&&Number.isFinite(date.getTime())?(date.getDay()||7):null;
    const ready=Boolean(active()&&state.available&&weekday),slots=ready?copy(state.cloud.filter(slot=>slot.weekday===weekday)):[];
    const courseOccupied=ready?slots.reduce((sum,slot)=>sum+minutes(slot.end_time)-minutes(slot.start_time),0):null;
    const display=!ready?'课表尚未同步，暂无法确认这一天的上课时段。':slots.length?`${DAYS[weekday]}上课：${slots.map(slot=>`${slot.start_time}–${slot.end_time}`).join('、')}（共 ${courseOccupied} 分钟）`:`${DAYS[weekday]}没有安排课程。`;
    const reminder=!ready?'请先同步课表，再结合自己的安排选择可用学习时段。':slots.length?'这些时段已被课程占用，请在课前、课后或课间结合自己的安排选择学习时间。':'今天没有课程占用；可用学习时间仍需结合休息和其他安排。';
    return {ready,weekday,slots,courseOccupied,display,reminder};
  }
  function renderDate(value,targetId){if(targetId==='checkinHistorySchoolSchedule')state.historyDate=value;const result=scheduleForDate(value);text(targetId,result.display);return result}
  function cloudDisplay(slots){return Array.from({length:7},(_,index)=>{const weekday=index+1,day=slots.filter(slot=>slot.weekday===weekday);return `${DAYS[weekday]}：${day.length?day.map(slot=>`${slot.start_time}–${slot.end_time}`).join('、'):'无课'}`}).join('\n')}
  function renderDays(validation){
    const container=byId('schoolScheduleDays');if(!container)return;
    const structure=JSON.stringify(state.draft.map(row=>[row.key,row.weekday]));
    if(structure!==state.structure||!container.innerHTML){
      container.innerHTML=Array.from({length:7},(_,index)=>{
        const weekday=index+1,rows=state.draft.filter(row=>row.weekday===weekday);
        return `<section class="school-schedule-day" data-school-day="${weekday}" aria-labelledby="schoolDay${weekday}"><div class="school-schedule-actions"><h3 id="schoolDay${weekday}">${DAYS[weekday]}</h3><button type="button" class="small" data-school-add="${weekday}">添加时间段</button></div>${rows.length?rows.map(row=>`<div class="school-schedule-row" data-school-row="${safe(row.key)}"><div class="school-schedule-times"><label>开始<input type="time" step="60" value="${safe(row.start_time)}" data-school-key="${safe(row.key)}" data-school-field="start_time" aria-label="${DAYS[weekday]}开始时间"></label><span class="school-schedule-separator" aria-hidden="true">至</span><label>结束<input type="time" step="60" value="${safe(row.end_time)}" data-school-key="${safe(row.key)}" data-school-field="end_time" aria-label="${DAYS[weekday]}结束时间"></label></div><button type="button" class="danger small" data-school-delete="${safe(row.key)}" aria-label="删除${DAYS[weekday]}这个时间段">删除</button></div>`).join(''):'<p class="school-schedule-empty muted">无课；添加时间段后才会占用课程时间。</p>'}<p class="school-schedule-error" data-school-day-error="${weekday}" role="status"></p></section>`;
      }).join('');
      state.structure=structure;
    }
    for(const input of container.querySelectorAll?.('[data-school-field]')||[]){
      const row=state.draft.find(row=>row.key===input.dataset.schoolKey);if(row&&input.value!==row[input.dataset.schoolField])input.value=row[input.dataset.schoolField];
      input.disabled=!active();
    }
    for(const button of container.querySelectorAll?.('[data-school-add]')||[])button.disabled=!active()||state.draft.filter(row=>row.weekday===Number(button.dataset.schoolAdd)).length>=MAX_PER_DAY;
    for(const button of container.querySelectorAll?.('[data-school-delete]')||[])button.disabled=!active();
    for(const error of container.querySelectorAll?.('[data-school-day-error]')||[])error.textContent=validation.errors[error.dataset.schoolDayError]||'';
  }
  function render(){
    if(state.uid&&state.uid!==account()?.id){clear();return}
    const validation=normalizeSlots(state.draft),dirty=draftDirty();renderDays(validation);
    const save=byId('schoolScheduleSave');if(save){save.disabled=!active()||!state.available||state.rpcUnavailable||state.saving||state.conflict||!validation.ok||!dirty;save.textContent=state.saving?'保存中…':'保存全部课表'}
    const copyButton=byId('schoolScheduleCopyMonday');if(copyButton)copyButton.disabled=!active();
    text('schoolScheduleStatus',state.saving?'正在保存整周课表；继续编辑的内容会留作草稿。':!active()?'登录后可设置课表。':dirty?'有未保存的课表草稿；所有变更会一起保存。':state.available?'课表已与云端同步。':'课表尚未同步。');
    text('schoolScheduleMessage',[state.loadError,validation.error,state.notice].filter(Boolean).join(' '));
    const cloud=byId('schoolScheduleCloudPreview');if(cloud){cloud.hidden=!state.conflict;cloud.textContent=state.conflict?`云端当前课表（当前草稿尚未保存）：\n${cloudDisplay(state.cloud)}`:''}
    const use=byId('schoolScheduleUseCloud');if(use){use.hidden=!state.conflict;use.disabled=state.saving||!state.available}
    const today=scheduleForDate();text('todaySchoolSchedule',today.display);text('schoolTimeReminder',today.reminder);
    if(state.historyDate!==null)text('checkinHistorySchoolSchedule',scheduleForDate(state.historyDate).display);
  }
  function changed(){state.notice='';render();refresh()}
  function addSlot(weekday){
    weekday=Number(weekday);if(!active()||!Number.isInteger(weekday)||weekday<1||weekday>7||state.draft.filter(row=>row.weekday===weekday).length>=MAX_PER_DAY)return false;
    const key=newKey();state.draft.push({key,weekday,start_time:'',end_time:''});changed();return key;
  }
  function updateSlot(key,field,value){
    if(!active()||!['start_time','end_time'].includes(field))return false;
    const row=state.draft.find(row=>row.key===key);if(!row)return false;
    row[field]=String(value??'');changed();return true;
  }
  function deleteSlot(key){
    if(!active()||!state.draft.some(row=>row.key===key))return false;
    state.draft=state.draft.filter(row=>row.key!==key);changed();return true;
  }
  function copyMonday(targets){
    if(!active())return false;
    const weekdays=[...new Set((Array.isArray(targets)?targets:[]).map(Number))].filter(day=>Number.isInteger(day)&&day>=2&&day<=5);
    if(!weekdays.length){state.notice='请先选择要复制到的工作日。';render();return false}
    const monday=state.draft.filter(row=>row.weekday===1),validation=normalizeSlots(monday);
    if(!validation.ok){state.notice='请先填写完整且不重叠的周一时间段，再复制。';render();return false}
    state.draft=state.draft.filter(row=>!weekdays.includes(row.weekday));
    for(const weekday of weekdays)for(const slot of validation.slots)state.draft.push({...slot,weekday,key:newKey()});
    state.notice=`已将周一${monday.length?'的时间段':'的无课安排'}复制到${weekdays.map(day=>DAYS[day]).join('、')}；请检查并手动保存。`;
    render();refresh();return true;
  }
  function useCloud(){
    if(!active()||!state.available||state.saving||!state.conflict)return false;
    replaceDraft(state.cloud);state.baseline=copy(state.cloud);state.conflict=false;state.notice='已采用云端课表；此前本地草稿已放弃。';render();refresh();return true;
  }
  function missingMigration(error){return ['42P01','PGRST205','PGRST202','42883'].includes(error?.code)||/does not exist|schema cache|could not find.*(?:table|function)/i.test(error?.message||'')}
  async function readRows(database,uid){
    const rows=[],seen=new Set();
    for(let start=0;;start+=1000){
      let query=database.from('school_schedule').select('id,user_id,weekday,start_time,end_time').eq('user_id',uid).order('weekday',{ascending:true}).order('start_time',{ascending:true}).order('id',{ascending:true});
      const paginated=typeof query.range==='function';if(paginated)query=query.range(start,start+999);
      const response=await query;if(response.error)return response;
      for(const row of response.data||[]){if(row.user_id!==uid)continue;if(row.id!=null){if(seen.has(row.id))continue;seen.add(row.id)}rows.push(row)}
      if(!paginated||(response.data||[]).length<1000)return {data:rows,error:null};
      if(account()?.id!==uid)return {data:[],error:null};
    }
  }
  async function load(){
    const current=account(),database=client();if(!current||!database){clear();return false}
    if(state.uid!==current.id){clear();state.uid=current.id}
    const uid=current.id,token=++state.loadToken,authEpoch=state.authEpoch;let response;
    try{response=await readRows(database,uid)}catch(error){response={error}}
    if(token!==state.loadToken||state.authEpoch!==authEpoch||state.uid!==uid||account()?.id!==uid)return false;
    const normalized=response.error?null:normalizeCloud(response.data);
    state.available=!response.error&&normalized.ok;
    if(response.error)state.loadError=missingMigration(response.error)?'school_schedule 尚未准备好，请先执行 v1.9.1 SQL migration；其他学习功能可继续使用。':'课表同步失败，当前草稿已保留，请稍后重新同步。';
    else if(!normalized.ok)state.loadError='云端课表格式无效，当前草稿已保留；请检查数据后重新同步。';
    else{state.loadError='';state.rpcUnavailable=false;acceptCloud(normalized.slots)}
    render();refresh();return state.available;
  }
  async function save(){
    const current=account(),database=client(),validation=normalizeSlots(state.draft);
    if(!current||!database||!active()||!state.available||state.rpcUnavailable||state.saving||state.conflict||!validation.ok||!draftDirty())return false;
    const submitted=copy(validation.slots),expected=copy(state.baseline),uid=current.id,authEpoch=state.authEpoch;
    state.saving=true;state.notice='';render();refresh();let response;
    try{response=await database.rpc('replace_school_schedule_v191',{p_slots:submitted,p_expected:expected})}catch(error){response={error}}
    if(state.authEpoch!==authEpoch||state.uid!==uid||account()?.id!==uid)return false;
    state.saving=false;
    if(response.error){
      if(missingMigration(response.error)){state.rpcUnavailable=true;state.notice='课表保存功能尚未准备好，请先执行 v1.9.1 SQL migration；当前草稿已保留。'}
      else state.notice='课表保存失败，当前草稿已保留，请稍后重试。';
      render();refresh();return false;
    }
    const result=response.data,normalized=normalizeCloud(result?.slots);
    if(!normalized.ok||!result||typeof result.ok!=='boolean'||(!result.ok&&result.conflict!==true)){
      state.notice='课表返回内容不一致，当前草稿已保留，请重新同步。';render();refresh();return false;
    }
    // An earlier snapshot cannot repaint a successfully confirmed RPC result.
    state.loadToken++;
    if(!result.ok){
      state.available=true;state.loadError='';state.rpcUnavailable=false;
      acceptCloud(normalized.slots);
      if(!draftDirty()){state.notice='当前课表已与云端一致。';render();refresh();return true}
      state.conflict=true;state.notice='保存已停止：云端课表已在其他设备发生变化。当前草稿已保留，请对照云端课表后再处理。';render();refresh();return false;
    }
    if(!same(normalized.slots,submitted)){
      state.notice='课表返回内容不一致，当前草稿已保留，请重新同步。';render();refresh();return false;
    }
    state.available=true;state.loadError='';state.rpcUnavailable=false;
    state.cloud=copy(normalized.slots);state.baseline=copy(normalized.slots);state.conflict=false;state.notice=draftDirty()?'整周课表已保存；保存期间继续编辑的内容仍在草稿中。':'整周课表已保存。';
    render();refresh();return true;
  }
  function clear(){
    state.loadToken++;state.authEpoch++;state.uid=null;state.baseline=[];state.cloud=[];state.draft=[];state.available=false;state.saving=false;state.conflict=false;state.rpcUnavailable=false;state.loadError='';state.notice='';state.structure='';state.historyDate=null;text('checkinHistorySchoolSchedule',scheduleForDate().display);render();
  }
  function init(){
    const days=byId('schoolScheduleDays');if(state.initialized||!days)return;
    state.initialized=true;
    days.addEventListener('input',event=>{const input=event.target;if(input?.dataset?.schoolField)updateSlot(input.dataset.schoolKey,input.dataset.schoolField,input.value)});
    days.addEventListener('change',event=>{const input=event.target;if(input?.dataset?.schoolField)updateSlot(input.dataset.schoolKey,input.dataset.schoolField,input.value)});
    days.addEventListener('click',event=>{
      const add=event.target.closest?.('[data-school-add]'),remove=event.target.closest?.('[data-school-delete]');
      if(add&&!add.disabled)addSlot(add.dataset.schoolAdd);else if(remove&&!remove.disabled)deleteSlot(remove.dataset.schoolDelete);
    });
    const action=()=>save(),button=byId('schoolScheduleSave');if(button)button.onclick=typeof guardDraftSave==='function'?guardDraftSave(action):action;
    const monday=byId('schoolScheduleCopyMonday');if(monday)monday.onclick=()=>copyMonday([...document.querySelectorAll('[data-school-copy-day]')].filter(input=>input.checked).map(input=>input.dataset.schoolCopyDay));
    const use=byId('schoolScheduleUseCloud');if(use)use.onclick=useCloud;
    document.addEventListener('visibilitychange',()=>render());
    render();
  }
  window.SchoolSchedule=Object.freeze({init,load,clear,render,renderDate,hasUnsavedChanges,scheduleForDate,normalizeSlots,addSlot,updateSlot,deleteSlot,copyMonday,useCloud,save});
})();
