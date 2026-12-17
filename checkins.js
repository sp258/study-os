// Daily check-ins use local calendar dates. Study totals remain live queries;
// only the user's summary and mood are stored in daily_checkins.
(() => {
  const MOODS = Object.freeze({none:'未选择',great:'状态很好',okay:'一般',tired:'有点累',slacking:'摸鱼'});
  const ACTIVITY_KINDS = new Set(['word_review','mistake_review','variant_completed']);
  const state = {uid:null,rows:[],activity:[],drafts:new Map(),saving:new Set(),available:false,activityAvailable:false,loadError:'',activityError:'',notice:'',selectedDate:null,month:null,todayEditorDate:null,loadToken:0,authEpoch:0,initialized:false};
  const byId = id => typeof $ === 'function' ? $(id) : document.getElementById(id);
  const safe = value => typeof esc === 'function' ? esc(value) : String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const clone = value => ({summary:String(value?.summary??''),mood:Object.hasOwn(MOODS,value?.mood)?value.mood:'none'});
  const same = (a,b) => a.summary===b.summary && a.mood===b.mood;
  const account = () => typeof user !== 'undefined' ? user : null;
  const client = () => typeof sb !== 'undefined' ? sb : null;
  const studyCache = () => typeof cache !== 'undefined' ? cache : {};
  const validDate = value => {
    if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
    const [year,month,day]=value.split('-').map(Number);
    const date=new Date(0);date.setFullYear(year,month-1,day);date.setHours(12,0,0,0);
    return date.getFullYear()===year&&date.getMonth()===month-1&&date.getDate()===day;
  };
  function localDate(value=new Date()){
    if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value))return validDate(value)?value:'';
    const date=value instanceof Date?value:new Date(value);
    if(!Number.isFinite(date.getTime()))return '';
    return `${String(date.getFullYear()).padStart(4,'0')}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
  }
  function addLocalDays(value,days){
    if(!validDate(value)||!Number.isInteger(days))return '';
    const [year,month,day]=value.split('-').map(Number);
    const date=new Date(0);date.setFullYear(year,month-1,day);date.setHours(12,0,0,0);date.setDate(date.getDate()+days);
    return localDate(date);
  }
  function monthShift(month,amount){
    if(!/^\d{4}-\d{2}$/.test(month)||!Number.isInteger(amount))return '';
    const date=new Date(`${month}-01T12:00:00`);if(!Number.isFinite(date.getTime()))return '';
    date.setMonth(date.getMonth()+amount);return localDate(date).slice(0,7);
  }
  function calendarDays(month){
    const first=`${month}-01`;if(!validDate(first))return [];
    const weekday=new Date(`${first}T12:00:00`).getDay();
    const start=addLocalDays(first,-((weekday+6)%7));
    return Array.from({length:42},(_,i)=>addLocalDays(start,i));
  }
  function streakForDates(dates,today=localDate()){
    if(!validDate(today))return 0;
    const checked=new Set(dates.filter(date=>validDate(date)&&date<=today));
    let day=checked.has(today)?today:addLocalDays(today,-1),count=0;
    while(checked.has(day)){count++;day=addLocalDays(day,-1)}
    return count;
  }
  function monthCount(dates,month){return new Set(dates.filter(date=>validDate(date)&&date.slice(0,7)===month)).size}
  function metricsForDate(date,data=studyCache(),activity=state.activity){
    const result={minutes:0,newWords:0,reviewedWords:0,newMistakes:0,reviewedMistakes:0,variants:0,correct:0,assisted:0,wrong:0};
    if(!validDate(date))return result;
    const onDay=value=>value!=null&&localDate(value)===date;
    for(const row of data.sessions||[]){
      const minutes=Number(row.minutes);
      if(onDay(row.started_at||row.created_at)&&Number.isFinite(minutes)&&minutes>0)result.minutes+=minutes;
    }
    result.newWords=(data.words||[]).filter(row=>onDay(row.created_at)).length;
    result.newMistakes=(data.mistakes||[]).filter(row=>onDay(row.created_at)).length;
    for(const row of activity){
      if(!ACTIVITY_KINDS.has(row.kind)||!onDay(row.occurred_at))continue;
      if(row.kind==='word_review')result.reviewedWords++;
      if(row.kind==='mistake_review')result.reviewedMistakes++;
      if(row.kind==='variant_completed')result.variants++;
      if(['correct','assisted','wrong'].includes(row.result))result[row.result]++;
    }
    return result;
  }
  function formatMinutes(value){
    const minutes=Math.max(0,Math.round(Number(value)||0)),hours=Math.floor(minutes/60);
    return hours?`${hours}h ${minutes%60}min`:`${minutes}min`;
  }
  function rowForDate(date){return state.rows.find(row=>row.checkin_date===date)}
  function draftForDate(date){
    if(!state.drafts.has(date)){
      const value=clone(rowForDate(date));state.drafts.set(date,{value:{...value},saved:{...value}});
    }
    return state.drafts.get(date);
  }
  function hasUnsavedChanges(){return state.saving.size>0||[...state.drafts.values()].some(draft=>!same(draft.value,draft.saved))}
  function setEditor(id,value){
    const element=byId(id);if(!element)return;
    const current=typeof getRawEditor==='function'?getRawEditor(id):element.value;
    if(current===value)return;
    if(typeof setRawEditor==='function')setRawEditor(id,value);else element.value=value;
  }
  function readEditor(id){return typeof getRawEditor==='function'?getRawEditor(id):byId(id)?.value??''}
  function setText(id,value){const element=byId(id);if(element)element.textContent=value}
  function refresh(){if(typeof refreshForUpdate==='function')refreshForUpdate()}
  function renderMetrics(id,metrics){
    const element=byId(id);if(!element)return;
    const complete=typeof learningSourcesReady==='undefined'||learningSourcesReady;
    const baseValue=value=>complete?value:'—';
    const activityValue=value=>state.activityAvailable?value:'—';
    const entries=[['学习时长',baseValue(formatMinutes(metrics.minutes))],['新增单词',baseValue(metrics.newWords)],['单词复习完成次数',activityValue(metrics.reviewedWords)],['新增错题',baseValue(metrics.newMistakes)],['错题复习完成次数',activityValue(metrics.reviewedMistakes)],['完成变式题',activityValue(metrics.variants)]];
    const markup=items=>items.map(([label,value])=>`<div class="checkin-metric"><strong class="checkin-metric-value">${safe(value)}</strong><span class="checkin-metric-label">${safe(label)}</span></div>`).join('');
    const results=`<p class="checkin-results">正确 ${activityValue(metrics.correct)} · 辅助 ${activityValue(metrics.assisted)} · 错误 ${activityValue(metrics.wrong)}</p>`;
    const prefix=id==='checkinMetrics'?'checkin':'checkinHistory';
    const groups=['Time','Word','Mistake','Variant'].map(name=>byId(`${prefix}${name}Stats`));
    // Fill the bodies, keeping the static section headings and calendar intact.
    if(groups.every(Boolean)){
      groups[0].innerHTML=markup(entries.slice(0,1));groups[1].innerHTML=markup(entries.slice(1,3));
      groups[2].innerHTML=markup(entries.slice(3,5));groups[3].innerHTML=markup(entries.slice(5))+results;
    }else element.innerHTML=markup(entries)+results;
  }
  function renderAssessment(id,date){
    const element=byId(id);if(!element)return;
    const metrics=window.WordAssessment?.getMetrics(date);
    if(!metrics?.ready){element.innerHTML='<p class="muted">考核统计尚未完整同步，请先执行 v1.9.1 migration 并重新同步。</p>';return}
    const entries=[['新增词',metrics.totalNew],['已考新词',metrics.completedNew],['剩余新词',metrics.remainingNew],['已考旧词',metrics.completedOld],...Object.entries({unknown:'不会',fuzzy:'模糊',known:'会了',mastered:'已掌握'}).map(([key,label])=>[label,metrics.examinedBuckets[key]])];
    element.innerHTML=entries.map(([label,value])=>`<div class="checkin-metric"><strong class="checkin-metric-value">${safe(value)}</strong><span class="checkin-metric-label">${safe(label)}</span></div>`).join('');
  }
  async function loadAssessmentDate(date){
    const uid=account()?.id,epoch=state.authEpoch;
    if(!uid||state.uid!==uid||!window.WordAssessment?.loadDate)return;
    try{await window.WordAssessment.loadDate(date)}catch(error){/* An unavailable assessment must not block check-ins. */}
    if(account()?.id===uid&&state.uid===uid&&state.authEpoch===epoch)render();
  }
  function render(){
    const today=localDate();
    if(!state.selectedDate)state.selectedDate=today;
    if(!state.month)state.month=today.slice(0,7);
    const visibleCache=state.uid===account()?.id?studyCache():{};
    renderMetrics('checkinMetrics',metricsForDate(today,visibleCache));
    renderMetrics('checkinDayMetrics',metricsForDate(state.selectedDate,visibleCache));
    renderAssessment('checkinAssessmentStats',today);
    renderAssessment('checkinHistoryAssessmentStats',state.selectedDate);
    window.SchoolSchedule?.renderDate(state.selectedDate,'checkinHistorySchoolSchedule');
    const dates=state.rows.map(row=>row.checkin_date);
    setText('checkinStreak',`连续打卡 ${streakForDates(dates,today)} 天`);
    setText('checkinMonthCount',`本月打卡 ${monthCount(dates,today.slice(0,7))} 天`);
    setText('checkinMonthLabel',`${state.month.replace('-',' 年 ')} 月 · 已打卡 ${monthCount(dates,state.month)} 天`);
    setText('checkinSelectedDate',state.selectedDate===today?`${state.selectedDate} · 今天`:state.selectedDate);
    const current=draftForDate(today),selected=draftForDate(state.selectedDate),checked=rowForDate(state.selectedDate);
    state.todayEditorDate=today;
    setEditor('checkinSummary',current.value.summary);setEditor('checkinHistorySummary',selected.value.summary);
    for(const [id,draft] of [['checkinMood',current],['checkinHistoryMood',selected]]){const element=byId(id);if(element)element.value=draft.value.mood}
    const todayButton=byId('saveCheckin'),historyButton=byId('saveHistoryCheckin');
    if(todayButton){todayButton.disabled=!state.available||state.saving.has(today);todayButton.textContent=state.saving.has(today)?'保存中…':rowForDate(today)?'更新今日打卡':'完成今日打卡'}
    const editable=state.selectedDate<=today;
    if(historyButton){historyButton.disabled=!state.available||!editable||state.saving.has(state.selectedDate);historyButton.textContent=state.saving.has(state.selectedDate)?'保存中…':checked?'保存总结':state.selectedDate===today?'完成今日打卡':'补存这一天打卡'}
    for(const id of ['checkinHistorySummary','checkinHistoryMood']){const element=byId(id);if(element)element.disabled=!editable}
    setText('checkinHistoryStatus',checked?'已打卡，可修改这一天的总结和状态。':state.selectedDate===today?'今天尚未打卡。':'这一天未打卡；可以填写总结后，点击“补存这一天打卡”。学习统计实时计算，旧版未采集的复习与变式结果无法补算。');
    const notes=[state.loadError,state.activityError,state.notice];
    if(typeof learningSourcesReady!=='undefined'&&!learningSourcesReady)notes.push('学习时长和新增记录尚未完整同步，暂不显示这些统计；总结仍可保存。');
    if(!state.activityError)notes.push('复习与变式次数从 v1.9 开始记录；旧版未采集的历史结果无法还原。');
    setText('checkinMessage',notes.filter(Boolean).join(' '));
    const next=byId('checkinNextMonth');if(next)next.disabled=state.month>=today.slice(0,7);
    const calendar=byId('checkinCalendar');
    if(calendar){
      const checkedDates=new Set(dates);
      calendar.innerHTML=calendarDays(state.month).map(date=>{
        const isChecked=checkedDates.has(date),isToday=date===today,isSelected=date===state.selectedDate;
        const classes=['checkin-day',date.slice(0,7)!==state.month?'is-outside':'',isChecked?'is-checked':'',isToday?'is-today':'',isSelected?'is-selected':'',date>today?'is-future':''].filter(Boolean).join(' ');
        return `<button type="button" class="${classes}" data-checkin-date="${date}" aria-label="${date}${isToday?' 今天':''}${isChecked?' 已打卡':' 未打卡'}" aria-pressed="${isSelected}"${date>today?' disabled':''}><span>${Number(date.slice(-2))}</span><span class="checkin-day-mark" aria-hidden="true">${isChecked?'✓':''}</span></button>`;
      }).join('');
    }
  }
  function reconcileDrafts(){
    for(const [date,draft] of state.drafts){
      const server=clone(rowForDate(date));
      if(same(draft.value,draft.saved)){draft.value={...server};draft.saved={...server}}
      else if(same(draft.value,server))draft.saved={...server};
    }
  }
  function missingTable(error){return ['42P01','PGRST205'].includes(error?.code)||/does not exist|schema cache|could not find.*table/i.test(error?.message||'')}
  function tableError(table,error){
    if(missingTable(error))return `${table} 尚未准备好，请先执行 v1.9 SQL migration；其他学习功能可继续使用。`;
    return table==='daily_checkins'?'打卡同步失败，请稍后重新同步；当前输入已保留。':'学习次数同步失败；当前复习和变式统计暂不可用。';
  }
  async function readTable(database,table,fields,order,uid){
    const rows=[];
    const distinctRows=()=>{
      const seen=new Set();
      return rows.filter(row=>{
        if(row.id==null)return true;
        if(seen.has(row.id))return false;
        seen.add(row.id);return true;
      });
    };
    for(let start=0;;start+=1000){
      let query=database.from(table).select(fields).eq('user_id',uid).order(order,{ascending:false}).order('id',{ascending:false});
      const paginated=typeof query.range==='function';
      if(paginated)query=query.range(start,start+999);
      const result=await query;if(result.error)return result;
      rows.push(...result.data||[]);
      if(!paginated||(result.data||[]).length<1000)return {data:distinctRows(),error:null};
      if(account()?.id!==uid)return {data:[],error:null};
    }
  }
  async function load(){
    const active=account(),database=client();if(!active||!database){clear();return}
    if(state.uid!==active.id){clear();state.uid=active.id}
    const uid=active.id,token=++state.loadToken;
    const queries=[['daily_checkins','id,user_id,checkin_date,summary,mood,created_at,updated_at','checkin_date'],['learning_activity','id,user_id,kind,result,occurred_at','occurred_at']];
    const results=await Promise.all(queries.map(async([table,fields,order])=>{
      try{return await readTable(database,table,fields,order,uid)}
      catch(error){return {data:null,error}}
    }));
    if(token!==state.loadToken||state.uid!==uid||account()?.id!==uid)return;
    const [checkins,activity]=results;
    state.available=!checkins.error;state.activityAvailable=!activity.error;
    state.loadError=checkins.error?tableError('daily_checkins',checkins.error):'';
    state.activityError=activity.error?tableError('learning_activity',activity.error):'';
    if(!checkins.error){state.rows=(checkins.data||[]).filter(row=>row.user_id===uid&&validDate(row.checkin_date)&&row.checkin_date<=localDate());reconcileDrafts()}
    if(!activity.error)state.activity=(activity.data||[]).filter(row=>row.user_id===uid&&ACTIVITY_KINDS.has(row.kind));
    if(state.selectedDate&&state.selectedDate!==localDate()){
      await loadAssessmentDate(state.selectedDate);
      if(token!==state.loadToken||state.uid!==uid||account()?.id!==uid)return;
    }
    render();refresh();
  }
  async function saveDate(date){
    const active=account(),database=client(),today=localDate();
    if(!active||!database||state.uid!==active.id||!state.available||state.saving.has(date))return false;
    if(!validDate(date)||date>today)return false;
    const draft=draftForDate(date),submitted=clone(draft.value),uid=active.id,authEpoch=state.authEpoch;
    state.saving.add(date);state.notice='';render();refresh();
    let response;
    try{response=await database.from('daily_checkins').upsert({user_id:uid,checkin_date:date,...submitted},{onConflict:'user_id,checkin_date'}).select('id,user_id,checkin_date,summary,mood,created_at,updated_at').single()}
    catch(error){response={error}}
    // A request from an old account must never repaint a newly signed-in account.
    if(state.authEpoch!==authEpoch||state.uid!==uid||account()?.id!==uid)return false;
    state.saving.delete(date);
    if(response.error||!response.data){state.notice='打卡保存失败，输入已保留，请稍后重试。';render();refresh();return false}
    const saved=response.data;
    if(saved.user_id!==uid||saved.checkin_date!==date){state.notice='打卡返回内容不一致，输入已保留，请重新同步。';render();refresh();return false}
    // A snapshot read started before this completed write cannot repaint it.
    state.loadToken++;
    const index=state.rows.findIndex(row=>row.checkin_date===date);
    if(index<0)state.rows.push(saved);else state.rows[index]=saved;
    // A concurrent load may have reconciled this same draft. Acknowledging the
    // submitted value keeps edits made during the request dirty and untouched.
    const latest=draftForDate(date);latest.saved=clone(saved);
    if(same(latest.value,submitted))latest.value=clone(saved);
    state.notice=date===today?'今日打卡已保存。':'历史总结已保存。';
    render();refresh();return true;
  }
  function onEdit(history){
    const date=history?state.selectedDate:state.todayEditorDate||localDate();if(!date)return;
    const summary=history?'checkinHistorySummary':'checkinSummary',mood=history?'checkinHistoryMood':'checkinMood';
    const selected=byId(mood)?.value;
    draftForDate(date).value={summary:readEditor(summary),mood:Object.hasOwn(MOODS,selected)?selected:'none'};
    if(state.selectedDate===state.todayEditorDate){
      setEditor(history?'checkinSummary':'checkinHistorySummary',draftForDate(date).value.summary);
      const mirror=byId(history?'checkinMood':'checkinHistoryMood');if(mirror)mirror.value=draftForDate(date).value.mood;
    }
    state.notice='';refresh();
  }
  function selectDate(date){
    if(!validDate(date)||date>localDate())return;
    state.selectedDate=date;state.month=date.slice(0,7);render();
    void loadAssessmentDate(date);
  }
  function clear(){
    state.loadToken++;state.authEpoch++;state.uid=null;state.rows=[];state.activity=[];state.drafts.clear();state.saving.clear();state.available=false;state.activityAvailable=false;state.loadError='';state.activityError='';state.notice='';state.selectedDate=localDate();state.month=localDate().slice(0,7);state.todayEditorDate=localDate();
    setEditor('checkinSummary','');setEditor('checkinHistorySummary','');
    render();
  }
  function init(){
    if(state.initialized)return;
    if(!byId('checkinSummary')||!byId('checkinCalendar'))return;
    state.initialized=true;
    for(const [id,history] of [['checkinSummary',false],['checkinMood',false],['checkinHistorySummary',true],['checkinHistoryMood',true]]){
      byId(id)?.addEventListener(id.endsWith('Mood')?'change':'input',()=>onEdit(history));
    }
    const saveToday=()=>{
      onEdit(false);
      if(state.todayEditorDate!==localDate()){
        state.selectedDate=localDate();state.month=localDate().slice(0,7);state.notice='日期已切换到今天，昨日草稿已保留，请填写今日总结后再打卡。';render();refresh();return false;
      }
      return saveDate(localDate());
    };
    for(const [id,action] of [['saveCheckin',saveToday],['saveHistoryCheckin',()=>{onEdit(true);return saveDate(state.selectedDate)}]]){
      const element=byId(id);if(element)element.onclick=typeof guardDraftSave==='function'?guardDraftSave(action):action;
    }
    byId('checkinCalendar').addEventListener('click',event=>{
      const button=event.target.closest?.('[data-checkin-date]');if(button&&!button.disabled)selectDate(button.dataset.checkinDate);
    });
    byId('checkinPreviousMonth').onclick=()=>{state.month=monthShift(state.month,-1);render()};
    byId('checkinNextMonth').onclick=()=>{const next=monthShift(state.month,1);if(next<=localDate().slice(0,7)){state.month=next;render()}};
    byId('checkinToday').onclick=()=>selectDate(localDate());
    let day=localDate();
    const rollover=()=>{const next=localDate();if(next!==day){const followed=state.selectedDate===day;day=next;if(followed){state.selectedDate=next;state.month=next.slice(0,7)}render();window.SchoolSchedule?.render();void loadAssessmentDate(next);refresh()}};
    document.addEventListener('visibilitychange',rollover);setInterval(rollover,60000);
    render();
  }
  window.StudyCheckins=Object.freeze({init,load,render,clear,hasUnsavedChanges,localDate,addLocalDays,validDate,monthShift,calendarDays,streakForDates,monthCount,metricsForDate,formatMinutes,selectDate,saveDate});
})();
