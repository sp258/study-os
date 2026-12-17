const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'..','words.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const ids=['wordList','wordCount','wordSearch','wordFilter','wordSort','wordLibraryStatus','wordSelectedCount','wordSelectPage','wordClearSelection','wordBatchDelete','wordBatchReset','wordPreviousPage','wordNextPage','wordPageLabel','wordManageMessage','wordEditModal','wordEditHeading','wordEditWord','wordEditMeaning','wordEditSave','wordEditCancel','wordEditMessage','wordActionModal','wordActionTitle','wordActionDescription','wordActionPreview','wordActionConfirm','wordActionCancel','wordActionMessage','bulkWords','wordParsePreview','wordInsertError'];
const rawMeaning='  α ∑ ∫ ≤ x₂ x² 𝛼 🧮 e\u0301 中文“标点” <img src=x onerror=evil()> &lt; &amp;\n$\\theta_1$\n  保留内部空白  ';
const word=(id,overrides={})=>({id,user_id:'user-1',word:id,meaning:`释义 ${id}`,created_at:'2026-10-11T10:00:00Z',stage:2,reviews:3,last_grade:'know',next_review:'2026-10-10',...overrides});

function harness(options={}){
  const nodes=new Map(),raw=new WeakMap(),documentListeners={};
  class Element{
    constructor(tag='div',id=''){
      this.tagName=tag.toUpperCase();this.id=id;this.children=[];this.listeners={};this.dataset={};this.attributes={};this.classes=new Set();this.value='';this._text='';this._html='';this.disabled=false;this.checked=false;this.style={};this.scrollTop=0;this.isConnected=true;
      this.classList={add:(...names)=>names.forEach(name=>this.classes.add(name)),remove:(...names)=>names.forEach(name=>this.classes.delete(name)),contains:name=>this.classes.has(name),toggle:(name,on)=>{const enabled=on??!this.classes.has(name);enabled?this.classes.add(name):this.classes.delete(name);return enabled}};
    }
    set textContent(value){this._text=String(value??'');this._html='';this.children=[]}
    get textContent(){return this._text+this.children.map(child=>child.textContent??String(child)).join('')}
    set innerHTML(value){this._html=String(value??'');this._text='';this.children=[]}
    get innerHTML(){return this._html}
    set className(value){this.classes=new Set(String(value).split(/\s+/).filter(Boolean))}
    get className(){return [...this.classes].join(' ')}
    append(...children){for(const child of children){this.children.push(child);if(child&&typeof child==='object')child.parentElement=this}}
    appendChild(child){this.append(child);return child}
    replaceChildren(...children){this._text='';this._html='';this.children=[];this.append(...children)}
    setAttribute(name,value){this.attributes[name]=String(value);if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=String(value)}
    getAttribute(name){return this.attributes[name]??null}
    removeAttribute(name){delete this.attributes[name]}
    addEventListener(name,listener){(this.listeners[name]??=[]).push(listener)}
    dispatch(name,event={}){const payload={type:name,target:this,...event};return Promise.all((this.listeners[name]??[]).map(listener=>listener(payload)))}
    matches(selector){
      if(selector.includes(','))return selector.split(',').some(part=>this.matches(part.trim()));
      if(selector.startsWith('.'))return this.classes.has(selector.slice(1));
      const data=selector.match(/^\[data-([a-z-]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
      if(data){const key=data[1].replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase());return Object.hasOwn(this.dataset,key)&&(data[2]===undefined||this.dataset[key]===data[2])}
      if(selector==='input[type="checkbox"]'||selector==='input[type=checkbox]')return this.tagName==='INPUT'&&this.type==='checkbox';
      return this.tagName===selector.toUpperCase();
    }
    closest(selector){return this.matches(selector)?this:this.parentElement?.closest(selector)||null}
    contains(target){return target===this||this.children.some(child=>child.contains?.(target))}
    querySelectorAll(selector){const results=[];const visit=node=>{for(const child of node.children){if(child.matches?.(selector))results.push(child);visit(child)}};visit(this);return results}
    querySelector(selector){return this.querySelectorAll(selector)[0]||null}
    focus(options){context.document.activeElement=this;this.focusOptions=options}
    click(){if(this.disabled)return;return this.onclick?this.onclick({target:this}):this.dispatch('click')}
  }
  const get=id=>{if(!nodes.has(id))nodes.set(id,new Element(id.endsWith('Meaning')?'textarea':'div',id));return nodes.get(id)};
  ids.forEach(get);get('wordFilter').value='all';get('wordSort').value='newest';
  get('wordEditModal').classList.add('hidden');get('wordActionModal').classList.add('hidden');
  for(const [modal,name,controls] of [['wordEditModal','word-edit-sheet',['wordEditWord','wordEditMeaning','wordEditSave','wordEditCancel']],['wordActionModal','word-action-sheet',['wordActionConfirm','wordActionCancel']]]){
    const sheet=new Element();sheet.className=`sheet ${name}`;get(modal).append(sheet);controls.forEach(id=>sheet.append(get(id)));
  }
  const data={words:copy(options.words||[]),learning_activity:[]};
  const control={data,reads:[],writes:[],toasts:[],loads:0,refreshes:0,failures:[],pauses:[],pending:[]};
  let insertion=0,context,api;
  const matches=(row,filters)=>filters.every(([kind,column,value])=>kind==='is'?(value===null?row[column]==null:row[column]===value):kind==='neq'?row[column]!==value:kind==='in'?value.includes(row[column]):row[column]===value);
  class Query{
    constructor(table){this.table=table;this.operation='select';this.filters=[];this.orders=[];this.start=0;this.end=999;this.payload=null;this.singleResult=false;this.executed=null}
    select(){return this}
    eq(column,value){this.filters.push(['eq',column,value]);return this}
    is(column,value){this.filters.push(['is',column,value]);return this}
    neq(column,value){this.filters.push(['neq',column,value]);return this}
    in(column,values){this.filters.push(['in',column,copy(values)]);return this}
    order(column,settings={}){this.orders.push([column,settings.ascending!==false]);return this}
    range(start,end){this.start=start;this.end=end;return this}
    update(payload){this.operation='update';this.payload=copy(payload);return this}
    delete(){this.operation='delete';return this}
    insert(payload){this.operation='insert';this.payload=copy(payload);return this}
    single(){this.singleResult=true;return this}
    maybeSingle(){this.singleResult=true;return this}
    then(resolve,reject){this.executed??=this.execute();return this.executed.then(resolve,reject)}
    async execute(){
      const request={table:this.table,operation:this.operation,filters:copy(this.filters),orders:copy(this.orders),start:this.start,end:this.end,payload:copy(this.payload)};
      (this.operation==='select'?control.reads:control.writes).push(request);
      const finish=()=>{
        const failureIndex=control.failures.findIndex(failure=>failure.operation===this.operation&&(!failure.id||this.filters.some(([,column,value])=>column==='id'&&value===failure.id)));
        const failure=failureIndex>=0?control.failures.splice(failureIndex,1)[0]:null;
        if(failure&&!failure.committed)return {data:null,error:failure.error};
        const table=data[this.table]??=[];
        let rows=table.filter(row=>matches(row,this.filters));
        if(this.operation==='select'){
          for(let i=this.orders.length-1;i>=0;i--){const [column,ascending]=this.orders[i];rows.sort((a,b)=>String(a[column]??'').localeCompare(String(b[column]??''))*(ascending?1:-1))}
          rows=rows.slice(this.start,this.end+1);
        }else if(this.operation==='update'){
          rows.forEach(row=>Object.assign(row,copy(this.payload)));
        }else if(this.operation==='delete'){
          data[this.table]=table.filter(row=>!matches(row,this.filters));
        }else{
          rows=(Array.isArray(this.payload)?this.payload:[this.payload]).map(payload=>({id:`inserted-${++insertion}`,created_at:'2026-10-11T12:00:00Z',...copy(payload)}));
          table.push(...rows);
        }
        return failure?{data:null,error:failure.error}:{data:copy(this.singleResult?rows[0]??null:rows),error:null};
      };
      const pauseIndex=control.pauses.findIndex(pause=>pause.operation===this.operation&&(!pause.id||this.filters.some(([,column,value])=>column==='id'&&value===pause.id)));
      if(pauseIndex>=0){const pause=control.pauses.splice(pauseIndex,1)[0],snapshot=pause.snapshot?finish():null;pause.started();await pause.wait;return snapshot||finish()}
      return finish();
    }
  }
  const ownerRows=()=>copy(data.words.filter(row=>row.user_id===context.user?.id));
  context=vm.createContext({window:options.assessment?{WordAssessment:options.assessment}:{},document:{getElementById:get,createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('#fragment'),createTextNode:text=>({textContent:String(text)}),addEventListener:(name,listener)=>(documentListeners[name]??=[]).push(listener)},console,Date,Set,Map,JSON,
    user:{id:options.uid||'user-1'},sb:{from:table=>new Query(table)},cache:{words:copy(options.cacheWords??(options.words||[])),sessions:[],mistakes:[],variants:[]},$:get,today:()=>options.today||'2026-10-11',REVIEW:[1,3,7,15,30,60],
    esc:value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch])),
    getRawEditor:id=>{const editor=get(id),saved=raw.get(editor);return saved?.visible===editor.value?saved.raw:editor.value},
    setRawEditor:(id,value)=>{const editor=get(id);editor.value=String(value??'');raw.set(editor,{raw:String(value??''),visible:editor.value})},
    toast:message=>control.toasts.push(message),refreshForUpdate:()=>{control.refreshes++},guardDraftSave:action=>action,
    renderMathMarkup:(target,html)=>{target.innerHTML=html},renderSafeMath:(target,text)=>{target.textContent=text},
    acknowledgeFormDraft(){},readFormDraft:()=>({bulkWords:get('bulkWords').value.trim()}),
    renderWords:()=>api?.render(),loadAll:async()=>{control.loads++;context.cache.words=ownerRows();await control.loadHook?.(context);api?.render()},queueMicrotask,setTimeout:callback=>{queueMicrotask(callback);return 1},clearTimeout(){},requestAnimationFrame:callback=>{queueMicrotask(callback);return 1}
  });
  vm.runInContext(source,context,{filename:'words.js'});api=context.window.WordManager;api.init();api.render();
  return {api,context,get,control,
    edit(nextWord,nextMeaning){if(nextWord!==undefined){get('wordEditWord').value=nextWord;get('wordEditWord').dispatch('input')}if(nextMeaning!==undefined){get('wordEditMeaning').value=nextMeaning;get('wordEditMeaning').dispatch('input')}},
    async change(id,value){get(id).value=value;await get(id).dispatch(id==='wordSearch'?'input':'change')},
    async select(id,checked=true){const checkbox=new Element('input');checkbox.type='checkbox';checkbox.dataset.wordSelect=id;checkbox.checked=checked;await get('wordList').dispatch('change',{target:checkbox})},
    failNext(operation,error={message:'offline',code:'TEST'},id){control.failures.push({operation,error,id})},
    failAfterCommit(operation,error={message:'connection dropped after commit',code:'TEST'},id){control.failures.push({operation,error,id,committed:true})},
    async key(id,key){const event={key,target:context.document.activeElement,defaultPrevented:false,preventDefault(){this.defaultPrevented=true},stopPropagation(){}};await get(id).dispatch('keydown',event);return event},
    pauseNext(operation,{id,snapshot=false}={}){let release,notifyStarted;const wait=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{notifyStarted=resolve});control.pauses.push({operation,id,snapshot,wait,started:notifyStarted});return {release,started}},
    async account(uid){api.clear();context.user=uid?{id:uid}:null;context.cache.words=ownerRows();api.render()},
    async flush(){for(let i=0;i<20;i++)await Promise.resolve()}
  };
}

function assertOwnerMutation(request,id,owner='user-1'){
  assert.equal(request.table,'words');
  assert.ok(request.filters.some(([kind,column,value])=>kind==='eq'&&column==='user_id'&&value===owner),'mutation must include signed-in user_id');
  assert.ok(request.filters.some(([kind,column,value])=>kind==='eq'&&column==='id'&&value===id),'mutation must target one explicit row id');
}
const rendered=h=>h.get('wordList').innerHTML+h.get('wordList').textContent;

function assessmentStub(categories){
  const calls={queues:[],manual:[],history:[],renders:0};
  const api={STATES:['unknown','fuzzy','known','mastered'],LABELS:{unknown:'不会',fuzzy:'模糊',known:'会了',mastered:'已掌握'},
    statusForWord:id=>categories[id]||'unknown',render:()=>{calls.renders++},
    addOldWords:ids=>{calls.queues.push(copy(ids));return Promise.resolve(true)},
    setManualState:(id,category)=>{calls.manual.push([id,category]);categories[id]=category;return Promise.resolve(true)},
    openHistory:id=>{calls.history.push(id);return true}};
  return {api,calls};
}

test('v191 word filters each show only their assessment category and default to unknown',async()=>{
  const rows=[word('unknown-word',{stage:60,reviews:99,last_grade:'know'}),word('fuzzy-word',{stage:60,reviews:99,last_grade:'know'}),word('known-word',{stage:0,reviews:0,last_grade:null}),word('mastered-word',{stage:0,reviews:0,last_grade:null})];
  const stub=assessmentStub({'unknown-word':'unknown','fuzzy-word':'fuzzy','known-word':'known','mastered-word':'mastered'}),h=harness({words:rows,assessment:stub.api});
  assert.equal(h.get('wordFilter').value,'unknown');assert.match(rendered(h),/data-word-edit="unknown-word"/);assert.doesNotMatch(rendered(h),/data-word-edit="(?:fuzzy|known|mastered)-word"/);
  for(const category of stub.api.STATES){
    assert.deepEqual(copy(h.api.filteredRows(rows,{filter:category})).map(row=>row.id),[`${category}-word`]);
    await h.change('wordFilter',category);assert.match(h.get('wordLibraryStatus').textContent,/符合条件 1 个/);
    assert.match(rendered(h),new RegExp(`data-word-edit="${category}-word"`));
    for(const other of stub.api.STATES.filter(value=>value!==category))assert.doesNotMatch(rendered(h),new RegExp(`data-word-edit="${other}-word"`));
  }
  assert.equal(h.control.writes.length,0);assert.equal(h.api.hasUnsavedChanges(),false);
});

test('v191 word manual status dispatch updates the real category filter without using legacy stage',async()=>{
  const stub=assessmentStub({'manual-word':'unknown'}),h=harness({words:[word('manual-word',{stage:60,reviews:60,last_grade:'know'})],assessment:stub.api});
  assert.match(rendered(h),/当前分类：不会/);assert.match(rendered(h),/value="unknown" selected/);
  const select=h.context.document.createElement('select');select.dataset.wordState='manual-word';select.value='mastered';
  await h.get('wordList').dispatch('change',{target:select});assert.deepEqual(stub.calls.manual,[['manual-word','mastered']]);
  h.api.render();assert.doesNotMatch(rendered(h),/data-word-edit="manual-word"/);
  await h.change('wordFilter','mastered');assert.match(rendered(h),/当前分类：已掌握/);assert.match(rendered(h),/value="mastered" selected/);
  assert.equal(h.control.writes.length,0,'WordManager delegates classification rather than rewriting old SRS columns');
});

test('v191 word queue actions dispatch single selected batch and owner category scopes',async()=>{
  const rows=[word('unknown-one'),word('unknown-two'),word('known-one'),word('mastered-one'),word('foreign',{user_id:'user-2'})],stub=assessmentStub({'unknown-one':'unknown','unknown-two':'unknown','known-one':'known','mastered-one':'mastered','foreign':'unknown'}),h=harness({words:rows,assessment:stub.api});
  const single=h.context.document.createElement('button');single.dataset.wordQueue='unknown-one';await h.get('wordList').dispatch('click',{target:single});
  await h.select('known-one');await h.select('mastered-one');h.get('wordQueueCategory').value='selected';await h.get('wordBatchQueue').click();
  h.get('wordQueueCategory').value='unknown';await h.get('wordBatchQueue').click();
  assert.deepEqual(stub.calls.queues,[['unknown-one'],['known-one','mastered-one'],['unknown-one','unknown-two']]);
  assert.equal(stub.calls.queues.some(ids=>ids.includes('foreign')),false);assert.equal(h.control.writes.length,0);
  const history=h.context.document.createElement('button');history.dataset.wordHistory='unknown-one';await h.get('wordList').dispatch('click',{target:history});assert.deepEqual(stub.calls.history,['unknown-one']);
});

test('search matches words and meanings without case sensitivity, keeping Unicode searchable',()=>{
  const h=harness();const rows=[word('alpha',{word:'Alpha',meaning:'角 α'}),word('beta',{word:'beta',meaning:'English ALPHA example'}),word('gamma',{word:'gamma',meaning:'积分 ∫'})];
  assert.deepEqual(copy(h.api.filteredRows(rows,{search:' alpha ',filter:'all',sort:'alpha'},'2026-10-11')).map(row=>row.id),['alpha','beta']);
  assert.deepEqual(copy(h.api.filteredRows(rows,{search:'∫',filter:'all',sort:'alpha'},'2026-10-11')).map(row=>row.id),['gamma']);
  assert.deepEqual(copy(h.api.filteredRows(rows,{search:'不存在',filter:'all',sort:'alpha'},'2026-10-11')),[]);
});

test('due/new/reviewed filters and sort orders retain every matching word',()=>{
  const h=harness();const rows=[word('z',{word:'zebra',reviews:0,stage:0,next_review:'2026-10-12',created_at:'2026-10-11T00:00:00Z'}),word('a',{word:'alpha',reviews:4,next_review:'2026-10-11',created_at:'2026-10-09T00:00:00Z'}),word('b',{word:'beta',reviews:1,next_review:'2026-10-10',created_at:'2026-10-10T00:00:00Z'}),word('n',{word:'none',reviews:0,stage:0,next_review:null,created_at:'2026-10-08T00:00:00Z'})];
  const result=(filter,sort)=>copy(h.api.filteredRows(rows,{search:'',filter,sort},'2026-10-11')).map(row=>row.id);
  assert.deepEqual(result('all','newest'),['z','b','a','n']);
  assert.deepEqual(result('all','alpha'),['a','b','n','z']);
  assert.deepEqual(result('due','due'),['b','a']);
  assert.deepEqual(new Set(result('new','alpha')),new Set(['z','n']));
  assert.deepEqual(new Set(result('reviewed','alpha')),new Set(['a','b']));
  assert.equal(rows.length,4);assert.equal(rows[0].id,'z','filtering must not reorder the supplied cache');
});

test('the five filters separate new, learning and mastered words while due follows the supplied local date',()=>{
  const h=harness({today:'2026-10-12'}),rows=[
    word('new-today',{stage:0,reviews:0,next_review:'2026-10-12'}),
    word('new-high-stage',{stage:5,reviews:0,next_review:'2026-10-13'}),
    word('new-no-date',{stage:0,reviews:0,next_review:null}),
    word('learning-start',{stage:0,reviews:1,next_review:'2026-10-11'}),
    word('learning-last',{stage:4,reviews:9,next_review:'2026-10-13'}),
    word('mastered',{stage:5,reviews:17,next_review:'2026-10-12'}),
    word('mastered-higher-stage',{stage:6,reviews:44,next_review:'2026-10-13'})
  ];
  const select=filter=>new Set(copy(h.api.filteredRows(rows,{filter,sort:'alpha'})).map(row=>row.id));
  assert.equal(select('all').size,7);
  assert.deepEqual(select('new'),new Set(['new-today','new-high-stage','new-no-date']));
  assert.deepEqual(select('learning'),new Set(['learning-start','learning-last']));
  assert.deepEqual(select('mastered'),new Set(['mastered','mastered-higher-stage']));
  assert.deepEqual(select('due'),new Set(['new-today','learning-start','mastered']));
  assert.deepEqual(select('reviewed'),new Set([...select('learning'),...select('mastered')]),'the internal reviewed alias remains compatible');
  assert.equal(h.control.writes.length,0);
});

test('changing learning/mastered/new filters resets library pagination and keeps selection controls clean',async()=>{
  const rows=[
    ...Array.from({length:25},(_,index)=>word(`learning-${String(index).padStart(3,'0')}`,{stage:4,reviews:1})),
    ...Array.from({length:23},(_,index)=>word(`mastered-${String(index).padStart(3,'0')}`,{stage:5,reviews:10})),
    word('new-normal',{stage:0,reviews:0}),word('new-high-stage',{stage:5,reviews:0})
  ];
  const h=harness({words:rows});await h.change('wordSort','alpha');await h.change('wordFilter','learning');
  assert.match(h.get('wordLibraryStatus').textContent,/符合条件 25 个/);assert.ok(!rendered(h).includes('mastered-'));await h.get('wordNextPage').click();assert.match(h.get('wordPageLabel').textContent,/第 2/);assert.equal(h.get('wordNextPage').disabled,true);
  await h.change('wordFilter','mastered');assert.match(h.get('wordPageLabel').textContent,/第 1/);assert.match(h.get('wordLibraryStatus').textContent,/符合条件 23 个/);assert.ok(!rendered(h).includes('learning-'));assert.ok(!rendered(h).includes('new-high-stage'));
  await h.change('wordFilter','new');assert.match(h.get('wordLibraryStatus').textContent,/符合条件 2 个/);assert.ok(rendered(h).includes('new-normal'));assert.ok(rendered(h).includes('new-high-stage'));assert.equal(h.get('wordNextPage').disabled,true);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.control.writes.length,0);
});

test('the library pages through more than 1000 words, including the final page and late search matches',async()=>{
  const rows=Array.from({length:1043},(_,index)=>word(`row-${String(index).padStart(4,'0')}`,{word:`term${String(index).padStart(4,'0')}`}));
  const h=harness({words:rows});await h.change('wordSort','alpha');
  const seen=new Set();let pages=0;
  do{
    const output=rendered(h);
    for(const row of rows)if(output.includes(row.word))seen.add(row.id);
    pages++;
    if(h.get('wordNextPage').disabled)break;
    await h.get('wordNextPage').click();
    assert.ok(pages<100,'pagination must terminate');
  }while(true);
  assert.equal(seen.size,1043);assert.equal(pages,Math.ceil(1043/20));
  await h.change('wordSearch','term1042');assert.match(rendered(h),/term1042/);assert.equal(h.get('wordNextPage').disabled,true);
});

test('fresh owner reads page past the default 1000 limit and never include another account',async()=>{
  const rows=Array.from({length:1001},(_,index)=>word(`w-${index}`));rows.push(word('foreign',{user_id:'user-2'}));
  const h=harness({words:rows});const actual=await h.api.readOwnerWords();
  assert.equal(actual.length,1001);assert.ok(actual.every(row=>row.user_id==='user-1'));
  assert.ok(h.control.reads.some(read=>read.start===1000));
  assert.ok(h.control.reads.every(read=>read.filters.some(([kind,column,value])=>kind==='eq'&&column==='user_id'&&value==='user-1')));
  assert.ok(h.control.reads.every(read=>read.orders.some(([column])=>column==='id')),'pagination needs a stable tie breaker');
});

test('search, filters, sorting and selection do not create unsaved word edits',async()=>{
  const h=harness({words:[word('alpha')]});
  await h.change('wordSearch','alpha');await h.change('wordFilter','reviewed');await h.change('wordSort','alpha');await h.select('alpha');
  assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.control.writes.length,0);
});

test('opening an unchanged editor stays clean, real edits become dirty, and undo restores the baseline',()=>{
  const h=harness({words:[word('alpha',{meaning:rawMeaning.trim()})]});h.api.openEdit('alpha');
  assert.equal(h.api.hasUnsavedChanges(),false);h.edit('alpha',rawMeaning.trim()+'新增');assert.equal(h.api.hasUnsavedChanges(),true);
  h.edit('alpha',rawMeaning.trim());assert.equal(h.api.hasUnsavedChanges(),false);
});

test('word edits trim ordinary field edges while preserving Unicode, formulas and internal whitespace',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('  Fresh  ',rawMeaning);await h.api.saveEdit();
  assert.equal(h.control.data.words[0].word,'Fresh');assert.equal(h.control.data.words[0].meaning,rawMeaning.trim());
  const patch=h.control.writes.find(write=>write.operation==='update');assert.deepEqual(patch.payload,{word:'Fresh',meaning:rawMeaning.trim()});assertOwnerMutation(patch,'alpha');
  assert.equal(h.api.hasUnsavedChanges(),false);
  const html=h.get('wordList').innerHTML;assert.ok(!html.includes('<img src=x onerror=evil()>'));assert.ok(html.includes('&lt;img')||h.get('wordList').textContent.includes('<img src=x onerror=evil()>'),'literal HTML-like meaning must remain visible');
});

test('rendered word terms, meanings and confirmation previews display HTML as literal text',()=>{
  const original=word('unsafe',{word:'<img src=x onerror=evil()>',meaning:'<script>evil()</script> & α'});const h=harness({words:[original]});
  assert.ok(!h.get('wordList').innerHTML.includes('<img src=x'));assert.ok(!h.get('wordList').innerHTML.includes('<script>'));
  h.api.requestDelete(['unsafe']);assert.ok(!h.get('wordActionPreview').innerHTML.includes('<img src=x'));assert.ok(!h.get('wordActionPreview').innerHTML.includes('<script>'));
  assert.equal(h.control.writes.length,0);
});

test('editing to an existing spelling is rejected after a fresh owner query, including case and edge whitespace',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');
  h.control.data.words.push(word('remote',{word:'  FRESH  '}));h.edit(' fresh ','新释义');await h.api.saveEdit();
  assert.equal(h.control.writes.length,0);assert.equal(h.control.data.words[0].word,'alpha');assert.equal(h.api.hasUnsavedChanges(),true);
  assert.ok(h.control.reads.some(read=>read.filters.some(([,column,value])=>column==='user_id'&&value==='user-1')));
});

test('duplicates beyond the first database page protect edits and owner-specific names remain usable',async()=>{
  const rows=Array.from({length:1001},(_,index)=>word(`entry-${index}`,{word:`term${index}`}));rows.push(word('duplicate',{word:'LaTeX'}),word('foreign',{word:'Unique',user_id:'user-2'}));
  const h=harness({words:rows,cacheWords:[rows[0]]});h.api.openEdit('entry-0');h.edit(' latex ','meaning');await h.api.saveEdit();
  assert.equal(h.control.writes.length,0);assert.ok(h.control.reads.some(read=>read.start===1000));
  h.edit('Unique','mine');await h.api.saveEdit();assert.equal(h.control.data.words.find(row=>row.id==='entry-0').word,'Unique');
});

test('import uses fresh owner rows plus trim/case comparison to skip local, remote and within-batch duplicates',async()=>{
  const h=harness({words:[word('alpha',{word:'Alpha'})]});h.control.data.words.push(word('remote',{word:'  FRESH  '}),word('foreign',{word:'foreign',user_id:'user-2'}));
  h.get('bulkWords').value='submitted import';
  await h.api.importWords([{word:' alpha ',meaning:'duplicate'},{word:'fresh',meaning:'remote duplicate'},{word:'New',meaning:rawMeaning},{word:' new ',meaning:'batch duplicate'},{word:'foreign',meaning:'owner scoped'}],'submitted import');
  const inserts=h.control.writes.filter(write=>write.operation==='insert');assert.equal(inserts.length,2);
  assert.deepEqual(inserts.map(write=>write.payload.word),['New','foreign']);assert.equal(inserts[0].payload.meaning,rawMeaning.trim());
  assert.ok(inserts.every(write=>write.payload.user_id==='user-1'));assert.equal(h.get('bulkWords').value,'');
});

test('a failed uniqueness read never imports or edits using an incomplete snapshot',async()=>{
  for(const operation of ['edit','import']){
    const h=harness({words:[word('alpha')]});h.failNext('select');
    if(operation==='edit'){h.api.openEdit('alpha');h.edit('fresh','new meaning');await h.api.saveEdit();assert.equal(h.api.hasUnsavedChanges(),true)}
    else{h.get('bulkWords').value='fresh ||| new meaning';await h.api.importWords([{word:'fresh',meaning:'new meaning'}],h.get('bulkWords').value);assert.equal(h.get('bulkWords').value,'fresh ||| new meaning')}
    assert.equal(h.control.writes.length,0);
  }
});

test('failed edit saves preserve drafts, restore enabled controls and permit retry',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','新释义');h.failNext('update');await h.api.saveEdit();
  assert.equal(h.control.data.words[0].word,'alpha');assert.equal(h.get('wordEditWord').value,'fresh');assert.equal(h.get('wordEditMeaning').value,'新释义');assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.get('wordEditSave').disabled,false);
  await h.api.saveEdit();assert.equal(h.control.data.words[0].word,'fresh');assert.equal(h.api.hasUnsavedChanges(),false);
});

test('database duplicate errors preserve the editor instead of claiming a successful save',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','meaning');h.failNext('update',{code:'23505',message:'duplicate key'});await h.api.saveEdit();
  assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.get('wordEditWord').value,'fresh');assert.equal(h.control.data.words[0].word,'alpha');
  assert.match(h.get('wordEditMessage').textContent,/同名|重复|存在/);
});

test('saving while continuing to type preserves newer text and advances only the persisted baseline',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','first meaning');const paused=h.pauseNext('update');const saving=h.api.saveEdit();await paused.started;
  h.edit('fresh','请求期间的新释义');paused.release();await saving;
  assert.equal(h.control.data.words[0].meaning,'first meaning');assert.equal(h.get('wordEditMeaning').value,'请求期间的新释义');assert.equal(h.api.hasUnsavedChanges(),true);
  await h.api.saveEdit();assert.equal(h.control.data.words[0].meaning,'请求期间的新释义');assert.equal(h.api.hasUnsavedChanges(),false);
});

test('duplicate save clicks issue only one mutation while a request is pending',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','meaning');const paused=h.pauseNext('update');const saving=h.api.saveEdit();await paused.started;
  await h.api.saveEdit();assert.equal(h.control.writes.length,1);assert.equal(h.get('wordEditSave').disabled,true);paused.release();await saving;assert.equal(h.get('wordEditSave').disabled,false);
});

test('fresh-row conflicts prevent overwriting another device, including originally null meanings',async()=>{
  for(const meaning of ['old',null]){
    const h=harness({words:[word('alpha',{meaning})]});h.api.openEdit('alpha');h.edit('fresh','my edit');h.control.data.words[0].meaning='another device';await h.api.saveEdit();
    assert.equal(h.control.data.words[0].meaning,'another device');assert.equal(h.api.hasUnsavedChanges(),true);
    if(h.control.writes.length){const mutation=h.control.writes[0];assert.ok(mutation.filters.some(([kind,column,value])=>column==='meaning'&&(meaning===null?kind==='is'&&value===null:kind==='eq'&&value===meaning)))}
  }
});

test('owner-scoped CAS mutations protect records changed after the fresh read',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','my edit');const paused=h.pauseNext('update');const saving=h.api.saveEdit();await paused.started;
  h.control.data.words[0].meaning='changed after fresh read';paused.release();await saving;
  assert.equal(h.control.data.words[0].meaning,'changed after fresh read');assert.equal(h.control.data.words[0].word,'alpha');assert.equal(h.api.hasUnsavedChanges(),true);assertOwnerMutation(h.control.writes[0],'alpha');
});

test('switching accounts ignores late edit responses and cannot overwrite the new account editor',async()=>{
  const h=harness({words:[word('alpha'),word('beta',{user_id:'user-2'})]});h.api.openEdit('alpha');h.edit('fresh','old account save');const paused=h.pauseNext('update');const saving=h.api.saveEdit();await paused.started;
  await h.account('user-2');h.api.openEdit('beta');h.edit('beta','new account draft');paused.release();await saving;
  assert.equal(h.get('wordEditWord').value,'beta');assert.equal(h.get('wordEditMeaning').value,'new account draft');assert.equal(h.api.hasUnsavedChanges(),true);
  assertOwnerMutation(h.control.writes[0],'alpha','user-1');assert.equal(h.control.data.words.find(row=>row.id==='beta').meaning,'释义 beta');
});

test('signing out and back into the same account still isolates the old session response',async()=>{
  const h=harness({words:[word('alpha')]});h.api.openEdit('alpha');h.edit('fresh','old session');const paused=h.pauseNext('update');const saving=h.api.saveEdit();await paused.started;
  await h.account(null);await h.account('user-1');h.api.openEdit('alpha');h.edit('alpha','new session draft');paused.release();await saving;
  assert.equal(h.get('wordEditMeaning').value,'new session draft');assert.equal(h.api.hasUnsavedChanges(),true);
});

test('an account switch during fresh duplicate lookup aborts all old-account edits',async()=>{
  const h=harness({words:[word('alpha'),word('beta',{user_id:'user-2'})]});h.api.openEdit('alpha');h.edit('fresh','old draft');const paused=h.pauseNext('select',{snapshot:true});const saving=h.api.saveEdit();await paused.started;
  await h.account('user-2');h.api.openEdit('beta');h.edit('beta','new draft');paused.release();await saving;
  assert.equal(h.control.writes.length,0);assert.equal(h.get('wordEditMeaning').value,'new draft');assert.equal(h.api.hasUnsavedChanges(),true);
});

test('single delete only previews and cancel leaves both data and requests unchanged',async()=>{
  const h=harness({words:[word('alpha'),word('beta')]});h.api.requestDelete(['alpha']);assert.equal(h.control.writes.length,0);
  h.api.cancelAction();await h.api.confirmAction();assert.equal(h.control.writes.length,0);assert.equal(h.control.data.words.length,2);
});

test('confirmed single delete targets only the explicitly chosen owner row',async()=>{
  const h=harness({words:[word('alpha'),word('beta'),word('foreign',{user_id:'user-2'})]});h.api.requestDelete(['alpha']);await h.api.confirmAction();
  assert.deepEqual(h.control.data.words.map(row=>row.id),['beta','foreign']);assert.equal(h.control.writes.length,1);assert.equal(h.control.writes[0].operation,'delete');assertOwnerMutation(h.control.writes[0],'alpha');
});

test('batch delete requires selected rows and never treats a page or search result as implicitly selected',async()=>{
  const h=harness({words:[word('alpha'),word('beta'),word('gamma')]});await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.equal(h.control.writes.length,0);
  await h.select('alpha');await h.select('gamma');await h.change('wordSearch','beta');await h.get('wordBatchDelete').click();assert.equal(h.control.writes.length,0);await h.api.confirmAction();
  assert.deepEqual(h.control.data.words.map(row=>row.id),['beta']);assert.deepEqual(h.control.writes.map(write=>write.filters.find(([,column])=>column==='id')[2]).sort(),['alpha','gamma']);
  h.control.writes.forEach(write=>assertOwnerMutation(write,write.filters.find(([,column])=>column==='id')[2]));
});

test('select-current-page chooses only visible rows and clear-selection prevents any batch mutation',async()=>{
  const rows=Array.from({length:41},(_,index)=>word(`term-${String(index).padStart(2,'0')}`));const h=harness({words:rows});await h.change('wordSort','alpha');await h.get('wordSelectPage').click();
  await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.equal(h.control.writes.length,20);assert.equal(h.control.data.words.length,21);
  await h.get('wordSelectPage').click();await h.get('wordClearSelection').click();await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.equal(h.control.writes.length,20);
});

test('partial batch delete success removes only successful rows and retains failed selection for retry',async()=>{
  const h=harness({words:[word('alpha'),word('beta'),word('gamma')]});await h.select('alpha');await h.select('beta');h.failNext('delete',{message:'offline',code:'TEST'},'beta');
  await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.deepEqual(h.control.data.words.map(row=>row.id),['beta','gamma']);
  await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.deepEqual(h.control.data.words.map(row=>row.id),['gamma']);
  assert.deepEqual(h.control.writes.map(write=>write.filters.find(([,column])=>column==='id')[2]),['alpha','beta','beta']);
});

test('delete snapshots do not expand when selection changes while confirmation is open',async()=>{
  const h=harness({words:[word('alpha'),word('beta')]});await h.select('alpha');await h.get('wordBatchDelete').click();await h.select('beta');await h.api.confirmAction();
  assert.deepEqual(h.control.data.words.map(row=>row.id),['beta']);assert.equal(h.control.writes.length,1);
});

test('duplicate confirmation clicks cannot issue duplicate delete requests',async()=>{
  const h=harness({words:[word('alpha')]});h.api.requestDelete(['alpha']);const paused=h.pauseNext('delete');const deleting=h.api.confirmAction();await paused.started;
  await h.api.confirmAction();assert.equal(h.control.writes.length,1);paused.release();await deleting;assert.equal(h.control.data.words.length,0);
});

test('reset requires confirmation, resets exactly review scheduling fields and never writes a review event',async()=>{
  const original=word('alpha',{word:'Alpha',meaning:rawMeaning,reviews:9,stage:5,last_grade:'fuzzy',next_review:'2026-11-01'});const h=harness({words:[original]});
  h.api.requestReset(['alpha']);assert.equal(h.control.writes.length,0);h.api.cancelAction();await h.api.confirmAction();assert.equal(h.control.writes.length,0);
  h.api.requestReset(['alpha']);await h.api.confirmAction();assert.equal(h.control.writes.length,1);const mutation=h.control.writes[0];assertOwnerMutation(mutation,'alpha');
  assert.deepEqual(mutation.payload,{stage:0,reviews:0,last_grade:null,next_review:'2026-10-11'});
  assert.deepEqual(h.control.data.words[0],{...original,...mutation.payload});assert.equal(h.control.data.learning_activity.length,0);
});

test('batch reset uses only explicit selected owners and retains failures for retry',async()=>{
  const h=harness({words:[word('alpha'),word('beta'),word('gamma'),word('foreign',{user_id:'user-2'})]});await h.select('alpha');await h.select('beta');h.failNext('update',{message:'offline',code:'TEST'},'beta');
  await h.get('wordBatchReset').click();await h.api.confirmAction();assert.equal(h.control.data.words[0].reviews,0);assert.equal(h.control.data.words[1].reviews,3);assert.equal(h.control.data.words[2].reviews,3);assert.equal(h.control.data.words[3].reviews,3);
  await h.get('wordBatchReset').click();await h.api.confirmAction();assert.equal(h.control.data.words[1].reviews,0);assert.equal(h.control.writes.length,3);
  assert.ok(h.control.writes.every(write=>write.table==='words'));
});

test('partial import failures retain the source and retry skips already successful words',async()=>{
  const h=harness(),source='fresh ||| 新词\nsecond ||| 第二词';h.get('bulkWords').value=source;h.failNext('insert');
  const rows=[{word:'fresh',meaning:'新词'},{word:'second',meaning:'第二词'}];await h.api.importWords(rows,source);
  assert.equal(h.get('bulkWords').value,source);assert.deepEqual(h.control.data.words.map(row=>row.word),['second']);
  await h.api.importWords(rows,source);assert.deepEqual(h.control.data.words.map(row=>row.word).sort(),['fresh','second']);assert.equal(h.control.writes.length,3);assert.equal(h.get('bulkWords').value,'');
});

test('pending imports block duplicate clicks and preserve source typed after submission',async()=>{
  const h=harness(),source='fresh ||| 原释义';h.get('bulkWords').value=source;const paused=h.pauseNext('insert');const importing=h.api.importWords([{word:'fresh',meaning:'原释义'}],source);await paused.started;
  assert.equal(h.api.hasUnsavedChanges(),true);h.get('bulkWords').value='next ||| 新输入';await h.api.importWords([{word:'fresh',meaning:'原释义'}],source);assert.equal(h.control.writes.length,1);
  paused.release();await importing;assert.equal(h.control.data.words[0].meaning,'原释义');assert.equal(h.get('bulkWords').value,'next ||| 新输入');
});

test('account changes during import reads or writes preserve the new account source and cache',async()=>{
  for(const operation of ['select','insert']){
    const h=harness({words:[word('foreign',{user_id:'user-2'})]}),source='fresh ||| 用户一';h.get('bulkWords').value=source;const paused=h.pauseNext(operation,{snapshot:operation==='select'});const importing=h.api.importWords([{word:'fresh',meaning:'用户一'}],source);await paused.started;
    await h.account('user-2');h.get('bulkWords').value='new ||| 用户二草稿';paused.release();await importing;
    assert.equal(h.get('bulkWords').value,'new ||| 用户二草稿');assert.deepEqual(h.context.cache.words.map(row=>row.id),['foreign']);assert.equal(h.control.loads,0);
    if(operation==='select')assert.equal(h.control.writes.length,0);else assert.equal(h.control.writes[0].payload.user_id,'user-1');
  }
});

test('partial destructive failures update the preview to failed rows and prohibit repeating the old confirmation',async()=>{
  const h=harness({words:[word('alpha'),word('beta')]});await h.select('alpha');await h.select('beta');h.failNext('delete',{message:'offline',code:'TEST'},'beta');
  await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.deepEqual(h.control.data.words.map(row=>row.id),['beta']);
  assert.ok(!h.get('wordActionPreview').innerHTML.includes('alpha'));assert.ok(h.get('wordActionPreview').innerHTML.includes('beta'));assert.equal(h.get('wordActionConfirm').disabled,true);
  const count=h.control.writes.length;await h.api.confirmAction();assert.equal(h.control.writes.length,count);h.api.cancelAction();await h.get('wordBatchDelete').click();await h.api.confirmAction();assert.equal(h.control.data.words.length,0);
});

test('switching accounts during a pending delete cannot continue the batch or mutate new account controls',async()=>{
  const h=harness({words:[word('alpha'),word('beta'),word('foreign',{user_id:'user-2'})]});h.api.requestDelete(['alpha','beta']);const paused=h.pauseNext('delete',{id:'alpha'});const deleting=h.api.confirmAction();await paused.started;
  await h.account('user-2');h.api.openEdit('foreign');h.edit('foreign','new account draft');paused.release();await deleting;
  assert.equal(h.control.writes.length,1);assertOwnerMutation(h.control.writes[0],'alpha','user-1');assert.ok(h.control.data.words.some(row=>row.id==='beta'));assert.equal(h.get('wordEditMeaning').value,'new account draft');assert.equal(h.api.hasUnsavedChanges(),true);
});

test('after cancelling a blocked partial failure, fresh delete and reset previews enable their confirm button',async()=>{
  for(const kind of ['delete','reset']){
    const h=harness({words:[word('alpha'),word('beta')]});h.api.requestDelete(['alpha','beta']);h.failNext('delete',{message:'offline',code:'TEST'},'beta');await h.api.confirmAction();
    assert.equal(h.get('wordActionConfirm').disabled,true);const count=h.control.writes.length;await h.api.confirmAction();assert.equal(h.control.writes.length,count);
    await h.get('wordActionCancel').click();assert.equal(h.get('wordActionModal').classes.has('hidden'),true);
    if(kind==='delete')h.api.requestDelete(['beta']);else h.api.requestReset(['beta']);
    assert.equal(h.get('wordActionConfirm').disabled,false,'a fresh preview must enable confirmation after old blocked action');await h.get('wordActionConfirm').click();
    if(kind==='delete')assert.equal(h.control.data.words.length,0);else assert.equal(h.control.data.words[0].reviews,0);
    assert.equal(h.control.writes.length,count+1);assert.equal(h.get('wordActionModal').classes.has('hidden'),true);
  }
});

test('reused word dialogs open at the top and initial focus never scrolls the sheet',()=>{
  const h=harness({words:[word('alpha'),word('beta')]});const editSheet=h.get('wordEditModal').querySelector('.sheet'),actionSheet=h.get('wordActionModal').querySelector('.sheet');
  editSheet.scrollTop=600;h.api.openEdit('alpha');assert.equal(editSheet.scrollTop,0);assert.deepEqual(copy(h.get('wordEditWord').focusOptions),{preventScroll:true});h.api.closeEdit();
  editSheet.scrollTop=420;h.api.openEdit('beta');assert.equal(editSheet.scrollTop,0);h.api.closeEdit();
  actionSheet.scrollTop=900;h.api.requestDelete(['alpha']);assert.equal(actionSheet.scrollTop,0);assert.deepEqual(copy(h.get('wordActionCancel').focusOptions),{preventScroll:true});h.api.cancelAction();
  actionSheet.scrollTop=350;h.api.requestReset(['beta']);assert.equal(actionSheet.scrollTop,0);assert.equal(h.control.writes.length,0);
});

test('Escape explicitly cancels unsaved word edits and confirmation previews, restoring the saved draft on reopen',async()=>{
  const h=harness({words:[word('alpha')]});h.get('wordSearch').focus();h.api.openEdit('alpha');h.edit('fresh','未保存新释义');assert.equal(h.api.hasUnsavedChanges(),true);
  await h.key('wordEditModal','Escape');assert.equal(h.get('wordEditModal').classes.has('hidden'),true);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.context.document.activeElement,h.get('wordSearch'));
  h.api.openEdit('alpha');assert.equal(h.get('wordEditWord').value,'alpha');assert.equal(h.get('wordEditMeaning').value,'释义 alpha');h.api.closeEdit();
  h.api.requestDelete(['alpha']);await h.key('wordActionModal','Escape');assert.equal(h.get('wordActionModal').classes.has('hidden'),true);await h.api.confirmAction();assert.equal(h.control.writes.length,0);assert.equal(h.control.data.words.length,1);
});

test('a destructive request that commits before a network error stays unconfirmed and cannot be repeated blindly',async()=>{
  for(const kind of ['delete','reset']){
    const h=harness({words:[word('alpha')]});if(kind==='delete')h.api.requestDelete(['alpha']);else h.api.requestReset(['alpha']);h.failAfterCommit(kind==='delete'?'delete':'update');await h.api.confirmAction();
    if(kind==='delete')assert.equal(h.control.data.words.length,0);else assert.equal(h.control.data.words[0].reviews,0);
    assert.match(h.get('wordActionMessage').textContent,/未确认|核对|不确定/);assert.ok(!/原数据仍保留|内容仍保留|未删除/.test(h.get('wordActionMessage').textContent));assert.equal(h.get('wordActionConfirm').disabled,true);
    const count=h.control.writes.length;await h.api.confirmAction();assert.equal(h.control.writes.length,count);
  }
});

test('incomplete synchronization retains failed batch selections, and only a complete snapshot can prune missing rows',async()=>{
  const h=harness({words:[word('alpha'),word('beta')]});await h.select('alpha');await h.select('beta');h.failNext('delete',{message:'offline',code:'TEST'},'beta');
  h.control.loadHook=context=>{context.cache.words=[];context.learningSourcesReady=false};
  await h.get('wordBatchDelete').click();await h.api.confirmAction();
  assert.deepEqual(h.control.data.words.map(row=>row.id),['beta']);assert.match(h.get('wordActionPreview').innerHTML,/beta/);assert.match(h.get('wordSelectedCount').textContent,/已选 1 个/);assert.equal(h.get('wordBatchDelete').disabled,false);assert.equal(h.get('wordClearSelection').disabled,false);assert.match(h.get('wordLibraryStatus').textContent,/同步尚未完整/);
  await h.get('wordActionCancel').click();h.control.loadHook=context=>{context.learningSourcesReady=true};await h.context.loadAll();
  assert.match(h.get('wordSelectedCount').textContent,/已选 1 个/);assert.match(rendered(h),/beta/);await h.get('wordBatchDelete').click();assert.equal(h.get('wordActionConfirm').disabled,false);await h.get('wordActionConfirm').click();assert.equal(h.control.data.words.length,0);
  h.control.data.words.push(word('gamma'));await h.context.loadAll();await h.select('gamma');assert.match(h.get('wordSelectedCount').textContent,/已选 1 个/);
  h.control.data.words=[];await h.context.loadAll();assert.match(h.get('wordSelectedCount').textContent,/已选 0 个/);assert.equal(h.get('wordBatchDelete').disabled,true);assert.equal(h.get('wordClearSelection').disabled,true);
});
