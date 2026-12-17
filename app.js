const REVIEW=[1,3,7,15,30,60];
let sb=null,user=null,cache={sessions:[],words:[],mistakes:[],variants:[]},learningSourcesReady=false;
let authMode='login',timer={left:1500,running:false,id:null};
let wordPhotoFile=null,mistakePhotoFile=null,currentMistake=null,deferredInstall=null;

const $=id=>document.getElementById(id);
const rawEditors=new WeakMap();
function setRawEditor(id,text){
  const editor=$(id),raw=String(text??'');
  editor.value=raw;
  // Browsers normalize textarea CRLF for display; keep the untouched source.
  rawEditors.set(editor,{raw,visible:editor.value});
}
function getRawEditor(id){
  const editor=$(id),saved=rawEditors.get(editor);
  return saved&&saved.visible===editor.value?saved.raw:editor.value;
}
function rawTextOffset(raw,visibleOffset){
  let offset=0;
  for(let visible=0;visible<visibleOffset&&offset<raw.length;visible++){
    offset+=raw[offset]==='\r'&&raw[offset+1]==='\n'?2:1;
  }
  return offset;
}
// Remember clipboard text before textarea normalizes line endings. Keep the
// browser's default paste/undo behavior and record only a matching input result.
function registerRawPasteEditor(editor){
  if(!editor)return;
  editor.addEventListener('paste',event=>{
    if(!event.clipboardData)return;
    const raw=getRawEditor(editor.id),start=rawTextOffset(raw,editor.selectionStart),end=rawTextOffset(raw,editor.selectionEnd);
    const pasted=raw.slice(0,start)+event.clipboardData.getData('text/plain')+raw.slice(end);
    const probe=document.createElement('textarea');probe.value=pasted;
    editor.addEventListener('input',()=>{
      if(editor.value===probe.value)rawEditors.set(editor,{raw:pasted,visible:editor.value});
    },{once:true,capture:true});
  });
}
['wrongMethod','correctMethod','errorNote','aiBackfillText','checkinSummary','checkinHistorySummary','mNote','variantAnswer'].forEach(id=>registerRawPasteEditor($(id)));
const localDateKey=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const today=()=>localDateKey(new Date());
const addDays=(ds,n)=>{const d=new Date(ds+'T12:00:00');d.setDate(d.getDate()+n);return localDateKey(d)};
const esc=s=>String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
function toast(msg){const t=$('toast');t.textContent=msg;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2200)}
function setHidden(id,v){$(id).classList.toggle('hidden',v)}
// Share delimiter handling between tags and backfill headers. Only inspect
// syntax outside math; the original source is never rewritten.
function walkTextOutsideMath(source,visit){
  let closing=null;
  for(let i=0;i<source.length;i++){
    const ch=source[i];
    if(ch==='\\'){
      const pair=source.slice(i,i+2);
      if(!closing&&(pair==='\\('||pair==='\\['))closing=pair==='\\('?'\\)':'\\]';
      else if(pair===closing)closing=null;
      i++; // An escaped delimiter or symbol is part of the original text.
      continue;
    }
    if(ch==='$'){
      const delimiter=source[i+1]==='$'?'$$':'$';
      if(!closing)closing=delimiter;
      else if(closing===delimiter)closing=null;
      if(delimiter==='$$')i++;
      continue;
    }
    if(!closing)visit(i,ch);
  }
  return closing;
}
function splitTextTags(text,separators){
  const source=String(text??''),parts=[];
  let start=0;
  walkTextOutsideMath(source,(i,ch)=>{
    if(separators.includes(ch)){parts.push(source.slice(start,i));start=i+1}
  });
  parts.push(source.slice(start));
  return parts.map(part=>part.trim()).filter(Boolean);
}
function parseTags(v){return splitTextTags(v,',，；;\r\n')}
function hasDamagedText(text){
  const source=String(text??'');
  if(source.includes('\uFFFD'))return true;
  for(let i=0;i<source.length;i++){
    const code=source.charCodeAt(i);
    if(code>=0xD800&&code<=0xDBFF){
      const next=source.charCodeAt(i+1);
      if(!(next>=0xDC00&&next<=0xDFFF))return true;
      i++;
    }else if(code>=0xDC00&&code<=0xDFFF)return true;
  }
  return false;
}
function classifyKnowledgeTag(tag){
  const raw=String(tag??''),text=raw.trim();
  let outside='';
  const closing=walkTextOutsideMath(text,(_i,ch)=>{outside+=ch});
  const paragraphIntro=/^(?:[-*•]\s+|\d+[.)、]\s*|[（(]\d+[）)]|第[一二三四五六七八九十\d]+[步行]|首先|然后|因此|所以|我[在把将没误]|应[当该先]|这里|此处|对于[此这本]|最后(?:将|把|根据|代入|求|算|计算)|接着|由此|先(?:把|将|对|用|求|算|检查|比较|根据)|再(?:将|把|计算|代入|求)|需要(?:先|将|把|用|计算|检查)|[将把].*(?:求|代入|处理|计算|转置|比较|化为))/u;
  let reason='';
  if(typeof tag!=='string'||!text)reason='invalid';
  else if(hasDamagedText(text))reason='damaged';
  else if(/错误方式|正确方式|错误位置说明|\|\|\|/u.test(text))reason='field';
  else if(closing)reason='formula';
  else if(/[\r\n。！？!?]/u.test(outside)||paragraphIntro.test(outside.trim()))reason='paragraph';
  else if(Array.from(outside).length>40||Array.from(text).length>260)reason='long';
  return {raw,text,reason};
}
function slug(){return crypto.randomUUID()}

const DRAFT_FORMS={
  timer:['timerSubject','timerTask'],
  words:['bulkWords'],
  mistake:['mSubject','mTags','mReason','mNote'],
  variant:['variantLevel','variantQuestion','variantAnswer']
};
function readFormDraft(group){
  return Object.fromEntries(DRAFT_FORMS[group].map(id=>[id,$(id).value.trim()]));
}
const savedFormDrafts=new Map(Object.keys(DRAFT_FORMS).map(group=>[group,readFormDraft(group)]));
function acknowledgeFormDraft(group,snapshot=readFormDraft(group)){savedFormDrafts.set(group,snapshot)}
let savedDetailDraft=null,pendingDraftSaves=0;
let refreshForUpdate=()=>{};
function detailDraftFromRow(row){
  // Supabase marker columns are real (float32); compare at their stored precision.
  return {id:row.id,wrong_method:row.wrong_method??'',correct_method:row.correct_method??'',error_note:row.error_note??'',marker_x:row.marker_x==null?null:Math.fround(row.marker_x),marker_y:row.marker_y==null?null:Math.fround(row.marker_y)};
}
function readDetailDraft(){
  return {...detailDraftFromRow(currentMistake),wrong_method:getRawEditor('wrongMethod'),correct_method:getRawEditor('correctMethod'),error_note:getRawEditor('errorNote')};
}
function hasUnsavedChanges(){
  if(window.StudyCheckins?.hasUnsavedChanges()||window.LegacyRepair?.hasUnsavedChanges()||window.WordManager?.hasUnsavedChanges()||window.WordAssessment?.hasUnsavedChanges()||window.SchoolSchedule?.hasUnsavedChanges()||pendingWordReviews.size)return true;
  if(timer.running||timer.left!==1500||mistakePhotoFile)return true;
  if(getRawEditor('aiBackfillText').trim())return true;
  if(currentMistake&&savedDetailDraft?.id===currentMistake.id&&JSON.stringify(readDetailDraft())!==JSON.stringify(savedDetailDraft))return true;
  return Object.keys(DRAFT_FORMS).some(group=>JSON.stringify(readFormDraft(group))!==JSON.stringify(savedFormDrafts.get(group)));
}
function guardDraftSave(action){
  return async(...args)=>{
    pendingDraftSaves++;
    try{return await action(...args)}
    finally{pendingDraftSaves--;refreshForUpdate()}
  };
}

window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();deferredInstall=e;setHidden('installBtn',false)});
$('installBtn').onclick=async()=>{if(!deferredInstall)return;deferredInstall.prompt();await deferredInstall.userChoice;deferredInstall=null;setHidden('installBtn',true)};
if('serviceWorker' in navigator){
  const hadController=Boolean(navigator.serviceWorker.controller);
  let reloading=false,updatePending=false;
  refreshForUpdate=()=>{
    if(!updatePending||reloading||pendingDraftSaves||hasUnsavedChanges())return;
    reloading=true;location.reload();
  };
  document.addEventListener('input',()=>queueMicrotask(refreshForUpdate));
  document.addEventListener('change',()=>queueMicrotask(refreshForUpdate));
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(!hadController||reloading)return;
    updatePending=true;
    if(hasUnsavedChanges()||pendingDraftSaves)toast('新版本已就绪，保存当前内容后自动刷新');
    refreshForUpdate();
  });
  window.addEventListener('load',async()=>{
    try{
      const registration=await navigator.serviceWorker.register('./sw.js',{updateViaCache:'none'});
      await registration.update();
    }catch(e){console.error('Service worker update failed',e)}
  });
}

function cloudConfig(input){
  if(!input || typeof input.url !== 'string' || typeof input.key !== 'string') return null;
  const url=input.url.trim().replace(/\/$/,''), key=input.key.trim();
  if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) return null;
  if(!/^sb_publishable_[a-zA-Z0-9_-]{12,}$/.test(key)) return null;
  return {url,key};
}
function connect(url,key){
  sb=supabase.createClient(url,key,{auth:{persistSession:true,autoRefreshToken:true}});
  $('cloudUrlLabel').textContent=url;
  listenAuth();
}
function listenAuth(){
  sb.auth.getSession().then(({data,error})=>{if(error) throw error; return setSession(data.session)}).catch(()=>{$('authMsg').textContent='无法恢复登录，请检查项目配置和网络。'});
  sb.auth.onAuthStateChange((_e,session)=>setSession(session));
}
async function setSession(session){
  const nextUser=session?.user||null;
  if(user?.id!==nextUser?.id){
    window.StudyCheckins?.clear();window.LegacyRepair?.clear();window.WordManager?.clear();window.MathInput?.clear();window.WordAssessment?.clear();window.SchoolSchedule?.clear();
    wordReviewEpoch++;pendingWordReviews.clear();
    cache={sessions:[],words:[],mistakes:[],variants:[]};
    learningSourcesReady=false;
    currentMistake=null;savedDetailDraft=null;
    ['wrongMethod','correctMethod','errorNote','aiBackfillText'].forEach(id=>setRawEditor(id,''));
    ['bulkWords','timerTask','mTags','mNote','variantQuestion','variantAnswer'].forEach(id=>{$(id).value=''});
    Object.keys(DRAFT_FORMS).forEach(group=>acknowledgeFormDraft(group));
    wordPhotoFile=null;mistakePhotoFile=null;
    ['wordPhoto','mistakePhoto'].forEach(id=>{$(id).value=''});
    ['wordPhotoPreview','mistakePreview','detailImage'].forEach(id=>{$(id).src=''});
    $('detailOriginalData').textContent='';$('detailRawData').open=false;
    ['wordPhotoPreview','mistakePreview','shareWordGPT','mistakeModal','variantModal'].forEach(id=>setHidden(id,true));
    $('wordParsePreview').replaceChildren();$('wordInsertError').replaceChildren();
    clearInterval(timer.id);timer={left:1500,running:false,id:null};updateTimer();
    renderSafeMath($('detailSubject'),'');renderSafeMath($('detailReviewInfo'),'');
    renderDetailTags([]);renderAllMathPreviews();drawMarker();
    go('home');renderAll();
  }
  user=nextUser;
  if(user){
    setHidden('authGate',true);setHidden('mainApp',false);setHidden('bottomNav',false);
    $('userEmail').textContent=user.email||'已登录';
    await loadAll();
  }else{
    setHidden('authGate',false);setHidden('mainApp',true);setHidden('bottomNav',true);
  }
}

document.querySelectorAll('.tab').forEach(b=>b.onclick=()=>{
  authMode=b.dataset.auth;document.querySelectorAll('.tab').forEach(x=>x.classList.toggle('active',x===b));
  $('authSubmit').textContent=authMode==='login'?'登录':'注册';
});
$('authSubmit').onclick=async()=>{
  const email=$('email').value.trim(),password=$('password').value;
  $('authMsg').textContent='处理中…';
  try{
    const res=authMode==='login'
      ?await sb.auth.signInWithPassword({email,password})
      :await sb.auth.signUp({email,password});
    $('authMsg').textContent=res.error?res.error.message:(authMode==='signup'?'注册成功。如开启邮箱验证，请先去邮箱确认。':'登录成功');
  }catch{
    $('authMsg').textContent='连接失败，请检查网络、项目地址与公开密钥后重试。';
  }
};
$('signOut').onclick=()=>sb.auth.signOut();
$('reloadCloud').onclick=()=>loadAll();

document.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>go(b.dataset.go));
function go(id){
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  $(id).classList.add('active');
  document.querySelectorAll('.bottom button').forEach(b=>b.classList.toggle('active',b.dataset.go===id));
  scrollTo({top:0,behavior:'smooth'});
}

async function loadAll(){
  if(!user)return;
  const loadingUser=user.id;

  const requests=[
    ...['study_sessions','words','mistakes','variant_attempts'].map(table=>[table,readLearningRows(table,loadingUser)])
  ];

  const results=await Promise.all(requests.map(x=>x[1]));
  if(user?.id!==loadingUser)return;
  const errors=[];

  results.forEach((r,i)=>{
    if(r.error){
      const table=requests[i][0];
      errors.push({
        table,
        message:r.error.message||'unknown error',
        code:r.error.code||'',
        details:r.error.details||'',
        hint:r.error.hint||''
      });
      console.error('Supabase read error',table,r.error);
    }
  });

  cache.sessions=results[0].data||[];
  cache.words=results[1].data||[];
  cache.mistakes=results[2].data||[];
  cache.variants=results[3].data||[];
  learningSourcesReady=results.every(result=>!result.error);
  await Promise.all([window.WordAssessment?.load(),window.SchoolSchedule?.load()]);
  if(user?.id!==loadingUser)return;
  if(window.StudyCheckins)await window.StudyCheckins.load();
  if(user?.id!==loadingUser)return;
  // A successful sync can confirm edits saved elsewhere without touching editors.
  const synced=currentMistake&&cache.mistakes.find(m=>m.id===currentMistake.id);
  if(synced&&!results[2].error&&savedDetailDraft?.id===synced.id)savedDetailDraft=detailDraftFromRow(synced);

  if(errors.length){
    const box=$('syncDiagnostic');
    const content=$('syncDiagnosticContent');
    box.classList.remove('hidden');
    content.innerHTML=errors.map(e=>`
      <div class="task">
        <b>${esc(e.table)}</b><br>
        <span>message: ${esc(e.message)}</span><br>
        ${e.code?`<span>code: ${esc(e.code)}</span><br>`:''}
        ${e.details?`<span>details: ${esc(e.details)}</span><br>`:''}
        ${e.hint?`<span>hint: ${esc(e.hint)}</span>`:''}
      </div>
    `).join('');
    toast(`同步失败：${errors.map(e=>e.table).join('、')}`);
  }else{
    const box=$('syncDiagnostic');
    if(box) box.classList.add('hidden');
  }

  renderAll();
  refreshForUpdate();
}
async function readLearningRows(table,owner){
  const rows=[];
  for(let offset=0;;offset+=1000){
    const result=await sb.from(table).select('*').eq('user_id',owner).order('created_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset+999);
    if(result.error)return result;
    const page=result.data||[];rows.push(...page);
    if(user?.id!==owner)return {data:[],error:null};
    if(page.length<1000)return {data:Array.from(new Map(rows.map(row=>[row.id,row])).values()),error:null};
  }
}
function renderAll(){renderHome();renderWords();renderMistakes();renderStats()}
function renderHome(){
  const t=today(),todayS=cache.sessions.filter(x=>{const date=new Date(x.started_at||x.created_at||'');return !Number.isNaN(date.getTime())&&localDateKey(date)===t});
  $('todayMinutes').textContent=todayS.reduce((a,b)=>a+(b.minutes||0),0);
  $('dueWords').textContent=cache.words.filter(x=>x.next_review<=t).length;
  $('dueMistakes').textContent=cache.mistakes.filter(x=>x.next_review<=t).length;
  const map={};todayS.forEach(x=>map[x.subject]=(map[x.subject]||0)+x.minutes);
  $('todaySubjects').innerHTML=Object.keys(map).length?Object.entries(map).map(([k,v])=>`<div class="task row space"><span>${esc(k)}</span><b>${v} 分钟</b></div>`).join(''):'<div class="empty">今天还没有学习记录。</div>';
  window.StudyCheckins?.render();
  window.SchoolSchedule?.render();
}
function updateTimer(){const m=Math.floor(timer.left/60),s=timer.left%60;$('timerDisplay').textContent=`${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`}
$('timerStart').onclick=()=>{if(timer.running)return;timer.running=true;timer.id=setInterval(()=>{timer.left--;updateTimer();if(timer.left<=0)finishTimer()},1000)};
$('timerPause').onclick=()=>{clearInterval(timer.id);timer.running=false;refreshForUpdate()};
$('timerReset').onclick=()=>{clearInterval(timer.id);timer={left:1500,running:false,id:null};updateTimer();refreshForUpdate()};
async function finishTimer(){
  clearInterval(timer.id);timer.running=false;
  const submitted=readFormDraft('timer');
  const r=await sb.from('study_sessions').insert({user_id:user.id,subject:$('timerSubject').value,task:$('timerTask').value.trim(),minutes:25});
  if(r.error)toast('保存学习记录失败');else{acknowledgeFormDraft('timer',submitted);toast('✅ 已同步 25 分钟')}
  timer.left=1500;updateTimer();await loadAll();
}

// words
let wordReviewEpoch=0;
const pendingWordReviews=new Set();
$('takeWordPhoto').onclick=()=>$('wordPhoto').click();
$('wordPhoto').onchange=e=>{
  wordPhotoFile=e.target.files[0]||null;if(!wordPhotoFile)return;
  $('wordPhotoPreview').src=URL.createObjectURL(wordPhotoFile);setHidden('wordPhotoPreview',false);setHidden('shareWordGPT',false);
};
$('shareWordGPT').onclick=async()=>{
  if(!wordPhotoFile)return;
  const prompt=`请识别这张单词书照片。只提取需要背的英文单词和主要中文释义，忽略音标、例句、页码、词性缩写。
严格每个单词一条，格式只能是：
英文单词 ||| 中文释义
不要序号、不要解释。多个中文义用“；”分隔。`;
  try{
    if(navigator.canShare?.({files:[wordPhotoFile]})) await navigator.share({title:'识别单词书',text:prompt,files:[wordPhotoFile]});
    else{await navigator.clipboard.writeText(prompt);toast('提示已复制，请去 ChatGPT 上传照片')}
  }catch(e){if(e.name!=='AbortError'){await navigator.clipboard.writeText(prompt);toast('提示已复制')}}
};
function splitPairs(text){
  // Keep the original meaning trim/whitespace rules, and match fullwidth
  // separators without rewriting fullwidth symbols elsewhere in the meaning.
  const source=String(text??'').trim();
  for(const separator of ['[|｜]{3}','[|｜]']){
    const word='([A-Za-z][A-Za-z\\-\u0027]{1,45})';
    const rx=new RegExp(word+'\\s*'+separator+'\\s*([\\s\\S]*?)(?=(?:\\s+|\\n)'+word+'\\s*'+separator+'|$)','g');
    const rows=Array.from(source.matchAll(rx),m=>({word:m[1].trim(),meaning:m[2].trim().replace(/\s+/g,' ')}));
    if(rows.length)return rows;
  }
  return [];
}
$('parseWords').onclick=()=>{
  const source=$('bulkWords').value,rows=splitPairs(source);
  $('wordParsePreview').innerHTML=rows.length
    ?`<div class="row space topgap"><b>识别 ${rows.length} 个</b><button id="saveParsedWords" class="small">加入词库</button></div>`+
      rows.slice(0,150).map(r=>`<div class="task"><b>${esc(r.word)}</b><div class="muted">${esc(r.meaning)}</div></div>`).join('')
    :'<div class="empty">没解析成功。请确认格式是 word ||| 中文释义。</div>';
  if(rows.length)$('saveParsedWords').onclick=guardDraftSave(()=>saveWords(rows,source));
};
async function saveWords(rows,source=$('bulkWords').value){
  if(window.WordManager)return window.WordManager.importWords(rows,source);
  const submitted={bulkWords:source.trim()};
  $('wordInsertError').innerHTML='';

  const seen=new Set(cache.words.map(x=>(x.word||'').trim().toLowerCase()));
  const cleaned=[];
  let skippedLocal=0;

  for(const x of rows){
    const word=(x.word||'').trim();
    const meaning=(x.meaning||'').trim();
    if(!word) continue;
    const key=word.toLowerCase();
    if(seen.has(key)){skippedLocal++;continue}
    seen.add(key);
    cleaned.push({user_id:user.id,word,meaning,next_review:today()});
  }

  if(!cleaned.length){
    acknowledgeFormDraft('words',submitted);
    toast(`没有新增单词，跳过重复 ${skippedLocal} 个`);
    return;
  }

  let added=0, skippedDb=0, failed=[];
  for(const item of cleaned){
    const r=await sb.from('words').insert(item);
    if(!r.error){
      added++;
      continue;
    }
    if(r.error.code==='23505'){
      skippedDb++;
      continue;
    }
    failed.push({
      word:item.word,
      message:r.error.message||'unknown',
      code:r.error.code||''
    });
  }

  const skipped=skippedLocal+skippedDb;

  if(failed.length){
    $('wordInsertError').innerHTML=`
      <div class="task">
        <b>部分单词写入失败</b><br>
        <span>新增：${added} 个；跳过重复：${skipped} 个；失败：${failed.length} 个</span><br>
        ${failed.slice(0,10).map(e=>`<span>${esc(e.word)}：${esc(e.message)} ${e.code?`(${esc(e.code)})`:''}</span><br>`).join('')}
      </div>`;
    toast(`新增 ${added}，跳过重复 ${skipped}，失败 ${failed.length}`);
  }else{
    toast(`✅ 新增 ${added} 个，跳过重复 ${skipped} 个`);
    $('wordInsertError').innerHTML='';
  }

  if(!failed.length){
    if(readFormDraft('words').bulkWords===submitted.bulkWords){$('bulkWords').value='';$('wordParsePreview').innerHTML=''}
    acknowledgeFormDraft('words',{bulkWords:''});
  }
  await loadAll();
}
async function gradeWord(id,grade){
  const owner=user?.id,epoch=wordReviewEpoch;
  const w=cache.words.find(x=>x.id===id&&x.user_id===owner);if(!w||pendingWordReviews.has(id))return;
  pendingWordReviews.add(id);
  let stage=w.stage||0,next;
  if(grade==='know'){stage=Math.min(stage+1,REVIEW.length-1);next=addDays(today(),REVIEW[stage])}
  else if(grade==='fuzzy')next=addDays(today(),Math.max(1,Math.ceil(REVIEW[stage]/2)));
  else{stage=Math.max(0,stage-1);next=addDays(today(),1)}
  try{
    const r=await sb.from('words').update({stage,next_review:next,reviews:(w.reviews||0)+1,last_grade:grade}).eq('id',id).eq('user_id',owner).eq('word',w.word).eq('stage',w.stage||0).eq('reviews',w.reviews||0).eq('next_review',w.next_review).select('*');
    if(user?.id!==owner||wordReviewEpoch!==epoch)return;
    if(r.error)toast('单词复习保存失败，请重试');
    else if(r.data?.length!==1){toast('单词已变更或删除，请同步后重新复习');await loadAll()}
    else{
      if(window.WordAssessment&&grade!=='know'){
        try{await window.WordAssessment.noteLegacyGrade(id,grade)}catch(error){toast('复习已保存，分类暂未同步，请稍后重试')}
      }
      if(user?.id===owner&&wordReviewEpoch===epoch)await loadAll();
    }
  }catch(error){if(user?.id===owner&&wordReviewEpoch===epoch)toast('单词复习保存失败，请重试')}
  finally{if(wordReviewEpoch===epoch){pendingWordReviews.delete(id);refreshForUpdate()}}
}
function renderWords(){
  const due=cache.words.filter(x=>x.next_review<=today());
  $('wordDuePill').textContent=`${due.length} 个`;$('wordCount').textContent=`${cache.words.length} 个`;
  if(due.length){const w=due[0];renderMathMarkup($('wordReview'),`<div class="word">${esc(w.word)}</div><details><summary>显示释义</summary><div class="task">${esc(w.meaning)}</div></details><div class="row topgap"><button class="danger" onclick="gradeWord('${w.id}','no')">不认识</button><button class="secondary" onclick="gradeWord('${w.id}','fuzzy')">模糊</button><button onclick="gradeWord('${w.id}','know')">认识</button></div>`)}
  else $('wordReview').innerHTML='<div class="empty">今天没有到期单词。</div>';
  if(window.WordManager)window.WordManager.render();
  else $('wordList').innerHTML=cache.words.length?cache.words.map(w=>`<div class="task row space"><div><b>${esc(w.word)}</b><div class="muted">${esc(w.meaning||'')} · 下次 ${esc(w.next_review)}</div></div></div>`).join(''):'<div class="empty">还没有单词。</div>';
  window.WordAssessment?.render();
}
window.gradeWord=gradeWord;

// mistakes
function openMistake(){window.MathInput?.clear('mNote');window.MathInput?.schedulePreview('mNote');setHidden('mistakeModal',false)}
function closeMistake(){
  setHidden('mistakeModal',true);
  $('mistakePreview').classList.add('hidden');
  $('mistakePhoto').value='';
  $('compressInfo').textContent='';
  mistakePhotoFile=null;
  refreshForUpdate();
}
$('quickMistake').onclick=openMistake;$('newMistake').onclick=openMistake;$('closeMistake').onclick=closeMistake;
$('mistakePhoto').onchange=e=>{
  mistakePhotoFile=e.target.files[0]||null;
  $('compressInfo').textContent='';
  if(mistakePhotoFile){
    $('mistakePreview').src=URL.createObjectURL(mistakePhotoFile);
    setHidden('mistakePreview',false);
    $('compressInfo').textContent=`原图大小：${formatBytes(mistakePhotoFile.size)}，保存时会自动压缩。`;
  }
};


function formatBytes(bytes){
  if(bytes<1024) return `${bytes} B`;
  if(bytes<1024*1024) return `${(bytes/1024).toFixed(1)} KB`;
  return `${(bytes/1024/1024).toFixed(2)} MB`;
}

async function compressImage(file, maxSide=1600, quality=0.82){
  return new Promise((resolve,reject)=>{
    const img=new Image();
    const url=URL.createObjectURL(file);
    img.onload=()=>{
      try{
        let w=img.naturalWidth||img.width, h=img.naturalHeight||img.height;
        const scale=Math.min(1, maxSide/Math.max(w,h));
        const nw=Math.max(1,Math.round(w*scale));
        const nh=Math.max(1,Math.round(h*scale));
        const canvas=document.createElement('canvas');
        canvas.width=nw; canvas.height=nh;
        const ctx=canvas.getContext('2d',{alpha:false});
        ctx.fillStyle='#fff';
        ctx.fillRect(0,0,nw,nh);
        ctx.drawImage(img,0,0,nw,nh);

        const finish=(blob)=>{
          URL.revokeObjectURL(url);
          if(!blob){resolve({file,compressed:false});return}
          // If compression is not useful, keep original.
          if(blob.size >= file.size*0.95){
            resolve({file,compressed:false});
            return;
          }
          const out=new File(
            [blob],
            (file.name.replace(/\.[^.]+$/,'')||'mistake')+'.webp',
            {type:'image/webp',lastModified:Date.now()}
          );
          resolve({file:out,compressed:true});
        };

        if(canvas.toBlob){
          canvas.toBlob(finish,'image/webp',quality);
        }else{
          resolve({file,compressed:false});
        }
      }catch(err){
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror=()=>{
      URL.revokeObjectURL(url);
      resolve({file,compressed:false});
    };
    img.src=url;
  });
}

async function saveMistakeCloud(openGPT=false){
  if(!mistakePhotoFile){toast('请先拍题目');return}
  const validText=()=>{
    if(['mSubject','mTags','mReason','mNote'].some(id=>hasDamagedText($(id).value))){
      toast('输入含疑似损坏字符，请核对或重新粘贴');return false;
    }
    if(parseTags($('mTags').value).some(tag=>classifyKnowledgeTag(tag).reason)){
      toast('知识点仅填写短概念，长说明请放入备注或分析字段');return false;
    }
    return true;
  };
  if(!validText())return;

  const originalFile=mistakePhotoFile;
  $('compressInfo').textContent=`正在压缩：${formatBytes(originalFile.size)}…`;

  let processed=originalFile, compressed=false;
  try{
    const result=await compressImage(originalFile,1600,0.82);
    processed=result.file;
    compressed=result.compressed;
  }catch(e){
    console.error('compress failed',e);
    processed=originalFile;
  }

  $('compressInfo').textContent=compressed
    ? `已压缩：${formatBytes(originalFile.size)} → ${formatBytes(processed.size)}`
    : `无需压缩：${formatBytes(originalFile.size)}（将直接上传）`;

  const id=slug();
  let ext='jpg';
  if(processed.type==='image/webp') ext='webp';
  else if(processed.type==='image/png') ext='png';
  else if(processed.type==='image/jpeg') ext='jpg';
  const path=`${user.id}/${id}.${ext}`;

  toast('正在上传错题…');
  const up=await sb.storage.from('mistake-images').upload(path,processed,{
    upsert:false,
    contentType:processed.type||undefined,
    cacheControl:'3600'
  });

  if(up.error){
    console.error(up.error);
    toast('图片上传失败');
    $('compressInfo').textContent+=' · 上传失败，请重试';
    return;
  }

  // Fields can change while the image is uploading. Keep those edits and avoid
  // inserting a newly invalid tag; remove only this request's uploaded image.
  if(!validText()){await sb.storage.from('mistake-images').remove([path]);return}
  const submitted=readFormDraft('mistake');
  const item={
    id,
    user_id:user.id,
    subject:$('mSubject').value,
    image_path:path,
    tags:parseTags($('mTags').value),
    reason:$('mReason').value,
    note:getRawEditor('mNote').trim(),
    next_review:addDays(today(),1)
  };

  const ins=await sb.from('mistakes').insert(item).select('*').single();
  if(ins.error || !ins.data){
    console.error('mistake insert failed',ins.error);
    await sb.storage.from('mistake-images').remove([path]);
    toast('错题记录保存失败');
    $('compressInfo').textContent+=' · 数据保存失败，请重试';
    return;
  }

  const savedRow=ins.data;
  acknowledgeFormDraft('mistake',submitted);
  const shareFile=originalFile;
  const prompt=mistakePrompt(savedRow);

  // 先立即加入本地缓存，避免“已保存但列表暂时为空”
  cache.mistakes=[savedRow,...cache.mistakes.filter(x=>x.id!==savedRow.id)];
  renderMistakes();
  renderHome();
  renderStats();

  if(mistakePhotoFile===originalFile&&JSON.stringify(readFormDraft('mistake'))===JSON.stringify(submitted))closeMistake();
  toast(compressed
    ? `✅ 已保存，图片 ${formatBytes(originalFile.size)} → ${formatBytes(processed.size)}`
    : '✅ 已保存到云端');

  // 再从云端完整同步一次
  await loadAll();

  if(openGPT){
    try{
      // Share the original photo to ChatGPT for best readability.
      if(navigator.canShare?.({files:[shareFile]})){
        await navigator.share({title:'错题分析',text:prompt,files:[shareFile]});
      }else{
        await navigator.clipboard.writeText(prompt);
        toast('分析提示已复制，请去 ChatGPT 上传题图');
      }
    }catch(e){
      if(e.name!=='AbortError'){
        await navigator.clipboard.writeText(prompt);
        toast('分析提示已复制');
      }
    }
  }
}
$('saveMistake').onclick=guardDraftSave(()=>saveMistakeCloud(false));$('saveAndGPT').onclick=guardDraftSave(()=>saveMistakeCloud(true));
function mistakePrompt(m){
 return `请按分步辅导模式分析这道错题。
科目：${m.subject}
我暂时标记的知识点：${(m.tags||[]).join('、')||'未填写'}
我认为的错误原因：${m.reason}
备注：${m.note||'无'}

要求：
1. 先判断真正知识点，不直接给最终答案；
2. 根据我的回答逐步提示；
3. 做完后分析真正错因；
4. 最后给3道递进变式题，但先只给题目；
5. 如果变式题做对，不进入错题本；只有做错或明显依赖提示的题再纳入。`;
}
async function signedImage(path){
  const r=await sb.storage.from('mistake-images').createSignedUrl(path,3600);
  return r.data?.signedUrl||'';
}

// Raw text only lives in data/editor values. MathJax only touches display nodes.
// Coalesce rapid edits and serialize clear -> replace -> typeset across all regions.
let mathQueue=Promise.resolve();
const pendingMath=new Map();
function writeMathDisplay(target,content){
  if(content.html!==undefined)target.innerHTML=content.html; // App markup, escaped at each interpolation.
  else target.textContent=content.text;
}
function flushMathQueue(){
  mathQueue=mathQueue.then(async()=>{
    const mj=window.MathJax;
    if(!mj?.typesetPromise)return; // Keep pending regions for the ready event.
    try{await mj.startup?.promise}
    catch(e){
      pendingMath.forEach((content,target)=>writeMathDisplay(target,content));
      pendingMath.clear();
      console.warn('MathJax startup failed; original text remains visible',e);
      return;
    }
    while(pendingMath.size){
      const entries=Array.from(pendingMath).filter(([target])=>target.isConnected!==false);
      pendingMath.clear();
      if(!entries.length)return;
      const targets=entries.map(([target])=>target);
      try{
        mj.typesetClear?.(targets);
        entries.forEach(([target,content])=>writeMathDisplay(target,content));
        await mj.typesetPromise(targets);
      }
      catch(e){
        try{mj.typesetClear?.(targets)}catch{} // A cleanup error must not hide the raw display.
        entries.forEach(([target,content])=>writeMathDisplay(target,content));
        console.warn('MathJax preview failed; original text remains visible',e);
      }
    }
  }).catch(e=>console.warn('MathJax unavailable; original text remains visible',e));
  return mathQueue;
}
function queueMathDisplay(target,content){
  if(!target)return;
  pendingMath.set(target,content);
  if(!window.MathJax?.typesetPromise)writeMathDisplay(target,content);
  flushMathQueue();
}
function renderSafeMath(target,text){queueMathDisplay(target,{text:String(text??'')})}
function renderMathMarkup(target,html){queueMathDisplay(target,{html})}
function renderMathPreview(sourceId,targetId){
  const src=$(sourceId);
  if(src)renderSafeMath($(targetId),getRawEditor(sourceId));
}

function renderAllMathPreviews(){
  renderMathPreview('wrongMethod','wrongMethodPreview');
  renderMathPreview('correctMethod','correctMethodPreview');
  renderMathPreview('errorNote','errorNotePreview');
  renderDetailTextNotice();
}
window.addEventListener('mathjax-ready',()=>{renderAllMathPreviews();flushMathQueue()});

function renderDetailTags(tags){
  const classified=(Array.isArray(tags)?tags:[]).map(classifyKnowledgeTag);
  const normal=classified.filter(tag=>!tag.reason),legacy=classified.filter(tag=>tag.reason);
  renderMathMarkup($('detailTags'),normal.map(tag=>`<span class="tag">${esc(tag.text)}</span>`).join('')||'<span class="muted">未填写可扫描的知识点</span>');
  $('detailTagNotice').textContent=legacy.length?`检测到旧版异常标签（${legacy.length} 条），原文已保留，可后续修复。`:'';
  setHidden('detailTagNotice',!legacy.length);
  setHidden('detailTagLegacy',!legacy.length);
  renderMathMarkup($('detailTagLegacyContent'),legacy.map(tag=>`<div>${esc(tag.raw)}</div>`).join(''));
}
function renderDetailTextNotice(){
  const sources=[...(currentMistake?.tags||[]),...['wrongMethod','correctMethod','errorNote','aiBackfillText'].map(getRawEditor)];
  const damaged=sources.some(hasDamagedText);
  $('detailTextNotice').textContent=damaged?'原文中检测到疑似损坏字符，已保留原文，请核对来源或重新粘贴。':'';
  setHidden('detailTextNotice',!damaged);
}
function renderDetailStatus(){
  const m=currentMistake;if(!m)return;
  const due=m.next_review&&m.next_review<=today();
  $('detailStatus').textContent=!m.next_review?'未安排复习':due?'到期复习':'待复习';
  $('detailStatus').dataset.state=due?'due':'pending';
  renderSafeMath($('detailReviewInfo'),`已复习 ${m.reviews||0} 次 · 下次 ${m.next_review||'未设置'}\n错因：${m.reason||'未填写'}${m.note?'\n备注：'+m.note:''}`);
}

async function openDetail(id){
  currentMistake=cache.mistakes.find(x=>x.id===id);if(!currentMistake)return;
  $('detailTagLegacy').open=false;
  renderSafeMath($('detailSubject'),currentMistake.subject||'未分类');
  renderDetailTags(currentMistake.tags);
  setRawEditor('wrongMethod',currentMistake.wrong_method);
  setRawEditor('correctMethod',currentMistake.correct_method);
  setRawEditor('errorNote',currentMistake.error_note);
  for(const field of ['wrongMethod','correctMethod','errorNote'])window.MathInput?.clear(field);
  savedDetailDraft=detailDraftFromRow(currentMistake);
  window.LegacyRepair?.render(currentMistake);
  renderDetailStatus();
  const opened=currentMistake;
  $('detailImage').src='';
  drawMarker();
  setRawEditor('aiBackfillText','');
  renderVariants();
  go('mistakeDetail');
  renderAllMathPreviews();
  const image=await signedImage(opened.image_path);
  if(currentMistake?.id===opened.id)$('detailImage').src=image;
}
function drawMarker(){
  const x=currentMistake?.marker_x,y=currentMistake?.marker_y,m=$('errorMarker');
  if(x==null||y==null){m.classList.add('hidden');return}
  m.style.left=`${x*100}%`;m.style.top=`${y*100}%`;m.classList.remove('hidden');
}
$('imageWrap').onclick=e=>{
  if(!currentMistake)return;
  const r=$('detailImage').getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)return;
  currentMistake.marker_x=(e.clientX-r.left)/r.width;currentMistake.marker_y=(e.clientY-r.top)/r.height;drawMarker();
  refreshForUpdate();
};
$('saveDetail').onclick=guardDraftSave(async()=>{
  if(!currentMistake)return;
  const opened=currentMistake;
  const patch={wrong_method:getRawEditor('wrongMethod'),correct_method:getRawEditor('correctMethod'),error_note:getRawEditor('errorNote'),marker_x:opened.marker_x??null,marker_y:opened.marker_y??null};
  if(['wrong_method','correct_method','error_note'].some(key=>patch[key]!==String(opened[key]??'')&&hasDamagedText(patch[key]))){
    renderDetailTextNotice();toast('输入含疑似损坏字符，请核对或重新粘贴后保存');return;
  }
  const r=await sb.from('mistakes').update(patch).eq('id',opened.id);
  if(r.error)toast('保存失败');else{
    if(currentMistake?.id===opened.id){
      const marker={marker_x:currentMistake.marker_x??null,marker_y:currentMistake.marker_y??null};
      savedDetailDraft=detailDraftFromRow({...currentMistake,...patch});
      currentMistake={...currentMistake,...patch,...marker};
    }
    toast('✅ 分析已同步');await loadAll();
  }
});
$('detailGPT').onclick=async()=>{
  if(!currentMistake)return;
  const p=mistakePrompt(currentMistake)+`\n\n当前详情记录：\n错误方式：${getRawEditor('wrongMethod')||'未填写'}\n正确方式：${getRawEditor('correctMethod')||'未填写'}\n错误位置说明：${getRawEditor('errorNote')||'未填写'}`;
  await navigator.clipboard.writeText(p);toast('分析提示已复制；请把题图一起发给 ChatGPT');
};
async function gradeMistake(id,grade){
  const m=cache.mistakes.find(x=>x.id===id);if(!m)return;let stage=m.stage||0,next;
  if(grade==='good'){stage=Math.min(stage+1,REVIEW.length-1);next=addDays(today(),REVIEW[stage])}
  else if(grade==='hard')next=addDays(today(),Math.max(1,Math.ceil(REVIEW[stage]/2)));
  else{stage=Math.max(0,stage-1);next=addDays(today(),1)}
  await sb.from('mistakes').update({stage,next_review:next,reviews:(m.reviews||0)+1,last_grade:grade}).eq('id',id);await loadAll();
}
function renderMistakes(){
  const safeMistakes=Array.isArray(cache.mistakes)?cache.mistakes:[];
  const due=safeMistakes.filter(x=>x.next_review && x.next_review<=today());

  $('mistakeDuePill').textContent=`${due.length} 道`;
  if($('mistakeCloudCount')) $('mistakeCloudCount').textContent=`云端读取：${safeMistakes.length} 道`;

  $('mistakeList').innerHTML=safeMistakes.length
    ?safeMistakes.slice(0,80).map(m=>{
      const tags=Array.isArray(m.tags)?m.tags:[];
      const subject=m.subject||'未分类';
      const reason=m.reason||'未填写';
      const next=m.next_review||'未设置';
      return `<div class="task">
        <div class="row space">
          <div>
            <span class="pill">${esc(subject)}</span>
            ${tags.map(t=>`<span class="tag">${esc(t)}</span>`).join(' ')}
          </div>
          <button class="ghost small" onclick="openDetail('${m.id}')">打开详情</button>
        </div>
        <div class="muted topgap">错因：${esc(reason)} · 下次 ${esc(next)}</div>
      </div>`;
    }).join('')
    :'<div class="empty">还没有错题。</div>';

  if(due.length){
    const m=due[0];
    const tags=Array.isArray(m.tags)?m.tags:[];
    $('mistakeReview').innerHTML=`<div><span class="pill">${esc(m.subject||'未分类')}</span></div>
      <div class="topgap">${tags.map(t=>`<span class="tag">${esc(t)}</span>`).join(' ')}</div>
      <div class="hint">先回忆做法，再打开详情页看原题。</div>
      <div class="row topgap">
        <button class="danger" onclick="gradeMistake('${m.id}','again')">不会</button>
        <button class="secondary" onclick="gradeMistake('${m.id}','hard')">勉强会</button>
        <button onclick="gradeMistake('${m.id}','good')">会了</button>
      </div>`;
  }else{
    $('mistakeReview').innerHTML='<div class="empty">今天没有到期错题。</div>';
  }
}
window.openDetail=openDetail;window.gradeMistake=gradeMistake;


function fieldBody(source,start,nextHeader){
  let end=nextHeader??source.length;
  // Only the single line break separating two format headers is syntax.
  // All body whitespace, CRLFs, backslashes and Unicode stay untouched.
  if(nextHeader!==undefined&&source[end-1]==='\n'){
    end--;
    if(source[end-1]==='\r')end--;
  }
  return source.slice(start,end);
}
function parseBackfill(text){
  const source=String(text??'');
  const outside=new Set();
  walkTextOutsideMath(source,i=>outside.add(i));
  // Quoted field examples are body text. Recognize complete headings only
  // outside formulas/quotes, after whitespace or an explicit ||| separator.
  const usable=new Set(),quotes={'“':'”','‘':'’','「':'」','『':'』','"':'"',"'":"'"};
  let quoteEnd=-1;
  for(const i of outside){
    if(i<=quoteEnd)continue;
    const close=quotes[source[i]];
    if(close&&!(source[i]==="'"&&/[\p{L}\p{N}_]/u.test(source[i-1]||''))){
      let end=source.indexOf(close,i+1);
      while(end>=0&&!outside.has(end))end=source.indexOf(close,end+1);
      if(end>=0){quoteEnd=end;continue}
    }
    usable.add(i);
  }
  const headers=Array.from(source.matchAll(/(知识点|错误方式|正确方式|错误位置说明)\s*\|\|\|[ ]?/g))
    .filter(match=>{
      const syntaxEnd=match.index+match[0].trimEnd().length;
      for(let i=match.index;i<syntaxEnd;i++)if(!usable.has(i))return false;
      let preceding=match.index;
      while(preceding>0&&/\s/u.test(source[preceding-1]))preceding--;
      const separator=source.slice(preceding-3,preceding)==='|||'&&[preceding-3,preceding-2,preceding-1].every(i=>usable.has(i));
      return separator||match.index===0||/[\s.。；;！？!?…]/u.test(source[match.index-1]);
    })
    .map(match=>{
      const lineStart=source.lastIndexOf('\n',match.index-1)+1;
      let preceding=match.index;
      while(preceding>0&&/\s/u.test(source[preceding-1]))preceding--;
      const separator=source.slice(preceding-3,preceding)==='|||'&&[preceding-3,preceding-2,preceding-1].every(i=>usable.has(i));
      const index=separator?preceding-3:/^[^\S\r\n]*$/.test(source.slice(lineStart,match.index))?lineStart:match.index;
      return {name:match[1],index,bodyStart:match.index+match[0].length};
    });
  const out={};
  for(let i=0;i<headers.length;i++){
    const m=headers[i];
    if(Object.hasOwn(out,m.name))return {}; // Never silently overwrite a repeated section.
    out[m.name]=fieldBody(source,m.bodyStart,headers[i+1]?.index);
  }
  return out;
}

// MathInput handles delayed preview rendering when installed. Keep immediate
// rendering as a fallback so editing still works without the optional toolbar.
['wrongMethod','correctMethod','errorNote'].forEach(id=>$(id)?.addEventListener('input',()=>{
  if(window.MathInput)renderDetailTextNotice();else renderAllMathPreviews();
}));
$('aiBackfillText').addEventListener('input',renderDetailTextNotice);

$('copyBackfillPrompt').onclick=async()=>{
  if(!currentMistake)return;
  const p=`请继续分析这道错题。最后仅输出以下4个字段，方便我回填学习OS。字段正文可包含多行推导和公式；每个字段的标签从新行开始，不重复标签，不添加代码围栏或其他字段。
所有数学公式使用 $...$（行内）或 $$...$$（独立公式）的 LaTeX；中文、希腊字母、上下标和 Unicode 数学符号可原样保留。

知识点 ||| 仅写短概念，用“；”分隔；可包含简短公式，不混入分析正文
错误方式 ||| 概括我具体哪里做错、怎么错
正确方式 ||| 概括正确的关键思路，不要写冗长完整答案
错误位置说明 ||| 指出错误发生在第几步/哪个式子/哪个判断`;
  await navigator.clipboard.writeText(p);
  toast('回填格式提示已复制');
};

$('applyAIBackfill').onclick=guardDraftSave(async()=>{
  if(!currentMistake)return;
  const opened=currentMistake,backfill=getRawEditor('aiBackfillText');
  if(hasDamagedText(backfill)){renderDetailTextNotice();toast('回填含疑似损坏字符，请核对或重新粘贴');return}
  const r=parseBackfill(backfill);
  if(!Object.keys(r).length){toast('请检查字段格式，每个标签只出现一次');return}
  const tags=Object.hasOwn(r,'知识点')?splitTextTags(r['知识点'],'；;\r\n'):opened.tags||[];
  if(Object.hasOwn(r,'知识点')&&tags.some(tag=>classifyKnowledgeTag(tag).reason)){
    toast('知识点混入长正文或异常内容，请放到对应分析字段后重试');return;
  }
  const patch={
    tags,
    wrong_method:Object.hasOwn(r,'错误方式')?r['错误方式']:getRawEditor('wrongMethod'),
    correct_method:Object.hasOwn(r,'正确方式')?r['正确方式']:getRawEditor('correctMethod'),
    error_note:Object.hasOwn(r,'错误位置说明')?r['错误位置说明']:getRawEditor('errorNote')
  };
  if(['wrong_method','correct_method','error_note'].some(key=>patch[key]!==String(opened[key]??'')&&hasDamagedText(patch[key]))){
    renderDetailTextNotice();toast('分析输入含疑似损坏字符，请核对后回填');return;
  }
  if(Object.hasOwn(r,'知识点')){
    renderDetailTags(tags);
  }
  if(Object.hasOwn(r,'错误方式')) setRawEditor('wrongMethod',r['错误方式']);
  if(Object.hasOwn(r,'正确方式')) setRawEditor('correctMethod',r['正确方式']);
  if(Object.hasOwn(r,'错误位置说明')) setRawEditor('errorNote',r['错误位置说明']);
  renderAllMathPreviews();

  const up=await sb.from('mistakes').update(patch).eq('id',opened.id);
  if(up.error){console.error(up.error);toast('回填保存失败');return}
  if(currentMistake?.id===opened.id){
    currentMistake={...currentMistake,...patch};
    window.LegacyRepair?.render(currentMistake);
    savedDetailDraft={...savedDetailDraft,wrong_method:patch.wrong_method,correct_method:patch.correct_method,error_note:patch.error_note};
    if(getRawEditor('aiBackfillText')===backfill)setRawEditor('aiBackfillText','');
    renderDetailTextNotice();
  }
  toast('✅ AI 分析已回填并同步');
  await loadAll();
});

function variantsForCurrent(){
  if(!currentMistake)return [];
  return (cache.variants||[]).filter(v=>v.source_mistake_id===currentMistake.id);
}

function renderVariants(){
  const box=$('variantList');
  if(!box)return;
  const arr=variantsForCurrent();
  if(!arr.length){
    renderMathMarkup(box,'<div class="empty">还没有变式训练。</div>');
    return;
  }
  renderMathMarkup(box,arr.map(v=>{
    const status=v.result==='correct'?'✅ 做对':v.result==='assisted'?'🟡 依赖提示':v.result==='wrong'?'❌ 做错':'⏳ 未评';
    const canPromote=(v.result==='wrong'||v.result==='assisted')&&!v.promoted_mistake_id;
    return `<div class="task">
      <div class="row space">
        <b>Level ${esc(v.level)}</b><span class="pill"><span class="variant-status-label">状态</span> ${status}</span>
      </div>
      <div class="topgap">${esc(v.question)}</div>
      ${v.answer?`<div class="muted topgap">我的作答：${esc(v.answer)}</div>`:''}
      <div class="row topgap">
        <button class="good small" onclick="gradeVariant('${v.id}','correct')">做对</button>
        <button class="secondary small" onclick="gradeVariant('${v.id}','assisted')">依赖提示</button>
        <button class="danger small" onclick="gradeVariant('${v.id}','wrong')">做错</button>
        ${canPromote?`<button class="small" onclick="promoteVariant('${v.id}')">加入错题本</button>`:''}
        ${v.promoted_mistake_id?'<span class="tag">已纳入错题本</span>':''}
      </div>
    </div>`;
  }).join(''));
}

$('newVariant').onclick=()=>{window.MathInput?.clear('variantAnswer');window.MathInput?.schedulePreview('variantAnswer');setHidden('variantModal',false)};
$('closeVariant').onclick=()=>setHidden('variantModal',true);

$('saveVariant').onclick=guardDraftSave(async()=>{
  if(!currentMistake)return;
  const submitted=readFormDraft('variant');
  const question=$('variantQuestion').value.trim();
  if(!question){toast('先填写变式题');return}
  const payload={
    user_id:user.id,
    source_mistake_id:currentMistake.id,
    level:Number($('variantLevel').value),
    question,
    answer:getRawEditor('variantAnswer').trim()||null
  };
  const r=await sb.from('variant_attempts').insert(payload).select('*').single();
  if(r.error){console.error(r.error);toast('保存变式失败');return}
  cache.variants=[r.data,...cache.variants];
  const unchanged=JSON.stringify(readFormDraft('variant'))===JSON.stringify(submitted);
  if(unchanged){$('variantQuestion').value='';$('variantAnswer').value='';window.MathInput?.clear('variantAnswer');setHidden('variantModal',true)}
  acknowledgeFormDraft('variant',{...submitted,variantQuestion:'',variantAnswer:''});
  renderVariants();
  toast('变式训练已保存');
});

async function gradeVariant(id,result){
  const v=cache.variants.find(x=>x.id===id);if(!v)return;
  const r=await sb.from('variant_attempts').update({result}).eq('id',id).select('*').single();
  if(r.error){console.error(r.error);toast('记录结果失败');return}
  cache.variants=cache.variants.map(x=>x.id===id?r.data:x);
  renderVariants();
  if(window.StudyCheckins){await window.StudyCheckins.load();window.StudyCheckins.render()}
}
window.gradeVariant=gradeVariant;

async function promoteVariant(id){
  const v=cache.variants.find(x=>x.id===id);if(!v||!currentMistake)return;
  if(v.result!=='wrong'&&v.result!=='assisted'){toast('做对的变式不进入错题本');return}
  const newId=slug();
  const payload={
    id:newId,
    user_id:user.id,
    subject:currentMistake.subject,
    image_path:currentMistake.image_path,
    tags:currentMistake.tags||[],
    reason:v.result==='wrong'?'变式题做错':'变式题依赖提示',
    note:`来源：原错题 ${currentMistake.id}；Level ${v.level}；题目：${v.question}`,
    next_review:addDays(today(),1),
    source_mistake_id:currentMistake.id,
    is_variant:true,
    variant_level:v.level
  };
  const ins=await sb.from('mistakes').insert(payload).select('*').single();
  if(ins.error){console.error(ins.error);toast('加入错题本失败');return}
  await sb.from('variant_attempts').update({promoted_mistake_id:ins.data.id}).eq('id',id);
  toast('✅ 已纳入错题本并关联原题');
  await loadAll();
  currentMistake=cache.mistakes.find(x=>x.id===currentMistake.id)||currentMistake;
  renderVariants();
}
window.promoteVariant=promoteVariant;

function renderStats(){
  const by={};cache.sessions.forEach(s=>by[s.subject]=(by[s.subject]||0)+(s.minutes||0));
  const tags={};cache.mistakes.forEach(m=>(m.tags||[]).forEach(t=>tags[t]=(tags[t]||0)+1));
  $('statsArea').innerHTML=`<div class="kpis"><div class="kpi"><b>${cache.sessions.reduce((a,b)=>a+(b.minutes||0),0)}</b><span>累计分钟</span></div><div class="kpi"><b>${cache.words.length}</b><span>单词</span></div><div class="kpi"><b>${cache.mistakes.length}</b><span>错题</span></div></div><hr><h3>各科学习时长</h3>${Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="task row space"><span>${esc(k)}</span><b>${v} 分钟</b></div>`).join('')||'<div class="empty">暂无</div>'}<hr><h3>高频薄弱知识点</h3>${Object.entries(tags).sort((a,b)=>b[1]-a[1]).slice(0,15).map(([k,v])=>`<div class="task row space"><span>${esc(k)}</span><b>${v} 次</b></div>`).join('')||'<div class="empty">暂无</div>'}`;
}


window.StudyCheckins?.init();
window.LegacyRepair?.init();
window.WordManager?.init();
window.MathInput?.init();
window.WordAssessment?.init();
window.SchoolSchedule?.init();
function startCloud(){
  let saved;
  try {saved=JSON.parse(localStorage.getItem('study-os-cloud'))} catch {}
  const cfg=cloudConfig(window.STUDY_OS_CONFIG) || cloudConfig(saved);
  if(cfg && window.supabase){
    if(!cloudConfig(window.STUDY_OS_CONFIG)){
      setHidden('changeCloud',false);
      $('changeCloud').onclick=()=>{
        localStorage.removeItem('study-os-cloud');
        location.reload();
      };
    }
    connect(cfg.url,cfg.key);
    return;
  }
  setHidden('authBox',true);
  setHidden('cloudSetup',false);
  if(cfg) $('setupMessage').textContent='无法加载 Supabase 客户端，请检查网络并刷新。';
  $('cloudSave').onclick=()=>{
    const value=cloudConfig({url:$('setupUrl').value,key:$('setupKey').value});
    if(!value){$('setupMessage').textContent='请填写 HTTPS Supabase 项目地址和 sb_publishable_ 开头的公开密钥。';return}
    try {localStorage.setItem('study-os-cloud',JSON.stringify(value));location.reload()}
    catch {$('setupMessage').textContent='无法保存配置，请允许站点存储。'}
  };
}
startCloud();
updateTimer();
