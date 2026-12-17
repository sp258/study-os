// Word assessment evidence is append-only. Categories are derived; only explicit
// user changes write manual state, so simultaneous tests cannot overwrite it.
(() => {
  'use strict';
  const STATES=['unknown','fuzzy','known','mastered'];
  const LABELS={unknown:'不会',fuzzy:'模糊',known:'会了',mastered:'已掌握'};
  const TYPES=['en_to_zh','zh_to_en','choice'];
  const POLICY=Object.freeze({slowMs:8000,recentLimit:20,errorLimit:2,softLimit:2,promotions:Object.freeze({unknown:2,fuzzy:4,known:8}),masteryEachDirection:3,masteryDates:2,diagnosticWindow:6,diagnosticRatio:.75,weakRatio:.6});
  const localDate=value=>{const d=value instanceof Date?value:new Date(value);return Number.isNaN(d.getTime())?'':`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
  const typeOf=a=>a.test_type||a.type;
  const clean=a=>a.correct===true&&!a.used_hint&&!a.hesitated&&Number(a.response_ms)<POLICY.slowMs;
  const chronological=rows=>[...rows].sort((a,b)=>new Date(a.created_at).getTime()-new Date(b.created_at).getTime()||String(a.id).localeCompare(String(b.id)));
  function legacyState(word){return word.last_grade==='know'?(Number(word.reviews)>=3?'known':'fuzzy'):word.last_grade==='fuzzy'?'fuzzy':'unknown'}
  function classifyWord(word,attempts=[],manual=null){
    let category=STATES.includes(manual?.manual_state)?manual.manual_state:legacyState(word||{}),successes=[],errors=0,soft=0;
    const cutoff=manual?.updated_at?new Date(manual.updated_at).getTime():null;
    for(const attempt of chronological(attempts).filter(a=>cutoff===null||new Date(a.created_at).getTime()>cutoff).slice(-POLICY.recentLimit)){
      if(attempt.correct!==true){
        errors++;soft=0;
        if(errors>=POLICY.errorLimit){category=STATES[Math.max(0,STATES.indexOf(category)-1)];successes=[];errors=0}
        continue;
      }
      errors=0;
      if(!clean(attempt)){
        soft++;
        if(soft>=POLICY.softLimit){if(STATES.indexOf(category)>=2)category=STATES[STATES.indexOf(category)-1];successes=[];soft=0}
        continue;
      }
      soft=0;successes.push(attempt);
      const threshold=POLICY.promotions[category];if(!threshold||successes.length<threshold)continue;
      const en=successes.filter(a=>typeOf(a)==='en_to_zh').length,zh=successes.filter(a=>typeOf(a)==='zh_to_en').length;
      if(category==='fuzzy'&&(!en||!zh))continue;
      if(category==='known'&&(en<POLICY.masteryEachDirection||zh<POLICY.masteryEachDirection||new Set(successes.map(a=>localDate(a.created_at))).size<POLICY.masteryDates))continue;
      category=STATES[STATES.indexOf(category)+1];successes=[];
    }
    return category;
  }
  const DIAGNOSES=Object.freeze({stable_mastery:{label:'稳定掌握',recommendation:'保持少量双向回忆，隔天再验证。'},recognition_only:{label:'识别型掌握',recommendation:'减少选择题，练习看英文写中文和看中文写英文。'},active_recall_weak:{label:'主动回忆弱',recommendation:'重点练习看中文写英文，先独立拼写再核对。'},fuzzy:{label:'模糊记忆',recommendation:'分清词义并进行不看提示的双向回忆。'},confusion:{label:'易混淆',recommendation:'把容易选错的两个词并排比较，写出区别。'},unknown:{label:'未掌握',recommendation:'先学习词义，再完成一次独立回忆。'}});
  function diagnoseWord(word,attempts=[],manual=null){
    const ordered=chronological(attempts).slice(-POLICY.recentLimit),recent=ordered.slice(-POLICY.diagnosticWindow),category=classifyWord(word,ordered,manual);
    const ratio=type=>{const rows=ordered.filter(a=>typeOf(a)===type),correct=rows.filter(a=>a.correct).length;return {correct,total:rows.length,ratio:rows.length?correct/rows.length:null}};
    const enToZh=ratio('en_to_zh'),zhToEn=ratio('zh_to_en'),choice=ratio('choice'),freeTotal=enToZh.total+zhToEn.total,freeCorrect=enToZh.correct+zhToEn.correct;
    const confused=recent.filter(a=>!a.correct&&typeOf(a)==='choice'&&a.confused_word_id).length;
    let code='unknown';
    if(confused>=2)code='confusion';
    else if(category==='mastered'&&recent.filter(clean).length>=4)code='stable_mastery';
    else if(choice.total>=2&&choice.ratio>=POLICY.diagnosticRatio&&(freeTotal<2||freeCorrect/freeTotal<POLICY.weakRatio))code='recognition_only';
    else if(enToZh.total>=2&&enToZh.ratio>=POLICY.diagnosticRatio&&zhToEn.total>=2&&zhToEn.ratio<POLICY.weakRatio)code='active_recall_weak';
    else if(category!=='unknown'||recent.some(a=>a.correct||a.used_hint||a.hesitated||Number(a.response_ms)>=POLICY.slowMs))code='fuzzy';
    const times=ordered.map(a=>Number(a.response_ms)).filter(n=>Number.isFinite(n)&&n>=0&&n<=3600000);
    return {code,...DIAGNOSES[code],state:category,enToZh,zhToEn,choice,averageSeconds:times.length?times.reduce((a,b)=>a+b,0)/times.length/1000:null,attempts:ordered.length};
  }
  function metricsForDate(words,attempts,date,manualStates=[],ready=true,dayAttempts=attempts){
    const manual=new Map(manualStates.map(s=>[s.word_id,s])),unique=new Set(dayAttempts.filter(a=>localDate(a.created_at)===date).map(a=>a.word_id));
    const newly=words.filter(w=>localDate(w.created_at)===date),completedNew=newly.filter(w=>unique.has(w.id)).length,buckets=Object.fromEntries(STATES.map(s=>[s,0])),examinedBuckets={...buckets};
    const grouped=new Map();for(const attempt of attempts){if(!grouped.has(attempt.word_id))grouped.set(attempt.word_id,[]);grouped.get(attempt.word_id).push(attempt)}
    for(const w of words){const category=classifyWord(w,grouped.get(w.id)||[],manual.get(w.id));buckets[category]++;if(unique.has(w.id))examinedBuckets[category]++}
    return {ready,readiness:ready,totalNew:newly.length,completedNew,remainingNew:newly.length-completedNew,completedOld:words.filter(w=>localDate(w.created_at)<date&&unique.has(w.id)).length,buckets,examinedBuckets,uniqueTested:words.filter(w=>unique.has(w.id)).length};
  }
  const pure={POLICY,STATES,LABELS,TYPES,DIAGNOSES,localDate,clean,classifyWord,diagnoseWord,metricsForDate};
  if(typeof module!=='undefined'&&module.exports){module.exports=pure;return}

  const state={uid:null,epoch:0,loadToken:0,writeVersion:0,ready:false,attempts:[],manual:[],dates:new Map(),dateLoading:new Map(),queue:[],session:null,prompt:null,busy:false,pending:null,message:'',initialized:false,historyId:null,historyFocus:null};
  const el=id=>typeof $==='function'?$(id):document.getElementById(id);
  const acct=()=>typeof user==='undefined'?null:user;
  const db=()=>typeof sb==='undefined'?null:sb;
  const currentDate=()=>typeof today==='function'?today():localDate(new Date());
  const wordRows=()=>acct()?(typeof cache==='undefined'?[]:cache.words||[]).filter(w=>w.user_id===acct().id):[];
  const completeWords=()=>typeof learningSourcesReady==='undefined'||learningSourcesReady;
  const active=(uid,epoch)=>state.uid===uid&&acct()?.id===uid&&state.epoch===epoch;
  const htmlEscape=value=>typeof esc==='function'?esc(String(value??'')):String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const text=(id,value)=>{if(el(id))el(id).textContent=value};
  const markup=(id,value)=>{if(el(id)){if(typeof renderMathMarkup==='function')renderMathMarkup(el(id),value);else el(id).innerHTML=value}};
  const refresh=()=>{if(typeof refreshForUpdate==='function')refreshForUpdate()};
  const notifyViews=()=>{window.WordManager?.render();window.StudyCheckins?.render()};
  const now=()=>typeof performance==='undefined'?Date.now():performance.now();
  const signature=w=>JSON.stringify([w.word,w.meaning??null]);
  const normalizeEnglish=value=>String(value??'').trim().toLocaleLowerCase();
  const randomId=()=>crypto.randomUUID();
  const mergeAttempts=(a,b)=>[...new Map([...a,...b].map(row=>[row.id,row])).values()];
  function ensureAccount(){const uid=acct()?.id||null;if(state.uid!==uid){clear();state.uid=uid}return uid}
  function manualFor(id){return state.manual.find(row=>row.word_id===id)||null}
  function statusForWord(id){const word=typeof id==='object'?id:wordRows().find(w=>w.id===id);return word?classifyWord(word,state.attempts.filter(a=>a.word_id===word.id),manualFor(word.id)):'unknown'}
  function hasUnsavedChanges(){return state.busy||Boolean(state.pending)||Boolean(state.prompt&&!state.prompt.saved&&(state.prompt.answer||state.prompt.submitted||state.prompt.usedHint||state.prompt.hesitated))}
  function dateBounds(date){const start=new Date(`${date}T00:00:00`),end=new Date(start);end.setDate(end.getDate()+1);return [start.toISOString(),end.toISOString()]}
  async function readAll(table,uid,decorate=query=>query){
    const rows=[];
    for(let offset=0;;offset+=1000){let query=decorate(db().from(table).select('*').eq('user_id',uid));if(typeof query.range==='function')query=query.range(offset,offset+999);const result=await query;if(result.error)throw result.error;rows.push(...(result.data||[]).filter(r=>r.user_id===uid));if(typeof query.range!=='function'||(result.data||[]).length<1000)return rows}
  }
  async function readRecent(uid,before=null){
    const rows=[];let offset=0;
    for(;;){
      const args={p_limit:POLICY.recentLimit,p_word_offset:offset,p_word_limit:500};if(before)args.p_before=before;
      const result=await db().rpc('recent_word_attempts_v191',args);if(result.error)throw result.error;
      const page=result.data;if(!page||!Array.isArray(page.rows)||typeof page.has_more!=='boolean')throw new Error('invalid assessment page');
      rows.push(...page.rows.filter(r=>r.user_id===uid));if(!page.has_more)return rows;
      if(!Number.isInteger(page.next_word_offset)||page.next_word_offset<=offset)throw new Error('invalid assessment cursor');offset=page.next_word_offset;
    }
  }
  async function loadDate(date){
    const uid=ensureAccount(),epoch=state.epoch;if(!uid||!/^\d{4}-\d{2}-\d{2}$/.test(date)||localDate(`${date}T00:00:00`)!==date||date>currentDate())return false;
    if(state.dateLoading.has(date))return false;state.dateLoading.set(date,state.loadToken);
    const token=state.loadToken,version=state.writeVersion,[start,end]=dateBounds(date);
    const results=await Promise.allSettled([readAll('word_test_attempts',uid,q=>q.gte('created_at',start).lt('created_at',end).order('created_at',{ascending:false}).order('id',{ascending:false})),readAll('word_review_queue',uid,q=>q.eq('review_date',date).order('id',{ascending:true}))]);
    if(!active(uid,epoch)||token!==state.loadToken)return false;
    if(state.dateLoading.get(date)===token)state.dateLoading.delete(date);
    if(results.some(r=>r.status==='rejected')){state.dates.set(date,{attempts:[],queue:[],...(state.dates.get(date)||{}),ready:false});state.message='测验记录同步不完整，请同步后再继续。';render();return false}
    let attempts=results[0].value,queue=results[1].value;
    if(version!==state.writeVersion){attempts=mergeAttempts(attempts,state.dates.get(date)?.attempts||[]);queue=[...new Map([...queue,...state.queue.filter(q=>q.review_date===date)].map(q=>[q.word_id,q])).values()]}
    state.dates.set(date,{attempts,queue,ready:true});if(date===currentDate())state.queue=queue;
    render();window.StudyCheckins?.render();return true;
  }
  async function load(){
    const uid=ensureAccount(),epoch=state.epoch;if(!uid||!db())return false;const token=++state.loadToken,version=state.writeVersion;state.dateLoading.clear();state.ready=false;
    const results=await Promise.allSettled([readRecent(uid),readAll('word_learning_states',uid,q=>q.order('word_id',{ascending:true}))]);
    if(!active(uid,epoch)||token!==state.loadToken)return false;
    if(results.some(r=>r.status==='rejected')){state.message='测验分类同步不完整，请确认 Alpha1.9.1 增量迁移后重试。';render();return false}
    state.attempts=version===state.writeVersion?results[0].value:mergeAttempts(results[0].value,state.attempts);
    state.manual=[...new Map([...results[1].value,...(version===state.writeVersion?[]:state.manual)].sort((a,b)=>String(a.updated_at).localeCompare(String(b.updated_at))).map(row=>[row.word_id,row])).values()];
    state.ready=true;state.message='';await loadDate(currentDate());if(active(uid,epoch)&&token===state.loadToken)render();return state.ready&&state.dates.get(currentDate())?.ready===true;
  }
  function getMetrics(date=currentDate()){
    ensureAccount();const day=state.dates.get(date);
    // Historical completion is dated evidence. Buckets show each tested word's
    // current category because a single manual-state row cannot reconstruct edits.
    return metricsForDate(wordRows(),state.attempts,date,state.manual,Boolean(state.ready&&day?.ready&&completeWords()),day?.attempts||[]);
  }
  async function addOldWords(ids){
    const uid=ensureAccount(),epoch=state.epoch,date=currentDate();if(!uid||state.busy||!getMetrics().ready)return false;
    const wanted=new Set(Array.isArray(ids)?ids:[ids]),rows=wordRows().filter(w=>wanted.has(w.id)&&localDate(w.created_at)<date);
    if(!rows.length){state.message='请选择今天之前加入的单词。';render();return false}
    state.busy=true;refresh();
    try{
      const payload=rows.map(w=>({user_id:uid,word_id:w.id,review_date:date}));const result=await db().from('word_review_queue').upsert(payload,{onConflict:'user_id,word_id,review_date',ignoreDuplicates:true}).select('*');
      if(!active(uid,epoch))return false;if(result.error)throw result.error;
      const queue=await readAll('word_review_queue',uid,q=>q.eq('review_date',date).order('id',{ascending:true}));if(!active(uid,epoch))return false;
      if(rows.some(w=>!queue.some(q=>q.word_id===w.id)))throw new Error('queue not confirmed');
      state.writeVersion++;state.queue=queue;const day=state.dates.get(date)||{};state.dates.set(date,{...day,queue});state.message=`已把 ${rows.length} 个旧词加入今日复习，重复单词只保留一次。`;return true;
    }catch(error){if(active(uid,epoch))state.message='今日复习列表未确认保存，请同步核对后重试。';return false}
    finally{if(active(uid,epoch)){state.busy=false;render();refresh()}}
  }
  async function setManualState(id,category){
    const uid=ensureAccount(),epoch=state.epoch;if(!uid||state.busy||!STATES.includes(category)||!wordRows().some(w=>w.id===id)||!state.ready)return false;
    const expected=manualFor(id)?.updated_at||null;state.busy=true;refresh();
    try{
      const result=await db().rpc('set_word_state_v191',{p_word_id:id,p_state:category,p_expected_updated_at:expected});if(!active(uid,epoch))return false;
      if(result.error)throw result.error;const value=result.data;
      if(value?.state?.user_id===uid&&value.state.word_id===id){state.manual=state.manual.filter(m=>m.word_id!==id);state.manual.push(value.state);state.writeVersion++}
      if(!value?.ok){state.message='分类已在另一处变化，已显示最新分类；请重新选择。';return false}
      state.message=`已手动设为“${LABELS[category]}”，既有测验历史保留。`;return true;
    }catch(error){if(active(uid,epoch))state.message='分类保存未确认，请同步后重试。';return false}
    finally{if(active(uid,epoch)){state.busy=false;render();notifyViews();refresh()}}
  }
  function noteLegacyGrade(id,grade){if(grade==='no'||grade==='fuzzy')return setManualState(id,grade==='no'?'unknown':'fuzzy');return Promise.resolve(true)}
  function candidateIds(kind,date){
    const completed=new Set(state.dates.get(date)?.attempts.map(a=>a.word_id)||[]),queued=new Set(state.queue.filter(q=>q.review_date===date).map(q=>q.word_id));
    return wordRows().filter(w=>kind==='new'?localDate(w.created_at)===date:queued.has(w.id)&&localDate(w.created_at)<date).filter(w=>!completed.has(w.id)).map(w=>w.id);
  }
  function choiceOptions(word){
    const meaning=String(word.meaning??'').trim();if(!meaning)return [];
    const meanings=new Map([[meaning,word]]);for(const row of wordRows()){const key=String(row.meaning??'').trim();if(key&&!meanings.has(key))meanings.set(key,row)}
    if(meanings.size<4)return [];
    const others=[...meanings.values()].filter(w=>w.id!==word.id).sort(()=>Math.random()-.5).slice(0,3);return [word,...others].sort(()=>Math.random()-.5).map(w=>({id:w.id,meaning:String(w.meaning).trim()}));
  }
  function makePrompt(id){
    const word=wordRows().find(w=>w.id===id);if(!word)return false;
    let testType=el('wordTestType')?.value||'en_to_zh';if(!TYPES.includes(testType))testType='en_to_zh';const options=testType==='choice'?choiceOptions(word):[];
    if(testType==='choice'&&options.length<4){testType='en_to_zh';state.message='当前词库不足 4 个不同释义，已改为英文→中文自由回忆。'}
    state.prompt={id:randomId(),wordId:id,snapshot:signature(word),testType,options,started:now(),answer:'',usedHint:false,hesitated:false,submitted:false,saved:false,correct:null,responseMs:null,revealed:false};
    return true;
  }
  function start(kind){
    ensureAccount();if(!getMetrics().ready||state.busy||state.pending)return false;
    const date=currentDate();if(state.session?.date===date){state.message='已继续当前测验；已提交进度保留。';render();return true}
    const ids=candidateIds(kind,date),size=Math.min(10,Math.max(5,Number(el('wordTestGroupSize')?.value)||5));
    if(!ids.length){state.message=kind==='new'?'今天所有新词都已完成一次测验。':'今日旧词列表没有待测单词，请从词库手动加入。';render();return false}
    state.session={kind,date,ids:ids.slice(0,size),index:0};state.message='';makePrompt(state.session.ids[0]);render();refresh();return true;
  }
  function promptCurrent(){const p=state.prompt,w=wordRows().find(row=>row.id===p?.wordId);return Boolean(p&&w&&signature(w)===p.snapshot&&state.session?.date===currentDate())}
  function captureResponse(){const p=state.prompt;if(!p||p.responseMs!==null)return;p.responseMs=Math.min(3600000,Math.max(0,Math.round(now()-p.started)));p.submitted=true}
  function captureInput(){const p=state.prompt;if(!p)return;p.answer=el('wordTestAnswer')?.value??p.answer;p.hesitated=Boolean(el('wordTestHesitated')?.checked)}
  function reveal(){
    if(state.busy||state.pending||!promptCurrent())return stalePrompt();captureInput();if(!state.prompt.answer.trim()){state.message='请先写下答案，再显示标准答案并自行判断。';render();return false}
    captureResponse();state.prompt.revealed=true;render();refresh();return true;
  }
  function stalePrompt(){state.message='题目对应的单词、释义或日期已变化，请结束本组并重新开始；已提交记录保留。';render();return false}
  function payloadMatches(row,payload){return ['id','user_id','word_id','test_type','correct','used_hint','response_ms','hesitated','confused_word_id'].every(key=>(row[key]??null)===(payload[key]??null))}
  async function verifyWord(uid,wordId,snapshot){const result=await db().from('words').select('*').eq('user_id',uid).eq('id',wordId);if(result.error)throw result.error;return result.data?.length===1&&signature(result.data[0])===snapshot}
  async function persistPending(){
    const pending=state.pending,uid=state.uid,epoch=state.epoch;if(!pending||state.busy)return false;state.busy=true;state.message='保存测验…';render();refresh();
    try{
      // Read first on retry: a network failure can occur after the server committed.
      let result=await db().from('word_test_attempts').select('*').eq('user_id',uid).eq('id',pending.payload.id);if(!active(uid,epoch)||state.pending!==pending)return false;
      if(result.error)throw result.error;let saved=result.data?.[0];
      if(!saved){
        const valid=await verifyWord(uid,pending.payload.word_id,pending.snapshot);if(!active(uid,epoch)||state.pending!==pending)return false;
        if(!valid){state.message='云端单词或释义已变化，未保存旧题答案。请结束后重新开始。';state.pending=null;return false}
        result=await db().from('word_test_attempts').upsert(pending.payload,{onConflict:'id',ignoreDuplicates:true}).select('*');if(!active(uid,epoch)||state.pending!==pending)return false;
        if(result.error)throw result.error;
        result=await db().from('word_test_attempts').select('*').eq('user_id',uid).eq('id',pending.payload.id);if(!active(uid,epoch)||state.pending!==pending)return false;if(result.error)throw result.error;saved=result.data?.[0];
      }
      if(!saved||!payloadMatches(saved,pending.payload))throw new Error('attempt not confirmed');
      state.attempts=mergeAttempts(state.attempts,[saved]);const date=localDate(saved.created_at),day=state.dates.get(date)||{queue:[],ready:false};state.dates.set(date,{...day,attempts:mergeAttempts(day.attempts||[],[saved])});state.writeVersion++;
      if(state.prompt?.id===pending.payload.id){state.prompt.saved=true;state.prompt.correct=saved.correct}
      state.pending=null;state.message='测验已保存；答错也计为本词今日已测。';notifyViews();return true;
    }catch(error){if(active(uid,epoch)){state.message='保存未确认，答案已保留。点击“重试保存”会使用同一记录编号核对，不会重复记分。'}return false}
    finally{if(active(uid,epoch)){state.busy=false;render();refresh()}}
  }
  async function submit(explicit=null,choiceId=null){
    ensureAccount();const p=state.prompt;if(!p||p.saved||state.busy||state.pending)return false;if(!promptCurrent())return stalePrompt();
    captureInput();let correct,confused=null;
    if(p.testType==='choice'){
      const chosen=p.options.find(option=>option.id===choiceId);if(!chosen){state.message='请选择一个释义。';render();return false}
      captureResponse();p.answer=chosen.id;correct=chosen.id===p.wordId;if(!correct)confused=chosen.id;
    }else if(p.testType==='en_to_zh'){
      if(!p.revealed||typeof explicit!=='boolean')return reveal();correct=explicit;
    }else{
      if(!p.answer.trim()){state.message='请先输入英文答案。';render();return false}
      captureResponse();const w=wordRows().find(row=>row.id===p.wordId),exact=normalizeEnglish(p.answer)===normalizeEnglish(w.word);
      if(typeof explicit==='boolean')correct=explicit;
      else if(exact)correct=true;
      else{p.revealed=true;state.message='拼写未匹配标准答案；请核对后明确选择正确或错误。';render();refresh();return false}
    }
    p.correct=correct;state.pending={payload:{id:p.id,user_id:state.uid,word_id:p.wordId,test_type:p.testType,correct,used_hint:p.usedHint,response_ms:p.responseMs,hesitated:p.hesitated,confused_word_id:confused},snapshot:p.snapshot};
    return persistPending();
  }
  function move(delta=1){
    if(!state.session||state.busy||state.pending)return false;
    const index=state.session.index+delta;
    if(index>=state.session.ids.length){state.session=null;state.prompt=null;state.message='本组已结束，已提交的测验保留。可以继续下一组。';render();refresh();return true}
    if(index<0)return false;state.session.index=index;makePrompt(state.session.ids[index]);render();refresh();return true;
  }
  function end(){if(state.busy||state.pending)return false;state.session=null;state.prompt=null;state.message='已暂停测验，云端已提交的进度保留。';render();refresh();return true}
  function renderQuestion(){
    const p=state.prompt,w=wordRows().find(row=>row.id===p?.wordId);if(!p){markup('wordTestPanel','');return}
    if(!w||(!p.saved&&!state.pending&&!promptCurrent())){
      markup('wordTestPanel','<div class="word-test-feedback" role="status">这道题对应的单词、释义或日期已变化，请结束本组并重新开始；已提交进度保留。</div><button class="ghost" data-assessment-action="end">结束本组</button>');return;
    }
    const title=p.testType==='zh_to_en'?'看中文，写英文':p.testType==='choice'?'看英文，选择中文释义':'看英文，写中文释义';
    const answer=p.testType==='zh_to_en'?w.word:w.meaning||'暂无释义';
    let controls='';
    if(p.saved)controls=`<div class="word-test-feedback" role="status">${p.correct?'正确':'错误'} · 已保存</div><div class="task">标准答案：${htmlEscape(answer)}</div><button data-assessment-action="next">${state.session.index+1===state.session.ids.length?'完成本组':'下一题'}</button>`;
    else if(state.pending)controls='<button data-assessment-action="retry">重试保存</button>';
    else{
      controls=p.testType==='choice'?`<div class="word-test-options">${p.options.map(option=>`<button class="secondary word-test-option" data-assessment-choice="${htmlEscape(option.id)}">${htmlEscape(option.meaning)}</button>`).join('')}</div>`:`<label for="wordTestAnswer">${p.testType==='en_to_zh'?'你的中文答案':'你的英文答案'}</label><input id="wordTestAnswer" class="word-test-answer" value="${htmlEscape(p.answer)}" autocomplete="off"${p.revealed?' readonly':''}><div class="row"><button class="secondary" data-assessment-action="${p.testType==='en_to_zh'?'reveal':'answer'}">${p.testType==='en_to_zh'?'提交并显示标准答案':'提交答案'}</button></div>`;
      if(p.revealed)controls+=`<div class="word-test-feedback">标准答案：${htmlEscape(answer)}<p>意思相符或拼写可接受时，请自行判断；不会自动把中文近义答案判错。</p></div><div class="row"><button data-assessment-action="correct">我答对了</button><button class="danger" data-assessment-action="wrong">我答错了</button></div>`;
      controls+=`<label class="word-test-hesitation"><input type="checkbox" id="wordTestHesitated"${p.hesitated?' checked':''}> 刚才犹豫了</label><button class="ghost" data-assessment-action="hint">查看提示${p.usedHint?'（已使用）':''}</button>${p.usedHint?`<div class="muted">提示：${htmlEscape(String(answer).slice(0,Math.max(1,Math.ceil(String(answer).length/3))))}…</div>`:''}`;
    }
    markup('wordTestPanel',`<div class="word-test-question"><p class="word-test-progress">${state.session.kind==='new'?'今日新词':'手动旧词列表'} · ${state.session.index+1} / ${state.session.ids.length} · ${title}</p><div class="word-test-prompt">${htmlEscape(p.testType==='zh_to_en'?w.meaning||'暂无释义':w.word)}</div>${controls}<div class="row word-test-controls"><button class="ghost" data-assessment-action="back"${state.session.index===0?' disabled':''}>上一题</button><button class="ghost" data-assessment-action="skip">跳过</button><button class="ghost" data-assessment-action="end">暂停本组</button></div></div>`);
    for(const button of el('wordTestPanel')?.querySelectorAll?.('button')||[])if(state.busy)button.disabled=true;
  }
  function render(){
    ensureAccount();const metrics=getMetrics();
    if(state.ready&&!state.dates.has(currentDate())&&!state.dateLoading.has(currentDate()))loadDate(currentDate());
    markup('wordAssessmentStatus',metrics.ready?`<div class="word-assessment-totals"><div class="word-assessment-total"><b>${metrics.totalNew}</b><span>今日新词总数</span></div><div class="word-assessment-total"><b>${metrics.completedNew}</b><span>已测新词</span></div><div class="word-assessment-total"><b>${metrics.remainingNew}</b><span>剩余新词</span></div></div><p>旧词已测 ${metrics.completedOld} 个；只测手动加入的列表。${state.session?'本组可继续，已提交进度保留。':''}</p>`:'测验记录同步尚未完整，完成情况暂不可确认。');
    const filter=el('wordFilter')?.value||'unknown';markup('wordCategoryTabs',STATES.map(category=>`<button type="button" class="word-category-tab${filter===category?' active':''}" data-word-category="${category}" aria-pressed="${filter===category}">${LABELS[category]} <span class="word-category-count">${metrics.buckets[category]}</span></button>`).join(''));
    text('wordAssessmentMessage',state.message);for(const id of ['wordStartNew','wordStartOld','wordBatchQueue','wordQueueCategory'])if(el(id))el(id).disabled=state.busy||Boolean(state.pending)||!metrics.ready;
    if(el('wordStartNew'))el('wordStartNew').textContent=state.session?'继续当前测验':'开始今日新词';if(el('wordStartOld'))el('wordStartOld').textContent=`测今日旧词（${candidateIds('old',currentDate()).length}）`;
    renderQuestion();if(state.historyId)renderHistory();
  }
  function percent(value){return value.total?`${value.correct}/${value.total} (${Math.round(value.ratio*100)}%)`:'暂无测验'}
  function renderHistory(){
    const word=wordRows().find(w=>w.id===state.historyId);if(!word){closeHistory();return}
    const attempts=state.attempts.filter(a=>a.word_id===word.id),diagnosis=diagnoseWord(word,attempts,manualFor(word.id));
    text('wordHistoryTitle',`${word.word} · 测验历史`);
    markup('wordHistoryBody',`<p class="word-diagnosis"><strong>${diagnosis.label}</strong> · ${LABELS[diagnosis.state]}</p><p>${diagnosis.recommendation}</p><div class="word-history-stats"><p>英文→中文：${percent(diagnosis.enToZh)}</p><p>中文→英文：${percent(diagnosis.zhToEn)}</p><p>平均反应：${diagnosis.averageSeconds===null?'暂无':`${diagnosis.averageSeconds.toFixed(1)} 秒`}</p><p>最近 ${attempts.length} 次测验；手动分类和重置旧复习进度都保留历史。</p></div>${chronological(attempts).reverse().map(a=>`<div class="word-history-attempt">${htmlEscape(localDate(a.created_at))} · ${typeOf(a)==='en_to_zh'?'英文→中文':typeOf(a)==='zh_to_en'?'中文→英文':'选择释义'} · ${a.correct?'正确':'错误'} · ${(Number(a.response_ms)/1000).toFixed(1)} 秒${a.used_hint?' · 提示':''}${a.hesitated?' · 犹豫':''}${Number(a.response_ms)>=POLICY.slowMs?' · 较慢':''}${a.confused_word_id?' · 混淆':''}</div>`).join('')||'<p class="empty">还没有测验记录。</p>'}`);
  }
  function openHistory(id){if(!wordRows().some(w=>w.id===id))return false;state.historyFocus=document.activeElement;state.historyId=id;el('wordHistoryModal')?.classList.remove('hidden');renderHistory();el('wordHistoryClose')?.focus({preventScroll:true});return true}
  function closeHistory(){state.historyId=null;el('wordHistoryModal')?.classList.add('hidden');state.historyFocus?.focus?.({preventScroll:true});state.historyFocus=null}
  function clear(){
    state.epoch++;state.loadToken++;state.uid=null;state.ready=false;state.attempts=[];state.manual=[];state.dates.clear();state.dateLoading.clear();state.queue=[];state.session=null;state.prompt=null;state.busy=false;state.pending=null;state.message='';state.historyId=null;state.historyFocus=null;el('wordHistoryModal')?.classList.add('hidden');for(const id of ['wordTestPanel','wordCategoryTabs'])markup(id,'');text('wordAssessmentMessage','');
  }
  function init(){
    if(state.initialized)return;state.initialized=true;
    if(el('wordStartNew'))el('wordStartNew').onclick=()=>start('new');if(el('wordStartOld'))el('wordStartOld').onclick=()=>start('old');
    el('wordCategoryTabs')?.addEventListener('click',event=>{const button=event.target.closest?.('[data-word-category]');if(!button)return;if(el('wordFilter'))el('wordFilter').value=button.dataset.wordCategory;if(window.WordManager)window.WordManager.render();render()});
    el('wordTestPanel')?.addEventListener('input',event=>{if(event.target.id==='wordTestAnswer'){captureInput();refresh()}});
    el('wordTestPanel')?.addEventListener('change',()=>{captureInput();refresh()});
    el('wordTestPanel')?.addEventListener('click',event=>{
      const choice=event.target.closest?.('[data-assessment-choice]');if(choice)return submit(null,choice.dataset.assessmentChoice);
      const button=event.target.closest?.('[data-assessment-action]');if(!button||button.disabled)return;const action=button.dataset.assessmentAction;
      if(action==='hint'){if(state.pending||state.busy||state.prompt?.saved)return;captureInput();state.prompt.usedHint=true;render();refresh()}
      else if(action==='answer')return submit();else if(action==='reveal')return reveal();else if(action==='correct')return submit(true);else if(action==='wrong')return submit(false);else if(action==='retry')return persistPending();else if(action==='back')return move(-1);else if(action==='next'||action==='skip')return move(1);else if(action==='end')return end();
    });
    if(el('wordHistoryClose'))el('wordHistoryClose').onclick=closeHistory;
    el('wordHistoryModal')?.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();closeHistory()}else if(event.key==='Tab'){event.preventDefault();el('wordHistoryClose')?.focus({preventScroll:true})}});
    render();
  }
  window.WordAssessment=Object.freeze({...pure,init,load,clear,render,hasUnsavedChanges,statusForWord,getMetrics,loadDate,addOldWords,setManualState,noteLegacyGrade,openHistory,closeHistory,start,end,submit,reveal,move,persistPending,normalizeEnglish});
})();
