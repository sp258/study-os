const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'..','checkins.js'),'utf8');
process.env.TZ='UTC';
const copy=value=>JSON.parse(JSON.stringify(value));
const ids=['checkinMetrics','checkinSummary','checkinMood','saveCheckin','checkinMessage','checkinStreak','checkinMonthCount','checkinCalendar','checkinMonthLabel','checkinPreviousMonth','checkinNextMonth','checkinToday','checkinSelectedDate','checkinDayMetrics','checkinHistorySummary','checkinHistoryMood','saveHistoryCheckin','checkinHistoryStatus'];
class Element{
  constructor(id){this.id=id;this.value=id.endsWith('Mood')?'none':'';this.textContent='';this.innerHTML='';this.disabled=false;this.listeners={}}
  addEventListener(name,listener){(this.listeners[name]??=[]).push(listener)}
  dispatch(name){for(const listener of this.listeners[name]||[])listener({type:name,target:this})}
  click(){if(!this.disabled)return this.onclick?.({target:this})}
}
function harness(options={}){
  const elements=Object.fromEntries([...ids,...options.extraIds||[]].map(id=>[id,new Element(id)])),raw=new Map();
  let now=new Date(options.now||'2026-10-11T12:00:00Z').getTime(),saveCount=0;
  const data={daily_checkins:copy(options.checkins||[]),learning_activity:copy(options.activity||[])};
  const control={data,reads:[],writes:[],errors:{},holdSave:false,pending:[],loadHooks:{},refreshes:0};
  class ClockDate extends Date{constructor(...args){super(...(args.length?args:[now]))}static now(){return now}}
  class Query{
    constructor(table){this.table=table;this.filters=[];this.start=0;this.end=Infinity;this.payload=null;this.options=null}
    select(){return this}
    eq(column,value){this.filters.push([column,value]);return this}
    order(){return this}
    range(start,end){this.start=start;this.end=end;return this}
    upsert(payload,upsertOptions){this.payload=copy(payload);this.options=copy(upsertOptions);return this}
    async single(){
      const request={table:this.table,payload:this.payload,options:this.options};control.writes.push(request);
      const finish=()=>{
        if(control.errors.save)return {error:copy(control.errors.save)};
        const payload=this.payload,index=data[this.table].findIndex(row=>row.user_id===payload.user_id&&row.checkin_date===payload.checkin_date);
        const saved={...(data[this.table][index]||{}),...payload,id:data[this.table][index]?.id||`checkin-${++saveCount}`,created_at:data[this.table][index]?.created_at||new Date(now).toISOString(),updated_at:new Date(now+saveCount).toISOString()};
        if(index<0)data[this.table].push(saved);else data[this.table][index]=saved;
        return {data:copy(saved),error:null};
      };
      if(control.holdSave)return new Promise(resolve=>control.pending.push(()=>resolve(finish())));
      return finish();
    }
    then(resolve,reject){
      control.reads.push({table:this.table,filters:copy(this.filters),start:this.start,end:this.end});
      const finish=()=>control.errors[this.table]?{error:copy(control.errors[this.table])}:{data:copy(data[this.table].filter(row=>this.filters.every(([column,value])=>row[column]===value)).slice(this.start,this.end+1)),error:null};
      return Promise.resolve(control.loadHooks[this.table]?.(finish)||finish()).then(resolve,reject);
    }
  }
  const context={window:options.modules||{},document:{getElementById:id=>elements[id]||null,addEventListener(){}},Date:ClockDate,console,setInterval(){},user:{id:'user-1'},sb:{from:table=>new Query(table)},cache:options.cache||{sessions:[],words:[],mistakes:[],variants:[]},$:id=>elements[id],
    esc:value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])),
    setRawEditor(id,value){elements[id].value=String(value);raw.set(id,{raw:String(value),visible:elements[id].value})},
    getRawEditor(id){const saved=raw.get(id);return saved?.visible===elements[id].value?saved.raw:elements[id].value},
    refreshForUpdate(){control.refreshes++},guardDraftSave:action=>action};
  vm.createContext(context);vm.runInContext(source,context,{filename:'checkins.js'});
  const api=context.window.StudyCheckins;api.init();
  return {api,context,elements,control,setNow(value){now=new Date(value).getTime()},edit(summary,mood='none',history=false){elements[history?'checkinHistorySummary':'checkinSummary'].value=summary;elements[history?'checkinHistoryMood':'checkinMood'].value=mood;elements[history?'checkinHistorySummary':'checkinSummary'].dispatch('input')}};
}
function row(date,summary='existing',extra={}){return {id:`row-${date}`,user_id:'user-1',checkin_date:date,summary,mood:'okay',created_at:'2026-10-01T00:00:00Z',updated_at:'2026-10-01T00:00:00Z',...extra}}

test('local dates honor both sides of UTC midnight without UTC slicing',()=>{
  const previous=process.env.TZ;
  try{
    process.env.TZ='Asia/Shanghai';const east=harness();
    assert.equal(east.api.localDate('2026-10-10T17:00:00Z'),'2026-10-11');
    assert.equal(east.api.addLocalDays('2026-10-11',-1),'2026-10-10');
    process.env.TZ='America/Los_Angeles';const west=harness();
    assert.equal(west.api.localDate('2026-10-11T01:00:00Z'),'2026-10-10');
  }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous}
});
test('local date arithmetic validates dates and spans leap years, month boundaries and DST',()=>{
  const {api}=harness();
  assert.equal(api.addLocalDays('2024-02-28',1),'2024-02-29');
  assert.equal(api.addLocalDays('2024-02-29',1),'2024-03-01');
  assert.equal(api.addLocalDays('2026-01-01',-1),'2025-12-31');
  assert.equal(api.addLocalDays('2026-03-08',1),'2026-03-09');
  assert.equal(api.addLocalDays('2026-02-29',1),'');
  assert.equal(api.localDate('not a date'),'');
  assert.equal(api.localDate('2026-02-30'),'');
  assert.equal(api.addLocalDays('2026-10-11',0.5),'');
  assert.equal(api.monthShift('2026-01',-1),'2025-12');
});
test('calendar starts Monday, covers 42 dates, and month counts ignore duplicate dates',()=>{
  const {api}=harness();const dates=Array.from(api.calendarDays('2026-10'));
  assert.equal(dates.length,42);assert.equal(dates[0],'2026-09-28');assert.equal(dates[41],'2026-11-08');
  assert.equal(api.monthCount(['2026-10-01','2026-10-01','2026-09-30','bad'],'2026-10'),1);
});
test('streak accepts an unsigned today when yesterday continues, and rejects future/gap dates',()=>{
  const {api}=harness();
  assert.equal(api.streakForDates(['2026-10-09','2026-10-10'],'2026-10-11'),2);
  assert.equal(api.streakForDates(['2026-10-08','2026-10-10','2026-10-11','2026-10-12'],'2026-10-11'),2);
  assert.equal(api.streakForDates(['2026-10-09','2026-10-12'],'2026-10-11'),0);
});
test('automatic metrics reuse sessions/new-item dates and events, never infer old review history',()=>{
  const {api}=harness();
  const metrics=api.metricsForDate('2026-10-11',{sessions:[{started_at:'2026-10-11T12:00:00Z',minutes:25},{created_at:'2026-10-11T11:00:00Z',minutes:10},{started_at:'2026-10-10T11:00:00Z',minutes:100},{created_at:'2026-10-11T11:00:00Z',minutes:-5}],words:[{created_at:'2026-10-11T11:00:00Z',reviews:500},{created_at:'2026-10-10T11:00:00Z'}],mistakes:[{created_at:'2026-10-11T11:00:00Z',reviews:200}],variants:[{created_at:'2026-10-11T11:00:00Z',result:'correct'}]},[{kind:'word_review',result:'correct',occurred_at:'2026-10-11T11:00:00Z'},{kind:'mistake_review',result:'assisted',occurred_at:'2026-10-11T11:00:00Z'},{kind:'variant_completed',result:'wrong',occurred_at:'2026-10-11T11:00:00Z'},{kind:'word_review',result:'wrong',occurred_at:'2026-10-10T11:00:00Z'},{kind:'unknown',result:'correct',occurred_at:'2026-10-11T11:00:00Z'}]);
  assert.deepEqual(copy(metrics),{minutes:35,newWords:1,reviewedWords:1,newMistakes:1,reviewedMistakes:1,variants:1,correct:1,assisted:1,wrong:1});
  assert.equal(api.formatMinutes(156),'2h 36min');
});
test('daily and event reads are explicitly scoped to the signed-in owner',async()=>{
  const h=harness({checkins:[row('2026-10-11'),row('2026-10-10','foreign',{user_id:'other'})]});await h.api.load();
  assert.equal(h.elements.checkinSummary.value,'existing');
  assert.equal(h.elements.checkinStreak.textContent,'连续打卡 1 天');
  assert.ok(h.control.reads.every(read=>read.filters.some(([column,value])=>column==='user_id'&&value==='user-1')));
});
test('activity reads page past the Supabase default 1000 rows',async()=>{
  const activity=Array.from({length:1001},(_,index)=>({id:index,user_id:'user-1',kind:'word_review',result:'correct',occurred_at:'2026-10-11T10:00:00Z'}));
  const h=harness({activity});await h.api.load();
  assert.ok(h.control.reads.some(read=>read.table==='learning_activity'&&read.start===1000));
  assert.match(h.elements.checkinMetrics.innerHTML,/>1001</);
});
test('overlapping pagination rows are counted once by id while id-less fixture rows remain distinct',async()=>{
  const activity=Array.from({length:1000},(_,index)=>({id:index,user_id:'user-1',kind:'word_review',result:'correct',occurred_at:'2026-10-11T10:00:00Z'}));
  activity.push({...activity[0]},{user_id:'user-1',kind:'word_review',result:'correct',occurred_at:'2026-10-11T10:00:00Z'},{user_id:'user-1',kind:'word_review',result:'correct',occurred_at:'2026-10-11T10:00:00Z'});
  const h=harness({activity});await h.api.load();
  assert.ok(h.control.reads.some(read=>read.table==='learning_activity'&&read.start===1000));
  assert.match(h.elements.checkinMetrics.innerHTML,/>1002</);
  assert.match(h.elements.checkinMetrics.innerHTML,/正确 1002/);
  assert.ok(!h.elements.checkinMetrics.innerHTML.includes('1003'));
});
test('a missing migration disables check-in saves without throwing or claiming zero activity',async()=>{
  const h=harness();h.control.errors.daily_checkins={code:'PGRST205',message:'Could not find the table in the schema cache'};h.control.errors.learning_activity={code:'42P01',message:'does not exist'};
  await h.api.load();assert.equal(h.elements.saveCheckin.disabled,true);assert.match(h.elements.checkinMessage.textContent,/SQL migration/);assert.match(h.elements.checkinMetrics.innerHTML,/>—</);
  assert.equal(h.control.writes.length,0);
});
test('partial legacy-source synchronization displays unavailable base metrics instead of false zeros',async()=>{
  const h=harness();h.context.learningSourcesReady=false;await h.api.load();
  assert.match(h.elements.checkinMetrics.innerHTML,/class="checkin-metric-value">—</);
  assert.match(h.elements.checkinMessage.textContent,/尚未完整同步/);
  h.edit('学习统计失败时仍可保留我的总结');await h.elements.saveCheckin.click();
  assert.equal(h.control.data.daily_checkins[0].summary,'学习统计失败时仍可保留我的总结');
});
test('one local date uses owner/date upsert and updates instead of duplicating, preserving exact summary',async()=>{
  const h=harness();await h.api.load();const raw='  总结 $α^2$\r\n第二行 <b>原文</b>  ';
  h.edit(raw,'great');assert.equal(h.api.hasUnsavedChanges(),true);await h.elements.saveCheckin.click();
  assert.equal(h.control.data.daily_checkins.length,1);assert.equal(h.control.data.daily_checkins[0].summary,raw);
  assert.deepEqual(h.control.writes[0].options,{onConflict:'user_id,checkin_date'});assert.equal(h.api.hasUnsavedChanges(),false);
  h.edit('第二次','tired');await h.elements.saveCheckin.click();assert.equal(h.control.data.daily_checkins.length,1);assert.equal(h.control.data.daily_checkins[0].summary,'第二次');
  assert.equal(Object.hasOwn(h.control.writes[0].payload,'minutes'),false);
});
test('summary markup stays in the editor and never gets injected into displayed HTML',async()=>{
  const h=harness({checkins:[row('2026-10-11','<img src=x onerror=evil()>')]});await h.api.load();
  assert.equal(h.elements.checkinSummary.value,'<img src=x onerror=evil()>');
  assert.ok(!h.elements.checkinCalendar.innerHTML.includes('onerror'));
  assert.ok(!h.elements.checkinMetrics.innerHTML.includes('onerror'));
});
test('failed saves retain summary and mood, allow retry, and remain dirty',async()=>{
  const h=harness();await h.api.load();h.edit('继续学习','tired');h.control.errors.save={message:'offline'};
  await h.elements.saveCheckin.click();assert.equal(h.elements.checkinSummary.value,'继续学习');assert.equal(h.elements.checkinMood.value,'tired');assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.elements.saveCheckin.disabled,false);assert.match(h.elements.checkinMessage.textContent,/保存失败/);
  delete h.control.errors.save;await h.elements.saveCheckin.click();assert.equal(h.api.hasUnsavedChanges(),false);
});
test('duplicate clicks are blocked and typing while save is pending remains dirty',async()=>{
  const h=harness();await h.api.load();h.edit('提交的总结','okay');h.control.holdSave=true;
  const save=h.elements.saveCheckin.click();assert.equal(h.elements.saveCheckin.disabled,true);assert.equal(h.api.hasUnsavedChanges(),true);
  await h.api.saveDate('2026-10-11');assert.equal(h.control.writes.length,1);
  h.edit('请求期间继续写','great');h.control.pending.shift()();await save;
  assert.equal(h.control.data.daily_checkins[0].summary,'提交的总结');assert.equal(h.elements.checkinSummary.value,'请求期间继续写');assert.equal(h.api.hasUnsavedChanges(),true);
});
test('reloads preserve unsaved inputs, and content already synchronized by another device becomes clean',async()=>{
  const h=harness({checkins:[row('2026-10-11','原总结')]});await h.api.load();h.edit('本地草稿','great');
  h.control.data.daily_checkins[0]={...row('2026-10-11','别处更改'),mood:'tired'};await h.api.load();
  assert.equal(h.elements.checkinSummary.value,'本地草稿');assert.equal(h.api.hasUnsavedChanges(),true);
  h.control.data.daily_checkins[0]={...row('2026-10-11','本地草稿'),mood:'great'};await h.api.load();assert.equal(h.api.hasUnsavedChanges(),false);
  h.control.data.daily_checkins[0]=row('2026-10-11','最新远端');await h.api.load();assert.equal(h.elements.checkinSummary.value,'最新远端');
});
test('a stale snapshot read cannot remove a check-in that was saved while the read was in flight',async()=>{
  const h=harness();await h.api.load();let release;
  h.control.loadHooks.daily_checkins=finish=>{const snapshot=finish();return new Promise(resolve=>{release=()=>resolve(snapshot)})};
  const reload=h.api.load();await Promise.resolve();await Promise.resolve();
  h.edit('读取期间保存的新总结','great');await h.elements.saveCheckin.click();
  assert.equal(h.api.hasUnsavedChanges(),false);release();await reload;
  assert.equal(h.elements.checkinSummary.value,'读取期间保存的新总结');assert.equal(h.elements.saveCheckin.textContent,'更新今日打卡');assert.equal(h.api.hasUnsavedChanges(),false);
});
test('historical drafts persist while navigating and unmarked own dates allow explicit backfill',async()=>{
  const h=harness({checkins:[row('2026-10-10','昨天')]});await h.api.load();h.api.selectDate('2026-10-10');h.edit('昨天补充','slacking',true);
  h.api.selectDate('2026-10-09');assert.equal(h.elements.saveHistoryCheckin.disabled,false);assert.equal(h.elements.saveHistoryCheckin.textContent,'补存这一天打卡');assert.equal(h.control.writes.length,0);
  h.api.selectDate('2026-10-10');assert.equal(h.elements.checkinHistorySummary.value,'昨天补充');await h.elements.saveHistoryCheckin.click();assert.equal(h.control.data.daily_checkins[0].summary,'昨天补充');assert.equal(h.control.writes[0].payload.checkin_date,'2026-10-10');
  h.api.selectDate('2026-10-12');assert.equal(h.elements.checkinSelectedDate.textContent,'2026-10-10');assert.equal(await h.api.saveDate('2026-10-12'),false);
  h.api.selectDate('2026-10-09');h.edit('明确补存的总结','okay',true);await h.elements.saveHistoryCheckin.click();assert.equal(h.control.data.daily_checkins.length,2);assert.equal(h.control.writes[1].payload.checkin_date,'2026-10-09');assert.equal(h.control.writes[1].payload.user_id,'user-1');
});
test('today and selected-day editors share one draft when both show today',async()=>{
  const h=harness();await h.api.load();h.edit('首页编辑','great');assert.equal(h.elements.checkinHistorySummary.value,'首页编辑');
  h.edit('日历编辑','tired',true);assert.equal(h.elements.checkinSummary.value,'日历编辑');assert.equal(h.elements.checkinMood.value,'tired');await h.elements.saveHistoryCheckin.click();assert.equal(h.api.hasUnsavedChanges(),false);
});
test('month navigation labels the displayed count separately while the dashboard keeps the current month',async()=>{
  const h=harness({checkins:[row('2026-09-30'),row('2026-10-10')]});await h.api.load();h.elements.checkinPreviousMonth.click();
  assert.equal(h.elements.checkinMonthCount.textContent,'本月打卡 1 天');assert.equal(h.elements.checkinMonthLabel.textContent,'2026 年 09 月 · 已打卡 1 天');assert.equal(h.elements.checkinNextMonth.disabled,false);h.elements.checkinNextMonth.click();assert.equal(h.elements.checkinNextMonth.disabled,true);
  assert.match(h.elements.checkinCalendar.innerHTML,/data-checkin-date="2026-10-12"[^>]* disabled/);assert.match(h.elements.checkinCalendar.innerHTML,/data-checkin-date="2026-10-11"[^>]*今天/);
});
test('auth changes discard drafts and late save responses cannot repaint another account',async()=>{
  const h=harness();await h.api.load();h.edit('用户一的总结');h.control.holdSave=true;const save=h.elements.saveCheckin.click();
  h.api.clear();h.context.user={id:'user-2'};await h.api.load();assert.equal(h.elements.checkinSummary.value,'');assert.equal(h.api.hasUnsavedChanges(),false);
  h.control.pending.shift()();await save;assert.equal(h.elements.checkinSummary.value,'');assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.control.writes[0].payload.user_id,'user-1');
});
test('signing out and back into the same account still isolates the old save response',async()=>{
  const h=harness();await h.api.load();h.edit('上一次登录提交的总结');h.control.holdSave=true;const save=h.elements.saveCheckin.click();
  h.api.clear();h.context.user=null;h.context.user={id:'user-1'};await h.api.load();h.edit('重新登录后的新草稿','great');
  h.control.pending.shift()();await save;assert.equal(h.elements.checkinSummary.value,'重新登录后的新草稿');assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.elements.saveCheckin.textContent,'完成今日打卡');
});
test('a late read from the previous account is ignored',async()=>{
  const h=harness({checkins:[row('2026-10-11','旧账户'),row('2026-10-11','新账户',{user_id:'user-2'})]});
  let release;h.control.loadHooks.daily_checkins=finish=>new Promise(resolve=>{release=()=>resolve(finish())});
  const oldLoad=h.api.load();await Promise.resolve();await Promise.resolve();h.api.clear();h.context.user={id:'user-2'};delete h.control.loadHooks.daily_checkins;await h.api.load();release();await oldLoad;
  assert.equal(h.elements.checkinSummary.value,'新账户');
});
test('midnight switches to a new local day while retaining the previous unsaved draft',async()=>{
  const h=harness({now:'2026-10-11T23:59:00Z'});await h.api.load();h.edit('未保存的昨天');h.setNow('2026-10-12T00:01:00Z');h.api.render();
  assert.equal(h.elements.checkinSummary.value,'');h.api.selectDate('2026-10-11');assert.equal(h.elements.checkinHistorySummary.value,'未保存的昨天');assert.equal(h.api.hasUnsavedChanges(),true);
});
test('a click just after midnight cannot copy the still-visible previous summary into the new day',async()=>{
  const h=harness({now:'2026-10-11T23:59:59Z'});await h.api.load();h.edit('昨日的完整总结','great');h.setNow('2026-10-12T00:00:01Z');
  await h.elements.saveCheckin.click();assert.equal(h.control.writes.length,0);assert.equal(h.elements.checkinSummary.value,'');assert.match(h.elements.checkinMessage.textContent,/昨日草稿已保留/);
  h.api.selectDate('2026-10-11');assert.equal(h.elements.checkinHistorySummary.value,'昨日的完整总结');
  assert.equal(h.elements.saveHistoryCheckin.textContent,'补存这一天打卡');await h.elements.saveHistoryCheckin.click();assert.equal(h.control.writes[0].payload.checkin_date,'2026-10-11');assert.equal(h.api.hasUnsavedChanges(),false);
});

test('grouped metrics retain section headings and show unique assessment totals separately',async()=>{
  const extraIds=['checkinTimeStats','checkinWordStats','checkinMistakeStats','checkinVariantStats','checkinAssessmentStats'];
  const metrics={ready:true,totalNew:47,completedNew:31,remainingNew:16,completedOld:20,examinedBuckets:{unknown:8,fuzzy:14,known:19,mastered:10}};
  const h=harness({extraIds,modules:{WordAssessment:{getMetrics:()=>metrics}},cache:{sessions:[{minutes:25,created_at:'2026-10-11T10:00:00Z'}],words:[],mistakes:[]}});
  h.elements.checkinMetrics.innerHTML='<h3>学习时长</h3>';await h.api.load();
  assert.equal(h.elements.checkinMetrics.innerHTML,'<h3>学习时长</h3>');
  assert.match(h.elements.checkinTimeStats.innerHTML,/25min/);
  assert.match(h.elements.checkinWordStats.innerHTML,/新增单词/);
  assert.ok(!h.elements.checkinWordStats.innerHTML.includes('变式'));
  assert.match(h.elements.checkinVariantStats.innerHTML,/完成变式题/);
  assert.match(h.elements.checkinAssessmentStats.innerHTML,/>31<.*已考新词/);
  assert.match(h.elements.checkinAssessmentStats.innerHTML,/>16<.*剩余新词/);
  assert.match(h.elements.checkinAssessmentStats.innerHTML,/>20<.*已考旧词/);
});
test('historical assessment reloads by selected date without writing check-ins or adding school occupancy to timers',async()=>{
  const loads=[],courses=[],extraIds=['checkinHistoryAssessmentStats','checkinHistorySchoolSchedule'];
  let ready=false;
  const h=harness({extraIds,modules:{WordAssessment:{getMetrics:()=>({ready,totalNew:3,completedNew:2,remainingNew:1,completedOld:4,examinedBuckets:{unknown:1,fuzzy:1,known:3,mastered:1}}),async loadDate(date){loads.push(date);ready=true}},SchoolSchedule:{renderDate(date,id){courses.push([date,id])}}},cache:{sessions:[{minutes:25,created_at:'2026-10-10T10:00:00Z'}],words:[],mistakes:[]}});
  await h.api.load();h.api.selectDate('2026-10-10');await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(loads,['2026-10-10']);assert.deepEqual(courses.at(-1),['2026-10-10','checkinHistorySchoolSchedule']);
  assert.match(h.elements.checkinHistoryAssessmentStats.innerHTML,/>2<.*已考新词/);
  assert.equal(h.api.metricsForDate('2026-10-10').minutes,25);assert.equal(h.control.writes.length,0);
});
test('assessment synchronization failure never becomes a false zero or prevents saving a summary',async()=>{
  const h=harness({extraIds:['checkinAssessmentStats'],modules:{WordAssessment:{getMetrics:()=>({ready:false,totalNew:0}),async loadDate(){throw new Error('offline')}}}});
  await h.api.load();assert.match(h.elements.checkinAssessmentStats.innerHTML,/尚未完整同步/);
  h.edit('网络恢复后继续考核');await h.elements.saveCheckin.click();assert.equal(h.control.writes.length,1);
  h.api.selectDate('2026-10-10');await new Promise(resolve=>setImmediate(resolve));assert.equal(h.control.writes.length,1);
});
