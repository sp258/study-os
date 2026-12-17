// Focused v1.9.1 acceptance checks. Only local app files and a mocked Supabase
// client are used. MathJax is the real library, served from MATHJAX_ASSET_DIR.
// MATHJAX_ASSET_DIR=/tmp/study-mathjax node tests/v191-browser-regression.cjs
// A missing browser capability is a skipped execution, never a viewport pass.
const assert = require('node:assert/strict');
const {existsSync, readFileSync, mkdirSync} = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '..');
const mathDir = path.resolve(process.env.MATHJAX_ASSET_DIR || '/tmp/study-mathjax');
const screenshotDir = process.env.SCREENSHOT_DIR || path.join(os.tmpdir(), 'study-v191-browser');
const fixedTime = '2026-10-13T00:30:00.000Z'; // Monday 12 October in Los Angeles.
const localToday = '2026-10-12';
const views = [{width:320,height:844},{width:375,height:844},{width:430,height:932},{width:768,height:1024},{width:1024,height:1366},{width:844,height:390},{width:1024,height:768}];
const longFormula = Array.from({length:34},(_,i)=>`x_{${i+1}}`).join(' + ');
const tallFormula = '\\frac{\\sqrt{\\frac{1+x_i^2}{1-y_j^{-2}}}}{\\sum_{k=1}^{n}z_k^3}';
const longMeaning = `矩阵与线性变换 α₂、∑、中文“标点”\n嵌套分式 $${tallFormula}$\n$$${longFormula}$$\n<script>window.__pwned=1</script>`;
const baseSource = readFileSync(path.join(__dirname,'v19-browser-regression.cjs'),'utf8');
const baseStart = baseSource.indexOf('function mockSupabase(');
const baseEnd = baseSource.indexOf('\nasync function main()',baseStart);
assert.ok(baseStart>=0 && baseEnd>baseStart,'The existing owner-filtered mock factory must remain available');
const baseMockSource = baseSource.slice(baseStart,baseEnd);
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.webmanifest':'application/manifest+json'};

// This mock models owner filtering, stable paged reads, immutable attempts,
// session snapshots and the timetable's compare-and-swap boundary. It does not
// validate SQL privileges/triggers; migration tests own that responsibility.
function extendV191Mock({longMeaning,localToday,fixedTime}) {
  const state = window.__mock, client = window.supabase.createClient();
  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const owner = state.user.id;
  state.tables.words = [
    ...Array.from({length:47},(_,index)=>({id:`new-${String(index).padStart(2,'0')}`,user_id:owner,word:index===0?'matrix':`fresh${String(index).padStart(2,'0')}`,meaning:index===0?longMeaning:`新词 ${index} 的中文释义`,created_at:fixedTime,next_review:localToday,stage:0,reviews:0,last_grade:null})),
    ...Array.from({length:12},(_,index)=>({id:`old-${String(index).padStart(2,'0')}`,user_id:owner,word:`previous${String(index).padStart(2,'0')}`,meaning:`旧词 ${index} 的中文释义`,created_at:'2026-10-01T08:00:00.000Z',next_review:'2026-10-01',stage:Math.min(index,5),reviews:index+3,last_grade:['no','fuzzy','know','know'][index%4]})),
    {id:'foreign-word',user_id:'other-user',word:'private',meaning:'其他账号的私有词',created_at:fixedTime,next_review:localToday,stage:0,reviews:0}
  ];
  state.tables.study_sessions = [
    {id:'real-study',user_id:owner,subject:'高数',minutes:75,started_at:fixedTime,created_at:fixedTime},
    {id:'real-study-2',user_id:owner,subject:'英语',minutes:25,started_at:fixedTime,created_at:fixedTime},
    {id:'past-study',user_id:owner,subject:'英语',minutes:400,created_at:'2026-10-11T00:00:00.000Z'}
  ];
  state.tables.word_test_attempts = [];
  state.tables.word_learning_states = [];
  state.tables.word_review_queue = [];
  state.tables.school_schedule = [
    {id:'school-monday-1',user_id:owner,weekday:1,start_time:'08:00:00',end_time:'09:00:00'},
    {id:'school-monday-2',user_id:owner,weekday:1,start_time:'09:00:00',end_time:'10:30:00'},
    {id:'foreign-school',user_id:'other-user',weekday:1,start_time:'12:00:00',end_time:'23:00:00'}
  ];
  state.tables.learning_activity = [
    ...['word_review','mistake_review','variant_completed'].map((kind,index)=>({id:`legacy-activity-${index}`,user_id:owner,kind,result:['correct','wrong','assisted'][index],occurred_at:fixedTime})),
    {id:'foreign-activity',user_id:'other-user',kind:'word_review',result:'correct',occurred_at:fixedTime}
  ];
  state.rpcRequests = [];
  state.missingV191 = false;
  state.scheduleConflict = false;
  state.manualConflict = false;
  state.rpcPause = null;
  state.commitThenError = null;
  const savedFixture=localStorage.getItem('v191-fixture-server');
  if(savedFixture)Object.assign(state.tables,JSON.parse(savedFixture));
  let sequence = Math.max(0,...Object.values(state.tables).flatMap(rows=>rows.flatMap(row=>[row.created_at,row.updated_at].filter(Boolean).map(value=>Math.max(0,new Date(value).valueOf()-new Date(fixedTime).valueOf())))));
  const serverTime=()=>new Date(new Date(fixedTime).valueOf()+(++sequence)).toISOString();
  const originalFrom = client.from.bind(client);
  client.from = table => {
    const builder = originalFrom(table);
    let proxy,operation='select',payload;
    proxy = new Proxy(builder,{get(target,key){
      if(key==='then') return (resolve,reject)=>{
        if(state.missingV191&&['word_test_attempts','word_learning_states','word_review_queue','school_schedule'].includes(table))return Promise.resolve({data:null,error:{code:'42P01',message:`relation ${table} does not exist`}}).then(resolve,reject);
        if(table==='word_test_attempts'&&['insert','upsert'].includes(operation)){
          const rows=Array.isArray(payload)?payload:[payload];
          if(rows.some(row=>row.user_id!==owner||!state.tables.words.some(word=>word.id===row.word_id&&word.user_id===owner)))return Promise.resolve({data:null,error:{code:'42501',message:'word_not_owned'}}).then(resolve,reject);
          if(rows.some(row=>state.tables.word_test_attempts.some(old=>old.id===row.id)))return Promise.resolve(operation==='upsert'?{data:[],error:null}:{data:null,error:{code:'23505',message:'duplicate attempt UUID'}}).then(resolve,reject);
        }
        if(state.commitThenError?.table===table&&state.commitThenError.operation===operation){state.commitThenError=null;return target.then(result=>result.error?result:{data:null,error:{message:'Response lost after server commit'}}).then(resolve,reject);}
        return target.then(resolve,reject);
      };
      const value=Reflect.get(target,key);
      return typeof value==='function' ? (...args)=>{
        if(['insert','update','upsert','delete'].includes(key)){operation=key;payload=clone(args[0]);}
        if(['word_test_attempts','word_review_queue'].includes(table)&&['insert','upsert'].includes(key)){
          if(table==='word_review_queue'&&key==='upsert')args[0]=(Array.isArray(args[0])?args[0]:[args[0]]).filter(row=>!state.tables.word_review_queue.some(old=>old.user_id===row.user_id&&old.word_id===row.word_id&&old.review_date===row.review_date));
          const pin=row=>({...row,created_at:serverTime()});args[0]=Array.isArray(args[0])?args[0].map(pin):pin(args[0]);payload=clone(args[0]);
        }
        const result=value.apply(target,args);return result===target?proxy:result;
      } : value;
    }});
    return proxy;
  };
  const canonical = rows => rows.filter(row=>row.user_id==null||row.user_id===owner).map(({weekday,start_time,end_time})=>({weekday:Number(weekday),start_time:String(start_time).slice(0,5),end_time:String(end_time).slice(0,5)})).sort((a,b)=>a.weekday-b.weekday||a.start_time.localeCompare(b.start_time)||a.end_time.localeCompare(b.end_time));
  const missing = name => ({data:null,error:{code:'PGRST202',message:`Could not find function ${name} in the schema cache`}});
  client.rpc = async (name,args={}) => {
    state.rpcRequests.push({name,args:clone(args)});
    if(state.missingV191) return missing(name);
    if(state.rpcPause?.name===name){const pause=state.rpcPause;pause.started=true;await new Promise(resolve=>{pause.release=resolve});if(state.rpcPause===pause)state.rpcPause=null;}
    if(name==='recent_word_attempts_v191'){
      const offset=args.p_word_offset||0,limit=args.p_word_limit||500,perWord=args.p_limit||20;
      const owned=state.tables.words.filter(row=>row.user_id===owner).sort((a,b)=>a.id.localeCompare(b.id));
      const page=owned.slice(offset,offset+limit),wordIds=new Set(page.map(row=>row.id));
      const rows=state.tables.word_test_attempts.filter(row=>row.user_id===owner&&wordIds.has(row.word_id)&&(!args.p_before||row.created_at<args.p_before)).sort((a,b)=>a.word_id.localeCompare(b.word_id)||b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id));
      const counts={};
      return {data:{rows:clone(rows.filter(row=>(counts[row.word_id]=(counts[row.word_id]||0)+1)<=perWord)),has_more:offset+limit<owned.length,next_word_offset:offset+limit<owned.length?offset+limit:null},error:null};
    }
    if(name==='set_word_state_v191'){
      if(!state.tables.words.some(row=>row.id===args.p_word_id&&row.user_id===owner))return {data:null,error:{code:'42501',message:'word_not_owned'}};
      const current=state.tables.word_learning_states.find(row=>row.user_id===owner&&row.word_id===args.p_word_id);
      if(state.manualConflict||(current?.updated_at||null)!==(args.p_expected_updated_at||null)){state.manualConflict=false;return {data:{ok:false,conflict:true,state:clone(current||null)},error:null};}
      const next={user_id:owner,word_id:args.p_word_id,manual_state:args.p_state,updated_at:serverTime()};
      if(current)Object.assign(current,next);else state.tables.word_learning_states.push(next);
      return {data:{ok:true,state:clone(next)},error:null};
    }
    if(name==='replace_school_schedule_v191'){
      const current=canonical(state.tables.school_schedule);
      if(state.scheduleConflict || JSON.stringify(current)!==JSON.stringify(canonical(args.p_expected||[]))){state.scheduleConflict=false;return {data:{ok:false,conflict:true,slots:clone(current)},error:null};}
      const slots=canonical(args.p_slots||[]);
      for(let i=0;i<slots.length;i++){
        const row=slots[i];
        if(row.weekday<1||row.weekday>7||row.start_time>=row.end_time || slots.some((other,j)=>j!==i&&row.weekday===other.weekday&&row.start_time<other.end_time&&other.start_time<row.end_time)) return {data:null,error:{code:'23514',message:'invalid or overlapping schedule'}};
      }
      state.tables.school_schedule=[...state.tables.school_schedule.filter(row=>row.user_id!==owner),...slots.map(row=>({id:`saved-school-${sequence++}`,user_id:owner,created_at:fixedTime,updated_at:fixedTime,...row}))];
      return {data:{ok:true,slots:clone(slots)},error:null};
    }
    // Unknown RPCs fail visibly instead of silently accepting a new contract.
    return missing(name);
  };
  state.canonicalSchedule = () => canonical(state.tables.school_schedule);
  state.client = client;
  window.supabase.createClient = () => client;
}

const report = {executed:false,passed:[],failed:[],screenshots:[],errors:[],missingMathAssets:[]};
function publish() { console.log(JSON.stringify({event:'progress',...report})); }

async function main() {
  assert.ok(existsSync(path.join(mathDir,'tex-svg.js')),`Real MathJax assets are required at ${mathDir}; browser groups were not executed`);
  mkdirSync(screenshotDir,{recursive:true});
  const requests = [];
  const server = http.createServer((request,response)=>{
    const url = new URL(request.url,'http://localhost');requests.push(url.pathname);
    if(url.pathname==='/mock-image.svg'){response.writeHead(200,{'Content-Type':'image/svg+xml'});response.end('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="240"><rect width="640" height="240" fill="#eef7fa"/><text x="30" y="80" font-size="30">Aᵀ = −A</text></svg>');return;}
    if(url.pathname==='/pwa-setup.html'){response.writeHead(200,{'Content-Type':'text/html'});response.end('<!doctype html><title>Isolated PWA check</title>');return;}
    if(url.pathname.startsWith('/api/')){response.writeHead(200,{'Content-Type':'application/json'});response.end('{"network":true}');return;}
    const file=path.resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!file.startsWith(root+path.sep)||!existsSync(file)){response.writeHead(404);response.end();return;}
    response.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});response.end(readFileSync(file));
  });
  let browser, context, pwaContext;
  const watchdog=setTimeout(()=>{report.failed.push({group:'overall watchdog',message:'The bounded 120-second browser run expired'});publish();process.exit(1)},120000);
  try {
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    const url=`http://127.0.0.1:${server.address().port}`;
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',timeout:10000,args:['--no-sandbox','--disable-dev-shm-usage']});
    const setup = async (serviceWorkers='block') => {
      const target=await browser.newContext({viewport:{width:375,height:844},timezoneId:'America/Los_Angeles',hasTouch:true,serviceWorkers});
      target.setDefaultTimeout(5000);target.setDefaultNavigationTimeout(8000);
      await target.addInitScript({content:`(${baseMockSource})(${JSON.stringify({fixedTime,localToday,imageUrl:url+'/mock-image.svg',concepts:['反对称矩阵性质 $A^T=-A$','伴随矩阵性质 $AA^*=|A|E$','乘积矩阵求逆'],legacyTag:''})});(${extendV191Mock.toString()})(${JSON.stringify({longMeaning,localToday,fixedTime})});`});
      await target.route('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1',route=>route.fulfill({status:200,contentType:'text/javascript',headers:{'Access-Control-Allow-Origin':'*'},body:'/* mocked Supabase; no production request */'}));
      await target.route('https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/**',async route=>{
        const relative=new URL(route.request().url()).pathname.split('/es5/')[1],file=path.resolve(mathDir,relative);
        if(!file.startsWith(mathDir+path.sep)||!existsSync(file)){report.missingMathAssets.push(relative);await route.fulfill({status:404,body:''});return;}
        await route.fulfill({status:200,contentType:mime[path.extname(file)]||'application/octet-stream',body:readFileSync(file)});
      });
      await target.route('**/*.supabase.co/**',route=>{report.errors.push('Unexpected real Supabase request: '+route.request().url());return route.abort()});
      return target;
    };
    context=await setup();
    const newPage=async()=>{
      const page=await context.newPage();page.on('pageerror',error=>report.errors.push(error.message));
      await page.goto(url);await page.locator('#mainApp').waitFor({state:'visible'});
      await page.waitForFunction(()=>window.WordAssessment&&window.SchoolSchedule&&document.getElementById('checkinMetrics').textContent);
      await page.waitForFunction(()=>WordAssessment.getMetrics().ready);
      return page;
    };
    const group=async(name,work)=>{
      try{await work();report.passed.push(name);publish();}
      catch(error){report.failed.push({group:name,message:error.stack||String(error)});publish();}
    };
    report.executed=true;
    const withPage=async work=>{const page=await newPage();try{await work(page)}finally{await page.evaluate(()=>localStorage.removeItem('v191-fixture-server')).catch(()=>{});await page.close()}};
    const action=(page,name)=>page.locator(`[data-assessment-action="${name}"]`);
    const saved=page=>page.waitForFunction(()=>document.querySelector('#wordTestPanel .word-test-feedback')?.textContent.includes('已保存'));
    const freeAnswer=async(page,{correct=true,hint=false,hesitated=false}={})=>{
      await page.locator('#wordTestAnswer').fill('我的近义中文答案');
      if(hint)await action(page,'hint').click();
      if(hesitated)await page.locator('#wordTestHesitated').check();
      await action(page,'reveal').click();await action(page,correct?'correct':'wrong').click();await saved(page);
    };

    await group('assessment: free en→cn/self-grade, cn→en, four choices, hints, hesitation and measured reactions',()=>withPage(async page=>{
      await page.evaluate(()=>go('words'));await page.locator('#wordTestGroupSize').selectOption('5');
      await page.locator('#wordTestType').selectOption('en_to_zh');await page.locator('#wordStartNew').click();
      assert.match(await page.locator('.word-test-progress').textContent(),/1 \/ 5/);
      await page.locator('#wordTestAnswer').fill('可接受的中文近义答案');await page.waitForTimeout(30);
      await action(page,'reveal').click();
      assert.equal(await page.evaluate(()=>window.__mock.tables.word_test_attempts.length),0,'revealing an en→cn answer waits for the student judgment');
      assert.equal(await action(page,'correct').isVisible(),true);assert.equal(await action(page,'wrong').isVisible(),true);
      await action(page,'correct').click();await saved(page);
      let attempts=await page.evaluate(()=>window.__mock.tables.word_test_attempts);
      assert.equal(attempts[0].test_type,'en_to_zh');assert.equal(attempts[0].correct,true);
      assert.ok(Number.isInteger(attempts[0].response_ms)&&attempts[0].response_ms>=20&&attempts[0].response_ms<=3600000);
      await page.locator('#wordTestType').selectOption('zh_to_en');await action(page,'next').click();
      const cnPrompt=await page.locator('.word-test-prompt').textContent();
      const answer=await page.evaluate(prompt=>window.__mock.tables.words.find(word=>word.meaning===prompt)?.word,cnPrompt);
      assert.ok(answer,'the displayed Chinese prompt belongs to the owner fixture');
      await page.locator('#wordTestAnswer').fill('  '+answer.toUpperCase()+'  ');await action(page,'answer').click();await saved(page);
      await page.locator('#wordTestType').selectOption('choice');await action(page,'next').click();
      assert.equal(await page.locator('[data-assessment-choice]').count(),4);
      const currentWord=await page.locator('.word-test-prompt').textContent();
      const currentId=await page.evaluate(term=>window.__mock.tables.words.find(word=>word.word===term).id,currentWord);
      const wrongOption=page.locator(`[data-assessment-choice]:not([data-assessment-choice="${currentId}"])`).first();
      const confusedId=await wrongOption.getAttribute('data-assessment-choice');await wrongOption.click();await saved(page);
      await page.locator('#wordTestType').selectOption('en_to_zh');await action(page,'next').click();
      await freeAnswer(page,{hint:true});await action(page,'next').click();await freeAnswer(page,{hesitated:true});
      attempts=await page.evaluate(()=>window.__mock.tables.word_test_attempts);
      assert.equal(attempts.length,5);assert.deepEqual(attempts.map(row=>row.test_type),['en_to_zh','zh_to_en','choice','en_to_zh','en_to_zh']);
      assert.equal(attempts[1].correct,true);assert.equal(attempts[2].correct,false);assert.equal(attempts[2].confused_word_id,confusedId);
      assert.equal(attempts[3].used_hint,true);assert.equal(attempts[4].hesitated,true);
      await action(page,'next').click();assert.equal(await page.locator('#wordTestPanel').textContent(),'');
      assert.equal(await page.evaluate(()=>WordAssessment.getMetrics().completedNew),5);
    }));

    await group('assessment: committed-response retry deduplicates, pause/reload resumes persisted server progress',()=>withPage(async page=>{
      await page.evaluate(()=>go('words'));await page.locator('#wordStartNew').click();
      await page.locator('#wordTestAnswer').fill('中文答案');await action(page,'reveal').click();
      await page.evaluate(()=>{window.__mock.commitThenError={table:'word_test_attempts',operation:'upsert'}});
      await action(page,'correct').click();await action(page,'retry').waitFor();
      assert.equal(await page.evaluate(()=>window.__mock.tables.word_test_attempts.length),1,'the mock server committed before the response was lost');
      assert.equal(await page.evaluate(()=>hasUnsavedChanges()),true,'an unconfirmed answer protects PWA reload');
      const uuid=await page.evaluate(()=>window.__mock.tables.word_test_attempts[0].id);
      await action(page,'retry').click();await saved(page);
      assert.equal(await page.evaluate(()=>window.__mock.tables.word_test_attempts.length),1);
      assert.equal(await page.evaluate(()=>window.__mock.tables.word_test_attempts[0].id),uuid,'retry reconciles the same immutable attempt UUID');
      await action(page,'end').click();assert.equal(await page.locator('#wordTestPanel').textContent(),'');
      await page.evaluate(()=>localStorage.setItem('v191-fixture-server',JSON.stringify(window.__mock.tables)));
      await page.reload();await page.waitForFunction(()=>WordAssessment.getMetrics().ready);
      const metrics=await page.evaluate(()=>WordAssessment.getMetrics());assert.equal(metrics.completedNew,1);assert.equal(metrics.remainingNew,46);
      await page.evaluate(()=>go('words'));await page.locator('#wordStartNew').click();
      const term=await page.locator('.word-test-prompt').textContent();
      assert.notEqual(await page.evaluate(id=>window.__mock.tables.words.find(word=>word.id===window.__mock.tables.word_test_attempts.find(row=>row.id===id).word_id).word,uuid),term,'resume excludes the word already confirmed by the server');
    }));

    await group('assessment: all 47 new words are covered across complete groups and duplicate attempts count once',()=>withPage(async page=>{
      await page.evaluate(()=>go('words'));await page.locator('#wordTestGroupSize').selectOption('10');await page.locator('#wordTestType').selectOption('en_to_zh');
      await page.locator('#wordStartNew').click();await freeAnswer(page);await action(page,'next').click();await freeAnswer(page,{correct:false});
      await action(page,'back').click();await freeAnswer(page);
      assert.equal(await page.evaluate(()=>window.__mock.tables.word_test_attempts.length),3);
      assert.equal(await page.evaluate(()=>WordAssessment.getMetrics().completedNew),2,'retesting one word contributes one daily completion');
      await action(page,'end').click();
      let rounds=0;
      while((await page.evaluate(()=>WordAssessment.getMetrics().remainingNew))>0){
        assert.ok(rounds++<6,'all words finish in a bounded number of groups');
        await page.locator('#wordStartNew').click();
        const progress=await page.locator('.word-test-progress').textContent(),size=Number(progress.match(/1 \/ (\d+)/)?.[1]);
        assert.ok(size>0&&size<=10);
        for(let index=0;index<size;index++){await freeAnswer(page,{correct:index%2===0});await action(page,'next').click();}
      }
      const metrics=await page.evaluate(()=>WordAssessment.getMetrics());
      assert.equal(metrics.totalNew,47);assert.equal(metrics.completedNew,47);assert.equal(metrics.remainingNew,0);
      const unique=await page.evaluate(()=>new Set(window.__mock.tables.word_test_attempts.map(row=>row.word_id)).size);assert.equal(unique,47);
      await page.locator('#wordStartNew').click();assert.equal(await page.locator('#wordTestPanel').textContent(),'');
      assert.match(await page.locator('#wordAssessmentMessage').textContent(),/所有新词.*完成/);
      await page.evaluate(()=>go('home'));
      assert.match(await page.locator('#checkinAssessmentStats').textContent(),/47/,'check-in uses the persisted unique assessment count');
      assert.equal(await page.locator('#todayMinutes').textContent(),'100','quiz completion never invents study minutes');
    }));

    await group('library: four category counts, manual states, diagnostic history, selected/category old queues and deduplication',()=>withPage(async page=>{
      await page.evaluate(()=>go('words'));await page.locator('#wordFilter').selectOption('all');
      const baseline=await page.evaluate(()=>window.__mock.tables.words.filter(row=>row.id.startsWith('old-')).map(row=>({id:row.id,stage:row.stage,reviews:row.reviews,next_review:row.next_review})));
      for(const [index,category] of ['unknown','fuzzy','known','mastered'].entries()){
        const id=`old-0${index}`;await page.locator('#wordSearch').fill(`previous0${index}`);
        await page.locator(`[data-word-state="${id}"]`).selectOption(category);
        await page.waitForFunction(({id,category})=>window.__mock.tables.word_learning_states.some(row=>row.word_id===id&&row.manual_state===category),{id,category});
      }
      const after=await page.evaluate(()=>window.__mock.tables.words.filter(row=>row.id.startsWith('old-')).map(row=>({id:row.id,stage:row.stage,reviews:row.reviews,next_review:row.next_review})));
      assert.deepEqual(after,baseline,'manual mastery categories preserve legacy interval-review fields');
      await page.locator('#wordSearch').fill('');
      for(const category of ['unknown','fuzzy','known','mastered']){
        await page.locator(`[data-word-category="${category}"]`).click();
        assert.equal(await page.locator('#wordFilter').inputValue(),category);
        const ids=await page.locator('[data-word-select]').evaluateAll(nodes=>nodes.map(node=>node.dataset.wordSelect));
        assert.ok(ids.length>0,`the fixture visibly covers ${category}`);
        assert.equal(await page.evaluate(({ids,category})=>ids.every(id=>WordAssessment.statusForWord(id)===category),{ids,category}),true);
        assert.equal(Number(await page.locator(`[data-word-category="${category}"] .word-category-count`).textContent()),await page.evaluate(category=>WordAssessment.getMetrics().buckets[category],category));
      }
      await page.locator('#wordFilter').selectOption('all');await page.locator('#wordSearch').fill('previous');
      await page.locator('[data-word-select="old-00"]').check();await page.locator('[data-word-select="old-01"]').check();
      await page.locator('#wordQueueCategory').selectOption('selected');await page.locator('#wordBatchQueue').click();
      await page.waitForFunction(()=>window.__mock.tables.word_review_queue.length===2);
      await page.locator('[data-word-queue="old-02"]').click();await page.waitForFunction(()=>window.__mock.tables.word_review_queue.length===3);
      await page.locator('[data-word-queue="old-02"]').click();
      await page.waitForFunction(()=>!WordAssessment.hasUnsavedChanges());assert.equal(await page.evaluate(()=>window.__mock.tables.word_review_queue.length),3);
      await page.locator('#wordQueueCategory').selectOption('known');await page.locator('#wordBatchQueue').click();await page.waitForFunction(()=>!WordAssessment.hasUnsavedChanges());
      const queued=await page.evaluate(()=>window.__mock.tables.word_review_queue.map(row=>row.word_id));
      const expected=await page.evaluate(()=>[...new Set(['old-00','old-01','old-02',...cache.words.filter(row=>row.id.startsWith('old-')&&WordAssessment.statusForWord(row.id)==='known').map(row=>row.id)])]);
      assert.deepEqual(queued.toSorted(),expected.toSorted());assert.equal(new Set(queued).size,queued.length);
      assert.ok(queued.length<12,'due legacy words outside the selected/category queue are not silently added');
      await page.locator('#wordTestType').selectOption('en_to_zh');await page.locator('#wordStartOld').click();await freeAnswer(page,{correct:false});await action(page,'end').click();
      assert.equal(await page.evaluate(()=>WordAssessment.getMetrics().completedOld),1);
      await page.evaluate(({fixedTime})=>{
        for(let index=0;index<2;index++)window.__mock.tables.word_test_attempts.push({id:`diagnosis-${index}`,user_id:'user-1',word_id:'old-03',test_type:'choice',correct:false,used_hint:false,response_ms:2300,hesitated:false,confused_word_id:'old-02',created_at:new Date(new Date(fixedTime).valueOf()-10000+index).toISOString()});
      },{fixedTime});await page.evaluate(()=>WordAssessment.load());
      await page.locator('[data-word-history="old-03"]').click();
      assert.equal(await page.locator('#wordHistoryModal').isVisible(),true);
      assert.match(await page.locator('#wordHistoryBody').textContent(),/易混淆/);assert.match(await page.locator('#wordHistoryBody').textContent(),/英文→中文|中文→英文/);assert.match(await page.locator('#wordHistoryBody').textContent(),/反应/);
      await page.keyboard.press('Escape');assert.equal(await page.locator('#wordHistoryModal').isVisible(),false);
      await page.evaluate(()=>go('home'));assert.equal(await page.locator('#todayMinutes').textContent(),'100');
      assert.ok((await page.locator('#checkinAssessmentStats').textContent()).includes('旧词'));
    }));

    await group('missing v1.9.1 migration: visible diagnostics, guarded tests and unchanged original learning features',()=>withPage(async page=>{
      await page.evaluate(async()=>{window.__mock.missingV191=true;await loadAll();go('words')});
      assert.equal(await page.evaluate(()=>WordAssessment.getMetrics().ready),false);
      assert.equal(await page.locator('#wordStartNew').isDisabled(),true);assert.equal(await page.locator('#wordStartOld').isDisabled(),true);
      assert.match(await page.locator('#wordAssessmentMessage').textContent(),/迁移|migration|同步/);
      await page.locator('#wordFilter').selectOption('all');await page.locator('#wordSearch').fill('matrix');
      await page.locator('[data-word-edit="new-00"]').click();await page.locator('#wordEditMeaning').fill('迁移前仍可编辑原词库 $x^2$');await page.locator('#wordEditSave').click();
      await page.locator('#wordEditModal').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__mock.tables.words.find(row=>row.id==='new-00').meaning),'迁移前仍可编辑原词库 $x^2$');
      await page.evaluate(()=>go('scheduleSettings'));assert.equal(await page.locator('#schoolScheduleSave').isDisabled(),true);
      assert.match(await page.locator('#schoolScheduleMessage').textContent(),/1\.9\.1.*migration/);
      assert.equal(await page.evaluate(()=>SchoolSchedule.scheduleForDate().courseOccupied),null,'unavailable course data cannot be represented as zero');
      await page.evaluate(()=>go('home'));assert.equal(await page.locator('#todayMinutes').textContent(),'100');
    }));

    await group('school: add/edit/delete, adjacency, overlap, no-class, copy and measured-time separation',()=>withPage(async page=>{
      const initial=await page.evaluate(()=>SchoolSchedule.scheduleForDate('2026-10-12'));
      assert.equal(initial.ready,true);assert.equal(initial.courseOccupied,150);
      assert.equal(await page.locator('#todayMinutes').textContent(),'100');
      assert.ok((await page.locator('#todaySchoolSchedule').textContent()).includes('08:00'));
      await page.locator('[data-go="scheduleSettings"]').first().click();
      assert.equal(await page.locator('[data-school-day]').count(),7);
      assert.ok((await page.locator('[data-school-day="7"]').textContent()).includes('无课'));
      await page.locator('[data-school-add="2"]').click();
      const tuesday=page.locator('[data-school-day="2"] [data-school-row]');
      assert.equal(await page.locator('#schoolScheduleSave').isDisabled(),true,'blank time windows cannot be saved');
      await tuesday.locator('[data-school-field="start_time"]').fill('13:00');
      await tuesday.locator('[data-school-field="end_time"]').fill('14:00');
      assert.equal(await page.evaluate(()=>hasUnsavedChanges()),true);
      assert.equal(await page.evaluate(()=>SchoolSchedule.scheduleForDate('2026-10-13').courseOccupied),0,'unsaved drafts cannot become confirmed course occupancy');
      for(const day of ['2','4','5'])await page.locator(`[data-school-copy-day="${day}"]`).uncheck();
      await page.locator('[data-school-copy-day="3"]').check();
      await page.locator('#schoolScheduleCopyMonday').click();
      assert.equal(await page.locator('[data-school-day="3"] [data-school-row]').count(),2);
      assert.equal(await page.evaluate(()=>window.__mock.rpcRequests.filter(row=>row.name==='replace_school_schedule_v191').length),0,'copy waits for explicit save');
      await page.locator('[data-school-day="1"] [data-school-delete]').first().click();
      const monday=page.locator('[data-school-day="1"] [data-school-row]').first();
      await monday.locator('[data-school-field="start_time"]').fill('08:30');
      await page.locator('[data-school-add="1"]').click();
      const overlap=page.locator('[data-school-day="1"] [data-school-row]').last();
      await overlap.locator('[data-school-field="start_time"]').fill('09:00');
      await overlap.locator('[data-school-field="end_time"]').fill('11:00');
      assert.equal(await page.locator('#schoolScheduleSave').isDisabled(),true);
      assert.match(await page.locator('[data-school-day-error="1"]').textContent(),/重叠/);
      await overlap.locator('[data-school-delete]').click();
      await page.locator('#schoolScheduleSave').click();
      await page.waitForFunction(()=>!SchoolSchedule.hasUnsavedChanges());
      const after=await page.evaluate(()=>({monday:SchoolSchedule.scheduleForDate('2026-10-12'),tuesday:SchoolSchedule.scheduleForDate('2026-10-13'),writes:window.__mock.writes.filter(row=>row.table==='study_sessions')}));
      assert.equal(after.monday.courseOccupied,120);assert.equal(after.tuesday.courseOccupied,60);assert.deepEqual(after.writes,[]);
      await page.evaluate(()=>loadAll());
      assert.equal(await page.evaluate(()=>SchoolSchedule.scheduleForDate('2026-10-12').courseOccupied),120,'cloud reload restores the saved complete week');
      await page.evaluate(()=>go('home'));assert.equal(await page.locator('#todayMinutes').textContent(),'100');
    }));

    await group('school: compare-and-swap conflict preserves a local draft and offers visible cloud recovery',()=>withPage(async page=>{
      await page.evaluate(()=>go('scheduleSettings'));
      const first=page.locator('[data-school-day="1"] [data-school-row]').first();
      await first.locator('[data-school-field="start_time"]').fill('07:30');
      await page.evaluate(()=>{
        window.__mock.tables.school_schedule=window.__mock.tables.school_schedule.filter(row=>row.user_id!=='user-1');
        window.__mock.tables.school_schedule.push({id:'external-school',user_id:'user-1',weekday:1,start_time:'06:00:00',end_time:'07:00:00'});
      });
      await page.locator('#schoolScheduleSave').click();
      await page.waitForFunction(()=>document.getElementById('schoolScheduleMessage').textContent.includes('其他设备'));
      assert.equal(await first.locator('[data-school-field="start_time"]').inputValue(),'07:30');
      assert.equal(await page.locator('#schoolScheduleSave').isDisabled(),true);
      assert.equal(await page.locator('#schoolScheduleCloudPreview').isVisible(),true);
      assert.equal(await page.locator('#schoolScheduleUseCloud').isVisible(),true);
      await page.locator('#schoolScheduleUseCloud').click();
      assert.equal(await page.evaluate(()=>SchoolSchedule.hasUnsavedChanges()),false);
      assert.equal(await page.locator('[data-school-day="1"] [data-school-field="start_time"]').inputValue(),'06:00');
      assert.equal(await page.evaluate(()=>SchoolSchedule.scheduleForDate('2026-10-12').courseOccupied),60);
    }));

    await group('legacy smoke: safe live math/input, word import/edit/delete and original hints remain usable',()=>withPage(async page=>{
      await page.evaluate(()=>go('words'));await page.locator('#wordFilter').selectOption('all');
      await page.locator('#wordSearch').fill('matrix');await page.evaluate(()=>mathQueue);
      assert.ok(await page.locator('#wordList mjx-container').count()>=2,'real MathJax dynamically typesets the retained word meaning');
      assert.equal(await page.locator('#wordList script').count(),0);assert.equal(await page.evaluate(()=>window.__pwned),undefined);
      await page.locator('[data-word-edit="new-00"]').click();
      await page.locator('#wordEditMeaning').fill('矩阵 $A^T=-A$ α₂');await page.locator('#wordEditSave').click();
      await page.locator('#wordEditModal').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__mock.tables.words.find(row=>row.id==='new-00').reviews),0,'editing does not manufacture review evidence');
      await page.locator('#bulkWords').fill('browser-smoke ||| 浏览器测试 $x^2$\nbrowser-smoke ||| 重复释义');
      await page.locator('#parseWords').click();await page.locator('#saveParsedWords').click();
      await page.waitForFunction(()=>window.__mock.tables.words.filter(row=>row.word==='browser-smoke').length===1);
      await page.locator('#wordSearch').fill('browser-smoke');await page.locator('[data-word-delete]').click();
      await page.locator('#wordActionConfirm').click();await page.locator('#wordActionModal').waitFor({state:'hidden'});
      assert.equal(await page.evaluate(()=>window.__mock.tables.words.filter(row=>row.word==='browser-smoke').length),0);
      await page.evaluate(async()=>{await openDetail('mistake-1');await mathQueue});
      await page.locator('#wrongMethod').fill('逐步检查 $x^2$ 与 α₂');await page.evaluate(()=>renderAllMathPreviews());await page.evaluate(()=>mathQueue);
      assert.equal(await page.locator('#wrongMethodPreview mjx-container').count(),1);
      assert.equal(await page.locator('#wrongMethod').inputValue(),'逐步检查 $x^2$ 与 α₂');
      const tools=page.locator('[data-math-for="wrongMethod"] button');
      assert.ok(await tools.count()>0,'original math input controls remain present');
      await page.locator('#wrongMethod').focus();await tools.first().click();
      assert.ok((await page.locator('#wrongMethod').inputValue()).includes('逐步检查'),'math shortcuts retain existing source text');
      assert.ok((await page.locator('#wrongMethod').locator('xpath=following-sibling::p[contains(@class,"math-input-hint")]').textContent()).includes('插入'),'original math insertion hint is functional');
    }));

    await group('layout: seven real viewports, enlarged text, reduced motion, keyboard navigation and bottom clearance',()=>withPage(async page=>{
      await page.addStyleTag({content:'html{scroll-behavior:auto!important}'});
      await page.evaluate(()=>{cache.words.sort((a,b)=>a.id.localeCompare(b.id));go('words')});
      await page.locator('#wordTestType').selectOption('zh_to_en');await page.locator('#wordStartNew').click();
      await page.locator('#wordFilter').selectOption('all');await page.locator('#wordSearch').fill('matrix');await page.evaluate(()=>mathQueue);
      const noOverflow=async label=>{
        const size=await page.evaluate(()=>({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth}));
        assert.ok(size.scroll<=size.client+1,`${label} page overflow: ${JSON.stringify(size)}`);
      };
      const bottomClearance=async selector=>{
        await page.evaluate(()=>scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'}));
        const boxes=await page.evaluate(selector=>({content:[...document.querySelectorAll(selector)].filter(node=>node.getClientRects().length).at(-1)?.getBoundingClientRect().bottom,nav:document.getElementById('bottomNav').getBoundingClientRect().top}),selector);
        assert.ok(Number.isFinite(boxes.content)&&boxes.content<=boxes.nav+1,`${selector} content under bottom navigation: ${JSON.stringify(boxes)}`);
      };
      const capture=async(name,size)=>{const file=path.join(screenshotDir,`${name}-${size.width}x${size.height}.png`);await page.screenshot({path:file,fullPage:true});report.screenshots.push(file)};
      for(const size of views){
        await page.setViewportSize(size);
        for(const [id,selector] of [['home','#home > .card'],['words','#words > .card'],['scheduleSettings','#scheduleSettings > .card']]){
          await page.evaluate(id=>{go(id);scrollTo({top:0,behavior:'instant'})},id);await page.evaluate(()=>mathQueue);
          await noOverflow(`${id} ${size.width}x${size.height}`);
          const controls=await page.locator(`#${id} button:not([disabled]),#bottomNav button`).evaluateAll(nodes=>nodes.filter(node=>node.getClientRects().length).map(node=>({name:node.id||node.textContent,height:node.getBoundingClientRect().height})));
          assert.ok(controls.every(item=>item.height>=43.5),`${id} needs 44px control heights: ${JSON.stringify(controls.filter(item=>item.height<43.5))}`);
          await bottomClearance(selector);await capture(`v191-${id}`,size);
        }
        await page.evaluate(()=>go('words'));await page.evaluate(()=>mathQueue);
        const math=await page.evaluate(()=>{
          const root=document.getElementById('wordTestPanel'),items=window.MathJax?.startup?.document.getMathItemsWithin(root)||[];
          const tall=items.find(item=>item.math.includes('y_j^{-2}'));
          const rect=node=>{const r=node.getBoundingClientRect();return {top:r.top,bottom:r.bottom}};
          return {count:root.querySelectorAll('mjx-container').length,local:[...root.querySelectorAll('mjx-container')].every(node=>['auto','scroll'].includes(getComputedStyle(node).overflowX)),tall:tall?{svg:rect(tall.typesetRoot.querySelector('svg')),container:rect(tall.typesetRoot)}:null};
        });
        assert.ok(math.count>=2&&math.local,'quiz prompt typesets real long and tall formulas using local scrolling');
        assert.ok(math.tall&&math.tall.svg.bottom-math.tall.svg.top>32);
        assert.ok(math.tall.svg.top>=math.tall.container.top-2&&math.tall.svg.bottom<=math.tall.container.bottom+2,'tall quiz fractions are not vertically clipped');
        report.passed.push(`viewport ${size.width}x${size.height}`);publish();
      }
      await page.setViewportSize({width:320,height:844});
      const large=await page.addStyleTag({content:'body{font-size:20px!important}.word-library-term{font-size:27px!important}.word-library-meaning{font-size:20px!important}input,select,textarea{font-size:20px!important}.word-test-prompt{font-size:28px!important}'});
      for(const id of ['home','words','scheduleSettings']){await page.evaluate(id=>go(id),id);await noOverflow(`${id} enlarged text`)}
      await capture('v191-enlarged-text',{width:320,height:844});await large.evaluate(node=>node.remove());
      await page.emulateMedia({reducedMotion:'reduce'});
      const motion=await page.locator('button').evaluateAll(nodes=>nodes.map(node=>({transition:getComputedStyle(node).transitionDuration,animation:getComputedStyle(node).animationName})));
      assert.ok(motion.every(item=>item.transition==='0s'&&item.animation==='none'));
      await page.locator('#bottomNav [data-go="words"]').focus();await page.keyboard.press('Enter');assert.equal(await page.locator('#words').evaluate(node=>node.classList.contains('active')),true);
      await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.dataset.go),'mistakes');
      await page.keyboard.press('Enter');assert.equal(await page.locator('#mistakes').evaluate(node=>node.classList.contains('active')),true);
      await page.evaluate(()=>{go('words');WordAssessment.openHistory('new-00')});await page.locator('#wordHistoryClose').focus();
      await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'wordHistoryClose');
      await page.keyboard.press('Shift+Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),'wordHistoryClose');
      await page.keyboard.press('Escape');assert.equal(await page.locator('#wordHistoryModal').isVisible(),false);
    }));

    await group('PWA: separate real worker context installs new modules, cleans old caches, stays offline and bypasses API/CDN',async()=>{
      pwaContext=await setup('allow');const page=await pwaContext.newPage();page.on('pageerror',error=>report.errors.push(error.message));
      try{
        await page.goto(url+'/pwa-setup.html');
        await page.evaluate(async()=>{const old=await caches.open('study-os-v3-alpha-1-9-math-tools');await old.put('./app.js',new Response('old-version'));await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});await navigator.serviceWorker.ready});
        await page.waitForFunction(()=>navigator.serviceWorker.controller);
        const cache=await page.evaluate(async()=>{
          const names=await caches.keys(),name=names.find(value=>value.startsWith('study-os-'));
          const store=await caches.open(name),requests=await store.keys();return {names,name,assets:requests.map(request=>new URL(request.url).pathname)};
        });
        assert.equal(cache.names.filter(value=>value.startsWith('study-os-')).length,1);
        assert.match(cache.name,/1-9-1/);
        for(const asset of ['word-assessment.js','school-schedule.js','app.js','checkins.js','words.js','math-input.js','styles.css','index.html'])assert.ok(cache.assets.includes('/'+asset),`PWA core includes ${asset}`);
        const before=requests.filter(request=>request==='/api/assessment').length;
        assert.equal(await page.evaluate(async()=>{const response=await fetch('/api/assessment');return (await response.json()).network}),true);
        assert.equal(requests.filter(request=>request==='/api/assessment').length,before+1,'API requests reach the network outside the app-shell cache');
        const cdn=await page.evaluate(async()=>{await fetch('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1');const keys=await caches.keys();let urls=[];for(const key of keys)urls.push(...(await (await caches.open(key)).keys()).map(request=>request.url));return urls});
        assert.ok(cdn.every(value=>!value.includes('cdn.jsdelivr.net')&&!value.includes('/api/')));
        await pwaContext.setOffline(true);await page.goto(url+'/index.html');await page.locator('#mainApp').waitFor({state:'visible'});
        const modules=await page.evaluate(()=>({assessment:Boolean(window.WordAssessment),school:Boolean(window.SchoolSchedule),words:Boolean(window.WordManager),math:Boolean(window.MathInput)}));
        assert.deepEqual(modules,{assessment:true,school:true,words:true,math:true},'offline core scripts execute from the new worker cache');
      }finally{await pwaContext.setOffline(false);await page.close();await pwaContext.close();pwaContext=null}
    });

    assert.deepEqual(report.errors,[],'No uncaught exceptions or production requests');
    assert.deepEqual(report.missingMathAssets,[],'All real MathJax dependencies must be local');
    assert.deepEqual(report.failed,[],'The focused acceptance groups must all pass');
    console.log(JSON.stringify({event:'complete',...report},null,2));
  } finally {
    clearTimeout(watchdog);
    if(pwaContext)await pwaContext.close();if(context)await context.close();if(browser)await browser.close();
    server.closeAllConnections?.();await new Promise(resolve=>server.close(resolve));
  }
}

async function verifyMock(){
  const vm=require('node:vm'),storage=new Map();
  const sandbox={Date,localStorage:{getItem:key=>storage.get(key)||null,setItem:(key,value)=>storage.set(key,value)},console};sandbox.window=sandbox;
  vm.createContext(sandbox);
  vm.runInContext(`(${baseMockSource})(${JSON.stringify({fixedTime,localToday,imageUrl:'http://fixture.test/image.svg',concepts:[],legacyTag:''})});(${extendV191Mock.toString()})(${JSON.stringify({fixedTime,localToday,longMeaning})});`,sandbox);
  const state=sandbox.__mock,client=state.client;
  const ownerRows=await client.from('words').select('*').eq('user_id','user-1').order('id',{ascending:true}).range(0,19);
  assert.equal(ownerRows.data.length,20);assert.ok(ownerRows.data.every(row=>row.user_id==='user-1'));
  const payload={id:'immutable-attempt',user_id:'user-1',word_id:'new-00',test_type:'en_to_zh',correct:false,used_hint:true,response_ms:1234,hesitated:false,confused_word_id:null,created_at:'1900-01-01T00:00:00Z'};
  await client.from('word_test_attempts').upsert(payload,{onConflict:'id',ignoreDuplicates:true}).select('*');
  await client.from('word_test_attempts').upsert({...payload,correct:true},{onConflict:'id',ignoreDuplicates:true}).select('*');
  assert.equal(state.tables.word_test_attempts.length,1);assert.equal(state.tables.word_test_attempts[0].correct,false);assert.ok(state.tables.word_test_attempts[0].created_at.startsWith('2026-10-13'));
  for(let i=0;i<24;i++)state.tables.word_test_attempts.push({...payload,id:`rank-${i}`,created_at:new Date(new Date(fixedTime).valueOf()+i*1000).toISOString()});
  state.tables.word_test_attempts.push({...payload,id:'foreign-attempt',user_id:'other-user',word_id:'foreign-word'});
  const first=await client.rpc('recent_word_attempts_v191',{p_word_offset:0,p_word_limit:30,p_limit:20});
  assert.equal(first.data.rows.length,20);assert.equal(first.data.has_more,true);assert.equal(first.data.next_word_offset,30);assert.ok(first.data.rows.every(row=>row.user_id==='user-1'));
  const last=await client.rpc('recent_word_attempts_v191',{p_word_offset:30,p_word_limit:30,p_limit:20});assert.equal(last.data.has_more,false);assert.equal(last.data.next_word_offset,null);
  const queue={user_id:'user-1',word_id:'old-00',review_date:localToday};
  await client.from('word_review_queue').upsert(queue,{onConflict:'user_id,word_id,review_date',ignoreDuplicates:true}).select('*');const created=state.tables.word_review_queue[0].created_at;
  await client.from('word_review_queue').upsert(queue,{onConflict:'user_id,word_id,review_date',ignoreDuplicates:true}).select('*');assert.equal(state.tables.word_review_queue.length,1);assert.equal(state.tables.word_review_queue[0].created_at,created);
  const manual=await client.rpc('set_word_state_v191',{p_word_id:'old-00',p_state:'mastered',p_expected_updated_at:null});assert.equal(manual.data.ok,true);
  const stale=await client.rpc('set_word_state_v191',{p_word_id:'old-00',p_state:'unknown',p_expected_updated_at:null});assert.equal(stale.data.conflict,true);assert.equal(stale.data.state.manual_state,'mastered');
  const baseline=state.canonicalSchedule();const replacement=[{weekday:1,start_time:'07:00',end_time:'08:00'}];
  const saved=await client.rpc('replace_school_schedule_v191',{p_slots:replacement,p_expected:baseline});assert.equal(saved.data.ok,true);
  const conflict=await client.rpc('replace_school_schedule_v191',{p_slots:[],p_expected:baseline});assert.equal(conflict.data.conflict,true);assert.equal(state.tables.school_schedule.filter(row=>row.user_id==='user-1').length,1);assert.ok(state.tables.school_schedule.some(row=>row.user_id==='other-user'));
  console.log(JSON.stringify({event:'mock-contract-verified',checks:['owner/range','immutable UUID/server timestamp','recent JSON/pagination/limit','queue uniqueness/timestamp','manual CAS','schedule CAS/foreign owner']}));
}

if(require.main===module)(process.argv.includes('--verify-mock')?verifyMock():main()).catch(error=>{console.error(error);console.log(JSON.stringify({event:'failed',...report}));process.exitCode=1});
module.exports={extendV191Mock,verifyMock,views,localToday,fixedTime};
