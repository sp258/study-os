const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'..','word-assessment.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const word=(id,overrides={})=>({id,user_id:'user-1',word:id,meaning:`释义 ${id}`,created_at:'2026-10-12T08:00:00Z',stage:0,reviews:0,last_grade:null,...overrides});
const attempt=(id,wordId,overrides={})=>({id,user_id:'user-1',word_id:wordId,test_type:'en_to_zh',correct:true,used_hint:false,response_ms:1000,hesitated:false,confused_word_id:null,created_at:'2026-10-12T10:00:00Z',...overrides});

function harness(options={}){
  const nodes=new Map();
  class Element{
    constructor(id){this.id=id;this.value='';this.checked=false;this.disabled=false;this.innerHTML='';this.textContent='';this.listeners={};this.classes=new Set();this.classList={add:name=>this.classes.add(name),remove:name=>this.classes.delete(name),contains:name=>this.classes.has(name)}}
    addEventListener(name,listener){(this.listeners[name]??=[]).push(listener)}
    querySelectorAll(){return []}
    focus(){context.document.activeElement=this}
    dispatch(name,event={}){return Promise.all((this.listeners[name]||[]).map(listener=>listener({target:this,...event})))}
  }
  const get=id=>{if(!nodes.has(id))nodes.set(id,new Element(id));return nodes.get(id)};
  get('wordTestType').value=options.type||'en_to_zh';get('wordTestGroupSize').value=String(options.groupSize||5);get('wordFilter').value='unknown';
  const data={words:copy(options.words||[word('apple',{word:'Apple',meaning:'苹果'})]),word_test_attempts:copy(options.attempts||[]),word_learning_states:copy(options.manual||[]),word_review_queue:copy(options.queue||[])};
  const control={data,reads:[],writes:[],rpc:[],failures:[],pauses:[],date:options.date||'2026-10-12',now:Date.parse('2026-10-12T12:00:00Z'),elapsed:0,ids:0,refreshes:0,manualConflict:null};
  let context;
  class VirtualDate extends Date{constructor(...args){super(...(args.length?args:[control.now]))}static now(){return control.now}}
  const matches=(row,filters)=>filters.every(([kind,column,value])=>kind==='gte'?row[column]>=value:kind==='lt'?row[column]<value:row[column]===value);
  const failure=(table,operation)=>{const index=control.failures.findIndex(item=>item.table===table&&item.operation===operation);return index<0?null:control.failures.splice(index,1)[0]};
  async function pause(table,operation,id){const index=control.pauses.findIndex(item=>item.table===table&&item.operation===operation&&(!item.id||item.id===id));if(index<0)return;const item=control.pauses.splice(index,1)[0];item.started();await item.wait}
  class Query{
    constructor(table){this.table=table;this.operation='select';this.filters=[];this.orders=[];this.start=0;this.end=999;this.payload=null;this.settings=null;this.promise=null}
    select(){return this}
    eq(column,value){this.filters.push(['eq',column,value]);return this}
    gte(column,value){this.filters.push(['gte',column,value]);return this}
    lt(column,value){this.filters.push(['lt',column,value]);return this}
    order(column,settings={}){this.orders.push([column,settings.ascending!==false]);return this}
    range(start,end){this.start=start;this.end=end;return this}
    upsert(payload,settings){this.operation='upsert';this.payload=copy(payload);this.settings=copy(settings||{});return this}
    then(resolve,reject){this.promise??=this.execute();return this.promise.then(resolve,reject)}
    async execute(){
      const request={table:this.table,operation:this.operation,filters:copy(this.filters),orders:copy(this.orders),start:this.start,end:this.end,payload:copy(this.payload),settings:copy(this.settings)};
      (this.operation==='select'?control.reads:control.writes).push(request);
      await pause(this.table,this.operation,this.filters.find(([,column])=>column==='id')?.[2]);
      const failed=failure(this.table,this.operation);if(failed&&!failed.afterCommit)return {data:null,error:failed.error};
      let rows;
      if(this.operation==='select'){
        rows=(data[this.table]||[]).filter(row=>matches(row,this.filters));
        for(let i=this.orders.length-1;i>=0;i--){const [column,ascending]=this.orders[i];rows.sort((a,b)=>String(a[column]??'').localeCompare(String(b[column]??''))*(ascending?1:-1))}
        rows=rows.slice(this.start,this.end+1);
      }else{
        const table=data[this.table]??=[];
        rows=(Array.isArray(this.payload)?this.payload:[this.payload]).map(payload=>{
          const existing=table.find(row=>this.table==='word_review_queue'?row.user_id===payload.user_id&&row.word_id===payload.word_id&&row.review_date===payload.review_date:row.id===payload.id);
          if(existing)return existing;
          const row={id:`server-${++control.ids}`,created_at:new Date(control.now).toISOString(),...payload};table.push(row);return row;
        });
      }
      return failed?{data:null,error:failed.error}:{data:copy(rows),error:null};
    }
  }
  const sb={from:table=>new Query(table),async rpc(name,args){
    control.rpc.push({name,args:copy(args),uid:context.user?.id});await pause(name,'rpc');
    const failed=failure(name,'rpc');if(failed)return {data:null,error:failed.error};
    const uid=context.user?.id;
    if(name==='recent_word_attempts_v191'){
      const all=data.words.filter(row=>row.user_id===uid).sort((a,b)=>a.id.localeCompare(b.id)),words=all.slice(args.p_word_offset,args.p_word_offset+args.p_word_limit);
      const rows=words.flatMap(row=>data.word_test_attempts.filter(a=>a.user_id===uid&&a.word_id===row.id&&(!args.p_before||a.created_at<args.p_before)).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)).slice(0,args.p_limit));
      return {data:{rows:copy(rows),has_more:all.length>args.p_word_offset+args.p_word_limit,next_word_offset:args.p_word_offset+args.p_word_limit},error:null};
    }
    if(name==='set_word_state_v191'){
      if(control.manualConflict)return {data:{ok:false,state:copy(control.manualConflict)},error:null};
      const row={user_id:uid,word_id:args.p_word_id,manual_state:args.p_state,updated_at:new Date(control.now).toISOString()};
      data.word_learning_states=data.word_learning_states.filter(item=>!(item.user_id===uid&&item.word_id===row.word_id));data.word_learning_states.push(row);return {data:{ok:true,state:copy(row)},error:null};
    }
    throw new Error(`Unexpected RPC ${name}`);
  }};
  context=vm.createContext({window:{},document:{getElementById:get,activeElement:null},$:get,user:{id:options.uid||'user-1'},sb,cache:{words:copy(data.words)},Date:VirtualDate,performance:{now:()=>control.elapsed},crypto:{randomUUID:()=>`00000000-0000-4000-8000-${String(++control.ids).padStart(12,'0')}`},console,Math,Set,Map,JSON,
    today:()=>control.date,learningSourcesReady:true,refreshForUpdate:()=>{control.refreshes++},renderMathMarkup:(node,html)=>{node.innerHTML=html},esc:value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))});
  vm.runInContext(source,context,{filename:'word-assessment.js'});const api=context.window.WordAssessment;api.init();
  return {api,context,control,get,
    async ready(){assert.equal(await api.load(),true);return this},
    answer(value){get('wordTestAnswer').value=value},
    advance(ms){control.elapsed+=ms;control.now+=ms},
    setDate(date){control.date=date;control.now=Date.parse(`${date}T12:00:00Z`)},
    async action(action){const target={disabled:false,dataset:{assessmentAction:action},closest:selector=>selector==='[data-assessment-action]'?target:null};await get('wordTestPanel').dispatch('click',{target})},
    failNext(table,operation,{afterCommit=false}={}){control.failures.push({table,operation,afterCommit,error:{message:'connection unavailable',code:'TEST'}})},
    pauseNext(table,operation,id){let release,started;const wait=new Promise(resolve=>{release=resolve}),begun=new Promise(resolve=>{started=resolve});control.pauses.push({table,operation,id,wait,started});return {release,started:begun}},
    account(uid){api.clear();context.user=uid?{id:uid}:null;context.cache.words=copy(data.words)},
    async flush(){for(let index=0;index<30;index++)await Promise.resolve()},
    persisted(){return data.word_test_attempts},
    writes(table){return control.writes.filter(row=>row.table===table)}
  };
}

test('loading continues past an empty first recent-evidence batch and paginates daily rows',async()=>{
  const words=Array.from({length:501},(_,index)=>word(`word-${String(index).padStart(4,'0')}`));
  const rows=Array.from({length:1001},(_,index)=>attempt(`attempt-${index}`,words.at(-1).id,{test_type:index%2?'en_to_zh':'zh_to_en'}));
  const h=await harness({words,attempts:rows}).ready();
  assert.deepEqual(h.control.rpc.filter(row=>row.name==='recent_word_attempts_v191').map(row=>row.args.p_word_offset),[0,500]);
  assert.ok(h.control.reads.some(row=>row.table==='word_test_attempts'&&row.start===1000));
  assert.equal(h.api.getMetrics().completedNew,1);
  assert.equal(h.api.statusForWord(words.at(-1).id),'known');
});

test('a partial reload marks cached evidence incomplete and prevents starting a test',async()=>{
  const h=await harness({attempts:[attempt('saved','apple')]}).ready();
  assert.equal(h.api.getMetrics().completedNew,1);
  h.failNext('word_learning_states','select');
  assert.equal(await h.api.load(),false);
  assert.equal(h.api.getMetrics().ready,false);
  assert.equal(h.api.start('new'),false);
  assert.equal(h.get('wordStartNew').disabled,true);
  assert.match(h.get('wordAssessmentStatus').textContent+h.get('wordAssessmentStatus').innerHTML,/尚未完整/);
});

test('all new words count toward today while each group uses five and old words stay manual',async()=>{
  const words=[...Array.from({length:52},(_,index)=>word(`new-${index}`)),word('old',{created_at:'2026-10-11T08:00:00Z',next_review:'2026-10-12',reviews:3})];
  const h=await harness({words}).ready();
  assert.equal(h.api.getMetrics().totalNew,52);
  assert.equal(h.api.getMetrics().remainingNew,52);
  assert.equal(h.api.start('old'),false);
  assert.equal(h.api.start('new'),true);
  assert.match(h.get('wordTestPanel').innerHTML,/1 \/ 5/);
  h.answer('任意中文释义');h.advance(1500);h.api.reveal();await h.api.submit(true);
  assert.equal(h.api.getMetrics().completedNew,1);
  assert.equal(h.api.getMetrics().remainingNew,51);
});

test('manual old-word queue writes one owner-scoped word/date entry and ignores duplicates',async()=>{
  const h=await harness({words:[word('new'),word('old',{created_at:'2026-10-11T08:00:00Z'}),word('foreign',{user_id:'user-2',created_at:'2026-10-11T08:00:00Z'})]}).ready();
  assert.equal(await h.api.addOldWords(['old','old','new','foreign']),true);
  assert.equal(await h.api.addOldWords(['old']),true);
  assert.equal(h.control.data.word_review_queue.length,1);
  for(const request of h.writes('word_review_queue')){
    assert.deepEqual(request.payload,[{user_id:'user-1',word_id:'old',review_date:'2026-10-12'}]);
    assert.equal(request.settings.onConflict,'user_id,word_id,review_date');
    assert.equal(request.settings.ignoreDuplicates,true);
  }
  assert.equal(h.api.start('old'),true);
  assert.match(h.get('wordTestPanel').innerHTML,/手动旧词列表/);
});

test('Chinese answers are explicitly self-graded after reveal and comparison time is excluded',async()=>{
  const h=await harness().ready();h.api.start('new');h.answer('一种甜甜的水果');h.get('wordTestHesitated').checked=true;
  h.advance(1700);await h.action('hint');assert.equal(h.api.reveal(),true);
  assert.equal(h.persisted().length,0);
  h.advance(25000);assert.equal(await h.api.submit(true),true);
  const saved=h.persisted()[0];
  assert.equal(saved.correct,true);assert.equal(saved.response_ms,1700);assert.equal(saved.used_hint,true);assert.equal(saved.hesitated,true);
  assert.equal(saved.test_type,'en_to_zh');
  assert.deepEqual(Object.keys(h.writes('word_test_attempts')[0].payload).sort(),['confused_word_id','correct','hesitated','id','response_ms','test_type','used_hint','user_id','word_id']);
});

test('English exact matches ignore surrounding whitespace and case while mismatches await a decision',async()=>{
  const exact=await harness({type:'zh_to_en'}).ready();exact.api.start('new');exact.answer('  aPpLe  ');exact.advance(2100);
  assert.equal(await exact.api.submit(),true);assert.equal(exact.persisted()[0].correct,true);
  const mismatch=await harness({type:'zh_to_en'}).ready();mismatch.api.start('new');mismatch.answer('appel');mismatch.advance(2100);
  assert.equal(await mismatch.api.submit(),false);assert.equal(mismatch.persisted().length,0);
  assert.match(mismatch.get('wordTestPanel').innerHTML,/我答对了/);
  mismatch.advance(12000);assert.equal(await mismatch.api.submit(false),true);
  assert.equal(mismatch.persisted()[0].correct,false);assert.equal(mismatch.persisted()[0].response_ms,2100);
});

test('choices use four distinct owner meanings and fall back when fewer than four exist',async()=>{
  const words=[word('a',{meaning:'甲'}),word('b',{meaning:'乙'}),word('c',{meaning:'丙'}),word('d',{meaning:'丁'}),word('duplicate',{meaning:'甲'}),word('foreign',{user_id:'user-2',meaning:'外部'})];
  const h=await harness({words,type:'choice'}).ready();h.api.start('new');
  const options=[...h.get('wordTestPanel').innerHTML.matchAll(/data-assessment-choice="([^"]+)"[^>]*>([^<]*)/g)];
  assert.equal(options.length,4);assert.equal(new Set(options.map(row=>row[2])).size,4);assert.ok(options.every(row=>row[1]!=='foreign'));
  assert.equal(await h.api.submit(null,'b'),true);assert.equal(h.persisted()[0].correct,false);assert.equal(h.persisted()[0].confused_word_id,'b');
  const fallback=await harness({words:words.filter(row=>row.id!=='d'),type:'choice'}).ready();fallback.api.start('new');
  assert.doesNotMatch(fallback.get('wordTestPanel').innerHTML,/data-assessment-choice/);
  assert.match(fallback.get('wordAssessmentMessage').textContent,/不足 4/);
  fallback.answer('同义中文');fallback.api.reveal();await fallback.api.submit(true);assert.equal(fallback.persisted()[0].test_type,'en_to_zh');
});

test('response times are capped at one hour and double submission cannot add a second attempt',async()=>{
  const h=await harness({type:'zh_to_en'}).ready();h.api.start('new');h.answer('Apple');h.advance(7200000);
  const paused=h.pauseNext('word_test_attempts','upsert');const first=h.api.submit();await paused.started;
  assert.equal(await h.api.submit(),false);paused.release();assert.equal(await first,true);
  assert.equal(h.persisted().length,1);assert.equal(h.persisted()[0].response_ms,3600000);assert.equal(h.writes('word_test_attempts').length,1);
});

test('an uncertain commit retains one UUID and retry reads it before another insertion',async()=>{
  const h=await harness({type:'zh_to_en'}).ready();h.api.start('new');h.answer('Apple');h.failNext('word_test_attempts','upsert',{afterCommit:true});
  assert.equal(await h.api.submit(),false);assert.equal(h.persisted().length,1);assert.equal(h.api.hasUnsavedChanges(),true);
  const id=h.persisted()[0].id;
  assert.equal(await h.api.persistPending(),true);assert.equal(h.persisted().length,1);assert.equal(h.persisted()[0].id,id);assert.equal(h.writes('word_test_attempts').length,1);
  assert.equal(h.api.getMetrics().completedNew,1);assert.equal(h.api.hasUnsavedChanges(),false);
});

test('account changes and same-account clearing invalidate late attempt reads',async()=>{
  for(const nextUid of ['user-2','user-1']){
    const words=[word('apple',{word:'Apple'}),word('other',{user_id:'user-2'})];const h=await harness({words,type:'zh_to_en'}).ready();h.api.start('new');h.answer('Apple');
    const paused=h.pauseNext('word_test_attempts','select');const saving=h.api.submit();await paused.started;
    h.account(nextUid);await h.ready();paused.release();assert.equal(await saving,false);
    assert.equal(h.persisted().length,0);assert.equal(h.get('wordTestPanel').innerHTML,'');assert.equal(h.api.hasUnsavedChanges(),false);
    assert.equal(h.api.getMetrics().totalNew,1);
  }
});

test('a cloud word edit prevents saving an answer for the stale prompt',async()=>{
  const h=await harness({type:'zh_to_en'}).ready();h.api.start('new');h.answer('Apple');h.control.data.words[0].meaning='云端已修改';
  assert.equal(await h.api.submit(),false);assert.equal(h.persisted().length,0);assert.equal(h.writes('word_test_attempts').length,0);
  assert.match(h.get('wordAssessmentMessage').textContent,/云端单词或释义已变化/);
});

test('manual CAS conflicts display the returned latest state and preserve attempt history',async()=>{
  const initial={user_id:'user-1',word_id:'apple',manual_state:'known',updated_at:'2026-10-11T12:00:00Z'};
  const h=await harness({manual:[initial],attempts:[attempt('history','apple')]}).ready();
  h.control.manualConflict={...initial,manual_state:'fuzzy',updated_at:'2026-10-12T11:30:00Z'};
  assert.equal(await h.api.setManualState('apple','mastered'),false);
  const request=h.control.rpc.find(row=>row.name==='set_word_state_v191');assert.equal(request.args.p_expected_updated_at,initial.updated_at);
  assert.equal(h.api.statusForWord('apple'),'fuzzy');assert.equal(h.persisted().length,1);assert.equal(h.writes('word_test_attempts').length,0);
  assert.equal(h.api.openHistory('apple'),true);assert.match(h.get('wordHistoryBody').innerHTML,/最近 1 次测验/);
});

test('midnight invalidates the old prompt and loads the next local day remaining count',async()=>{
  const h=await harness({type:'zh_to_en',words:[word('apple',{word:'Apple'}),word('tomorrow',{created_at:'2026-10-13T08:00:00Z'})]}).ready();h.api.start('new');h.answer('Apple');h.setDate('2026-10-13');
  assert.equal(await h.api.submit(),false);assert.equal(h.persisted().length,0);assert.equal(h.api.getMetrics().ready,false);
  await h.flush();assert.equal(h.api.getMetrics().ready,true);assert.equal(h.api.getMetrics().totalNew,1);assert.equal(h.api.getMetrics().remainingNew,1);
  assert.match(h.get('wordAssessmentMessage').textContent,/日期已变化/);
});
