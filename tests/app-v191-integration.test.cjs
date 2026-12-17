// These tests exercise real app orchestration in the existing VM DOM harness.
// They make no claims about layout, Chromium, MathJax or database privileges.
const assert=require('node:assert/strict');
const test=require('node:test');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const vm=require('node:vm');

const harnessPath=path.join(__dirname,'app-regression.test.cjs');
const original=readFileSync(harnessPath,'utf8');
const prefix=original.slice(0,original.indexOf('\ntest('));
assert.ok(prefix.includes('function harness('),'The shared app harness must be available');
const injected=prefix.replace('vm.runInContext(appSource, context, {filename:', 'Object.assign(context,__v191Modules);vm.runInContext(appSource, context, {filename:');
assert.notEqual(injected,prefix,'The v1.9.1 module spies must be injected before app startup');
const harnessModule=new Module(harnessPath,module);
harnessModule.filename=harnessPath;harnessModule.paths=module.paths;
harnessModule._compile('let __v191Modules={};\n'+injected+'\nmodule.exports=(options,modules)=>{__v191Modules=modules;return harness(options)};',harnessPath);
const makeHarness=harnessModule.exports;

function spies(){
  const calls=[];
  const assessment={dirty:false,ready:true,
    init(){calls.push('assessment:init')},load:async()=>{calls.push('assessment:load')},clear(){calls.push('assessment:clear')},render(){calls.push('assessment:render')},
    hasUnsavedChanges(){return assessment.dirty},
    getMetrics(){return {ready:assessment.ready,totalNew:47,completedNew:17,remainingNew:30,completedOld:4,uniqueTested:21,buckets:{unknown:30,fuzzy:15,known:10,mastered:4},examinedBuckets:{unknown:10,fuzzy:5,known:4,mastered:2}}},
    loadDate:async()=>{calls.push('assessment:date');return true},
    statusCounts(){return {unknown:3,fuzzy:4,known:5,mastered:6}},statusForWord:()=> 'unknown',
    dueCount:()=>30,renderCategories(){calls.push('assessment:categories')}
  };
  const school={dirty:false,
    init(){calls.push('school:init')},load:async()=>{calls.push('school:load')},clear(){calls.push('school:clear')},render(){calls.push('school:render')},
    hasUnsavedChanges(){return school.dirty},
    scheduleForDate:()=>({ready:true,weekday:1,slots:[{weekday:1,start_time:'08:00',end_time:'10:30'}],courseOccupied:150,display:'周一上课：08:00–10:30（共 150 分钟）',reminder:'课前或课后学习'}),
    renderDate(){calls.push('school:date')}
  };
  return {calls,assessment,school,modules:{WordAssessment:assessment,SchoolSchedule:school}};
}

test('v1.9.1 modules initialize, load and render through the real app lifecycle',async()=>{
  const s=spies(),h=makeHarness({},s.modules);
  assert.ok(s.calls.includes('assessment:init'),'app startup initializes WordAssessment');
  assert.ok(s.calls.includes('school:init'),'app startup initializes SchoolSchedule');
  s.calls.length=0;
  await h.run('loadAll()');
  assert.ok(s.calls.includes('assessment:load'),'a cloud reload reads assessment evidence');
  assert.ok(s.calls.includes('school:load'),'a cloud reload reads the course schedule');
  assert.ok(s.calls.includes('assessment:render'),'word rendering delegates the assessment panel and categories');
  assert.ok(s.calls.includes('school:render'),'home rendering delegates the confirmed timetable');
});

test('switching accounts clears assessment and school state without writing old learning rows',async()=>{
  const s=spies(),h=makeHarness({},s.modules);
  s.calls.length=0;
  await h.run("setSession({user:{id:'user-2',email:'new@example.test'}})");
  assert.ok(s.calls.includes('assessment:clear'));
  assert.ok(s.calls.includes('school:clear'));
  assert.deepEqual(h.writes,[],'account cleanup never submits old account drafts');
  assert.equal(h.run('user.id'),'user-2');
});

for(const [label,key] of [['assessment','assessment'],['school','school']]){
  test(`${label} drafts defer a waiting PWA update and resume it after becoming clean`,()=>{
    const s=spies(),h=makeHarness({serviceWorker:true},s.modules);
    s[key].dirty=true;assert.equal(h.run('hasUnsavedChanges()'),true);
    h.emitControllerChange();assert.equal(h.reloads,0);
    s[key].dirty=false;h.run('refreshForUpdate()');assert.equal(h.reloads,1);
  });
}

test('course occupancy does not add to measured study minutes or create study sessions',async()=>{
  const s=spies(),h=makeHarness({},s.modules);
  const now=new Date().toISOString();
  h.seed({sessions:[{id:'session-1',user_id:'user-1',subject:'英语',minutes:25,created_at:now}]});
  h.run('renderHome()');
  assert.equal(h.get('todayMinutes').textContent,'25');
  assert.deepEqual(h.writes,[]);
  assert.equal(h.tables.study_sessions.length,1);
  assert.ok(s.calls.includes('school:render'),'the timetable is shown independently');
});

test('real grouped check-ins use confirmed unique assessment counts and retain measured study time',async()=>{
  const s=spies(),h=makeHarness({},s.modules),now=new Date().toISOString();
  h.tables.daily_checkins=[];h.tables.learning_activity=[];
  h.seed({sessions:[{id:'session-1',user_id:'user-1',subject:'英语',minutes:25,created_at:now}]});
  vm.runInContext(readFileSync(path.join(__dirname,'..','checkins.js'),'utf8'),h.context,{filename:'checkins.js'});
  await h.run('learningSourcesReady=true;StudyCheckins.init();StudyCheckins.load()');
  const summary=h.get('checkinAssessmentStats').innerHTML;
  for(const [label,value] of [['新增词',47],['已考新词',17],['剩余新词',30],['已考旧词',4],['不会',10],['模糊',5],['会了',4],['已掌握',2]]){
    assert.ok(summary.includes(`>${value}</strong><span class="checkin-metric-label">${label}</span>`),`${label} uses the authoritative assessment metric`);
  }
  assert.ok(h.get('checkinTimeStats').innerHTML.includes('25min'));
  assert.ok(!h.get('checkinTimeStats').innerHTML.includes('150'));
  assert.ok(s.calls.includes('school:date'),'selected-day school display is requested separately');
  assert.ok(!h.operations.some(operation=>operation.type==='html'&&['checkinMetrics','checkinDayMetrics'].includes(operation.id)),'rendering keeps the grouped section headings intact');
  s.assessment.ready=false;h.run('StudyCheckins.render()');
  assert.match(h.get('checkinAssessmentStats').innerHTML,/尚未完整同步/);
  assert.ok(!h.get('checkinAssessmentStats').innerHTML.includes('checkin-metric-value'),'unavailable evidence never displays fabricated zero counts');
});

test('new assessment, four mastery labels and timetable controls are wired in the app shell',()=>{
  const html=readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  for(const id of ['wordAssessmentStatus','wordTestPanel','wordStartNew','wordStartOld','wordCategoryTabs','wordBatchQueue','checkinAssessmentStats','checkinHistoryAssessmentStats','schoolScheduleDays','schoolScheduleSave','todaySchoolSchedule','checkinHistorySchoolSchedule']){
    assert.match(html,new RegExp(`id="${id}"`),id);
  }
  for(const label of ['不会','模糊','会了','已掌握'])assert.ok(html.includes(`<dt>${label}</dt>`),label);
  for(const asset of ['word-assessment.js','school-schedule.js'])assert.ok(html.includes(`src="${asset}"`));
  assert.ok(html.indexOf('src="word-assessment.js"')<html.indexOf('src="app.js"'));
  assert.ok(html.indexOf('src="school-schedule.js"')<html.indexOf('src="app.js"'));
});
