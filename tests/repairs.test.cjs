const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const app=readFileSync(path.join(__dirname,'../app.js'),'utf8');
const shared=app.slice(app.indexOf('function walkTextOutsideMath'),app.indexOf('function slug'))+
  app.slice(app.indexOf('function fieldBody'),app.indexOf("['wrongMethod','correctMethod','errorNote'].forEach"));
const moduleSource=readFileSync(path.join(__dirname,'../repairs.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const legacy='逆矩阵与转置的关系 错误方式 ||| 将 $A^TA=|A|E$ 处理\r\n正确方式 ||| 应先求逆\r\n错误位置说明 ||| 第一行';
const seed=overrides=>({id:'mistake-1',user_id:'user-1',tags:[' 原正常标签 ',legacy,'伴随矩阵性质 $AA^*=|A|E$'],wrong_method:null,correct_method:null,error_note:null,marker_x:null,marker_y:null,...overrides});

function harness(options={}){
  const nodes=new Map(),uploads=[],removals=[],writes=[],events=[],raw=new Map();
  let database=seed(options.row),context;
  class Element{
    constructor(tag='div'){this.tagName=tag.toUpperCase();this.children=[];this.listeners={};this.classes=new Set();this.value='';this.dataset={};this.disabled=false;this.open=false;this.textContent='';this.classList={add:(...v)=>v.forEach(x=>this.classes.add(x)),remove:(...v)=>v.forEach(x=>this.classes.delete(x)),toggle:(v,on)=>{if(on===undefined)on=!this.classes.has(v);on?this.classes.add(v):this.classes.delete(v);return on},contains:v=>this.classes.has(v)}}
    set id(value){this._id=value;nodes.set(value,this)}get id(){return this._id}
    set className(value){this.classes=new Set(value.split(/\s+/))}
    append(...children){children.forEach(child=>{child.parent=this;this.children.push(child)})}
    replaceChildren(...children){this.children=[];this.textContent='';this.append(...children)}
    setAttribute(){}
    addEventListener(name,handler){(this.listeners[name]??=[]).push(handler)}
    focus(options){document.activeElement=this;this.focusOptions=options}
    closest(selector){return selector==='.hidden'?(this.classes.has('hidden')?this:this.parent?.closest(selector)):null}
    querySelectorAll(){const output=[];const visit=node=>{for(const child of node.children){if(['BUTTON','SELECT','TEXTAREA'].includes(child.tagName))output.push(child);visit(child)}};visit(this);return output}
    querySelector(selector){const visit=node=>{for(const child of node.children){if(selector.startsWith('.')&&child.classes.has(selector.slice(1)))return child;const nested=visit(child);if(nested)return nested}return null};return visit(this)}
    click(){return this.onclick?.({target:this})}
  }
  const get=id=>{if(!nodes.has(id)){const el=new Element();el.id=id}return nodes.get(id)};
  const document={activeElement:null,getElementById:get,createElement:tag=>new Element(tag)};
  const sb={
    from(table){
      assert.equal(table,'mistakes');let operation='select',patch,filters=[],executed;
      const run=async()=>{
        events.push(operation);
        if(operation==='select'){if(options.failRead)return {error:{message:'read'},data:null};await options.duringRead?.(api);return {data:[copy(database)],error:null}}
        await options.beforeUpdate?.(api);
        if(options.failUpdate)return {data:null,error:{message:'network'}};
        const match=filters.every(([kind,key,value])=>key==='tags'?context.window.LegacyRepair.arrayLiteral(database.tags)===value:kind==='is'?database[key]==null:database[key]===value);
        if(!match)return {data:[],error:null};
        writes.push(copy(patch));database={...database,...copy(patch)};
        return {data:[copy(database)],error:null};
      };
      const query={select(){return query},eq(key,value){filters.push(['eq',key,value]);return query},is(key,value){filters.push(['is',key,value]);return query},update(value){operation='update';patch=copy(value);return query},then(resolve,reject){executed??=run();return executed.then(resolve,reject)}};
      return query;
    },
    storage:{from(bucket){assert.equal(bucket,'mistake-images');return {
      async upload(filePath,file,uploadOptions){events.push('upload');uploads.push({path:filePath,text:await file.text(),options:uploadOptions});await options.afterUpload?.(api);return options.failUpload?{error:{message:'storage'}}:{data:{path:filePath},error:null}},
      async remove(paths){events.push('remove');removals.push(...paths);return {error:null}},
      async list(prefix,listOptions){events.push('list');api.lastList={prefix,options:listOptions};return {data:uploads.map(item=>({name:item.path.split('/').at(-1),created_at:'2026-10-12T00:00:00Z'})),error:null}},
      async download(filePath){events.push('download');return {data:new Blob([uploads.find(item=>item.path===filePath)?.text||'']),error:null}}
    }}}
  };
  context=vm.createContext({window:{},document,Blob,Date,JSON,Set,Map,console,crypto:{randomUUID:()=>`archive-${uploads.length+1}`},$:get,
    sb,user:{id:'user-1'},cache:{mistakes:[copy(database)]},currentMistake:copy(database),savedDetailDraft:null,
    readDetailDraft:()=>({...context.detailDraftFromRow(context.currentMistake),wrong_method:context.getRawEditor('wrongMethod'),correct_method:context.getRawEditor('correctMethod'),error_note:context.getRawEditor('errorNote')}),
    detailDraftFromRow:row=>({id:row.id,wrong_method:row.wrong_method??'',correct_method:row.correct_method??'',error_note:row.error_note??'',marker_x:row.marker_x??null,marker_y:row.marker_y??null}),
    setRawEditor:(id,text)=>{get(id).value=String(text??'');raw.set(id,{value:get(id).value,text:String(text??'')})},
    getRawEditor:id=>{const source=raw.get(id);return source?.value===get(id).value?source.text:get(id).value},
    renderSafeMath:(node,text)=>{node.textContent=String(text??'')},refreshForUpdate:()=>events.push('refresh'),
    toast:text=>api.toasts.push(text),guardDraftSave:action=>action,
    loadAll:async()=>{events.push('loadAll');await options.duringLoad?.(api);context.cache.mistakes=[copy(database)]},
    openDetail:async id=>{events.push('openDetail');assert.equal(id,database.id);context.currentMistake=copy(database);for(const [key,id] of [['wrong_method','wrongMethod'],['correct_method','correctMethod'],['error_note','errorNote']])context.setRawEditor(id,database[key]);context.savedDetailDraft=context.detailDraftFromRow(database);context.window.LegacyRepair.render(database)},
    renderDetailTags:tags=>{events.push('renderDetailTags');api.renderedTags=copy(tags)}
  });
  const api={context,get,uploads,removals,writes,events,toasts:[],get database(){return database},set database(value){database=value},open(){context.window.LegacyRepair.open()},confirm(){return get('repairConfirm').click()},choices(key,mode,text){get('repairChoice-'+key).value=mode;if(text!==undefined)get('repairManual-'+key).value=text}};
  const sheet=new Element();sheet.className='repair-sheet';sheet.scrollTop=0;get('repairModal').append(sheet);api.sheet=sheet;
  vm.runInContext(shared+moduleSource,context);
  context.savedDetailDraft=context.detailDraftFromRow(database);
  for(const [key,id] of [['wrong_method','wrongMethod'],['correct_method','correctMethod'],['error_note','errorNote']])context.setRawEditor(id,database[key]);
  context.setRawEditor('aiBackfillText','');context.window.LegacyRepair.init();
  return api;
}

test('reliable legacy tag extracts named bodies and preserves normal raw tags and their order',()=>{
  const h=harness(),original=seed(),plan=h.context.window.LegacyRepair.buildPlan(original);
  assert.deepEqual(copy(plan.tags),[' 原正常标签 ','逆矩阵与转置的关系','伴随矩阵性质 $AA^*=|A|E$']);
  assert.equal(plan.removed[0].raw,legacy);assert.equal(plan.values.wrong_method[0],'将 $A^TA=|A|E$ 处理');
  assert.deepEqual(original,seed());assert.equal(plan.original.tags[1],legacy);
});
test('all four math delimiter forms retain semicolons and newlines inside knowledge formulas',()=>{
  const h=harness();
  for(const formula of ['$x;y$','$$x;y\n+z$$','\\(x;y\\)','\\[x;y\n+z\\]']){
    const raw=`性质 ${formula}；矩阵求逆 错误方式 ||| 误用 α\r\n正确方式 ||| 保留 Unicode ∑`;
    const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[raw]}));
    assert.deepEqual(copy(plan.tags),[`性质 ${formula}`,'矩阵求逆']);assert.equal(plan.values.wrong_method[0],'误用 α');
  }
});
test('duplicates, malformed math, corruption, prose prefixes and unlabeled bodies are not guessed',()=>{
  const h=harness();
  const invalid=[legacy+'\n错误方式 ||| 重复','矩阵 $x 错误方式 ||| 误用','首先将矩阵求逆 错误方式 ||| 误用','这是整段旧正文，没有字段名。','错误方式 ||| 无知识点'];
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:invalid}));
  assert.equal(plan.removed.length,0);assert.deepEqual(copy(plan.tags),invalid);assert.equal(plan.unresolved.length,invalid.length);
});
test('quoted examples and field names inside formulas are preserved as body text',()=>{
  const h=harness();
  const raw='矩阵 错误方式 ||| 示例“正确方式 ||| 文本”与 $\\text{错误位置说明 ||| 公式}$\n正确方式 ||| 正式方法';
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[raw]}));
  assert.equal(plan.removed.length,1);assert.equal(plan.values.wrong_method[0],'示例“正确方式 ||| 文本”与 $\\text{错误位置说明 ||| 公式}$');
});
test('multiple old tags expose all extracted alternatives instead of picking one',()=>{
  const h=harness(),second='转置性质 错误方式 ||| 第二种错误\n正确方式 ||| 第二种解法';
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[legacy,second]}));
  assert.deepEqual(copy(plan.values.wrong_method),['将 $A^TA=|A|E$ 处理','第二种错误']);
  const patch=h.context.window.LegacyRepair.choosePatch(plan,h.context.window.LegacyRepair.defaultChoices(plan));
  assert.equal(patch.wrong_method,'将 $A^TA=|A|E$ 处理\n\n第二种错误');
});
test('existing fields including whitespace default to keep; manual merges retain exact raw text',()=>{
  const h=harness(),api=h.context.window.LegacyRepair;
  const plan=api.buildPlan(seed({wrong_method:' 原分析\r\n ',correct_method:' '}));
  const choices=api.defaultChoices(plan);assert.equal(choices.wrong_method.mode,'keep');assert.equal(choices.correct_method.mode,'keep');
  const kept=api.choosePatch(plan,choices);assert.equal(Object.hasOwn(kept,'wrong_method'),false);assert.equal(Object.hasOwn(kept,'correct_method'),false);
  choices.wrong_method={mode:'manual',manual:'  手动合并\r\nα $x_1$  '};
  assert.equal(api.choosePatch(plan,choices).wrong_method,'  手动合并\r\nα $x_1$  ');
  choices.wrong_method.manual='损坏 �';assert.throws(()=>api.choosePatch(plan,choices),/损坏字符/);
});
test('array CAS literal escapes quotes, backslashes, commas, braces and literal NULL',()=>{
  const api=harness().context.window.LegacyRepair;
  assert.equal(api.arrayLiteral(['a,b','{x}','"quote"','\\alpha','NULL',null]),'{'+'"a,b","{x}","\\"quote\\"","\\\\alpha","NULL",NULL'+'}');
});
test('array CAS literal keeps Unicode, LaTeX and newlines without a lossy escape rewrite',()=>{
  const api=harness().context.window.LegacyRepair;
  assert.equal(api.arrayLiteral(['矩阵 $\\alpha^T=-A$','希腊 α ∑ 𝛽','原文\r\n另一行']),'{'+'"矩阵 $\\\\alpha^T=-A$","希腊 α ∑ 𝛽","原文\r\n另一行"'+'}');
});
test('explicit knowledge header is accepted and untouched abnormal text stays neutral in preview',()=>{
  const h=harness({row:{tags:['知识点 ||| 矩阵求逆\n错误方式 ||| 错误','无法可靠解释的异常分析正文。']}});
  const plan=h.context.window.LegacyRepair.buildPlan(h.database);assert.equal(plan.removed.length,1);h.open();
  const items=h.get('repairKeptTags').children;
  assert.equal(items[0].classes.has('repair-preview-item'),true);assert.equal(items[1].classes.has('repair-raw-item'),true);assert.equal(items[1].classes.has('repair-preview-item'),false);
  assert.equal(h.get('detailOriginalData').textContent,'');h.context.window.LegacyRepair.render(h.database);assert.equal(h.get('detailOriginalData').textContent,JSON.stringify(h.database,null,2));
});
test('opening and closing preview never writes; preview blocks PWA refresh',()=>{
  const h=harness();h.open();assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);
  h.context.window.LegacyRepair.close();assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),false);assert.equal(h.writes.length,0);assert.equal(h.uploads.length,0);
});
test('each new repair preview resets the reused sheet to its beginning without focus scrolling',()=>{
  const h=harness();h.sheet.scrollTop=700;h.open();assert.equal(h.sheet.scrollTop,0);assert.deepEqual(copy(h.get('repairClose').focusOptions),{preventScroll:true});
  h.sheet.scrollTop=420;h.context.window.LegacyRepair.close();h.open();assert.equal(h.sheet.scrollTop,0);assert.equal(h.writes.length,0);
});
test('unsaved detail and AI input block repair without losing their raw content',()=>{
  for(const id of ['wrongMethod','aiBackfillText']){
    const h=harness();h.get(id).value=' 新输入 ';h.open();assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),false);assert.equal(h.get(id).value,' 新输入 ');assert.match(h.toasts.at(-1),/先保存/);
  }
});
test('confirmation backs up complete original before owner-scoped CAS update and refreshes detail',async()=>{
  const h=harness();h.open();await h.confirm();
  assert.equal(h.writes.length,1);assert.equal(h.uploads.length,1);assert.ok(h.events.indexOf('upload')<h.events.indexOf('update'));
  const backup=JSON.parse(h.uploads[0].text);assert.deepEqual(backup.original.tags,seed().tags);assert.equal(backup.original.wrong_method,null);assert.deepEqual(backup.proposed,h.writes[0]);
  assert.match(h.uploads[0].path,/^user-1\/legacy-repairs\/mistake-1\/.+\.json$/);assert.equal(h.uploads[0].options.upsert,false);
  assert.deepEqual(h.database.tags,[' 原正常标签 ','逆矩阵与转置的关系','伴随矩阵性质 $AA^*=|A|E$']);assert.equal(h.events.includes('openDetail'),true);assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),false);assert.equal(h.removals.length,0);
});
test('explicit selections preserve existing fields and persist manual exact merges',async()=>{
  const h=harness({row:{wrong_method:' 原有分析 ',correct_method:'原有解法'}});h.open();h.choices('correct_method','manual','  原有解法\r\n旧解法  ');await h.confirm();
  assert.equal(h.database.wrong_method,' 原有分析 ');assert.equal(h.database.correct_method,'  原有解法\r\n旧解法  ');assert.equal(Object.hasOwn(h.writes[0],'wrong_method'),false);
});
test('fresh-row conflict prevents backup and database writes while preserving preview',async()=>{
  const h=harness();h.open();h.database={...h.database,wrong_method:'另一设备'};await h.confirm();
  assert.equal(h.uploads.length,0);assert.equal(h.writes.length,0);assert.match(h.get('repairMessage').textContent,/其他设备/);assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);
});
test('Storage failure does not update data or claim repair succeeded',async()=>{
  const h=harness({failUpload:true});h.open();await h.confirm();assert.equal(h.writes.length,0);assert.deepEqual(h.database.tags,seed().tags);assert.match(h.get('repairMessage').textContent,/备份失败/);assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);
});
test('change between fresh read and CAS returns no rows, removes only own archive and keeps preview',async()=>{
  const h=harness({beforeUpdate:api=>{api.database={...api.database,error_note:'另一设备位置'}}});h.open();await h.confirm();
  assert.equal(h.writes.length,0);assert.deepEqual(h.removals,[h.uploads[0].path]);assert.match(h.get('repairMessage').textContent,/其他设备/);assert.deepEqual(h.database.tags,seed().tags);
});
test('detail editing or switching account during backup aborts without clobbering input',async()=>{
  for(const change of [api=>{api.get('wrongMethod').value='新编辑'},api=>{api.context.user={id:'other-user'}}]){
    const h=harness({afterUpload:change});h.open();await h.confirm();assert.equal(h.writes.length,0);assert.deepEqual(h.removals,[h.uploads[0].path]);assert.match(h.get('repairMessage').textContent,/改变/);
  }
});
test('uncertain database response retains archive and reports unconfirmed result',async()=>{
  const h=harness({failUpdate:true});h.open();await h.confirm();assert.equal(h.removals.length,0);assert.match(h.get('repairMessage').textContent,/结果未确认/);assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);
});
test('new edits during update remain in editor and saved baseline reflects persisted data',async()=>{
  const h=harness({beforeUpdate:api=>{api.get('wrongMethod').value='同步期间的新草稿'}});h.open();await h.confirm();
  assert.equal(h.writes.length,1);assert.equal(h.get('wrongMethod').value,'同步期间的新草稿');assert.equal(h.context.savedDetailDraft.wrong_method,'将 $A^TA=|A|E$ 处理');assert.equal(h.events.includes('openDetail'),false);
});
test('account clear during in-flight update cannot open a new preview or change the new account UI',async()=>{
  const h=harness({beforeUpdate:api=>{
    api.context.window.LegacyRepair.clear();api.context.user={id:'user-2'};
    api.context.currentMistake=seed({id:'mistake-2',user_id:'user-2'});api.context.savedDetailDraft=api.context.detailDraftFromRow(api.context.currentMistake);
    api.open();assert.equal(api.context.window.LegacyRepair.hasUnsavedChanges(),true);
  }});h.open();await h.confirm();
  assert.equal(h.writes.length,1);assert.equal(h.events.includes('loadAll'),false);assert.equal(h.context.currentMistake.id,'mistake-2');assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),false);assert.equal(h.toasts.some(value=>value.includes('旧数据已修复')),false);
});
test('new edits during loadAll are preserved instead of reopening detail',async()=>{
  const h=harness({duringLoad:api=>{api.get('correctMethod').value='同步时另一新编辑'}});h.open();await h.confirm();assert.equal(h.get('correctMethod').value,'同步时另一新编辑');assert.equal(h.events.includes('openDetail'),false);
});
test('advanced archive reads only owner/mistake prefix and renders backup JSON as literal text',async()=>{
  const h=harness();h.open();await h.confirm();await h.get('loadRepairArchives').click();
  assert.equal(h.lastList.prefix,'user-1/legacy-repairs/mistake-1');
  const details=h.get('repairArchives').children[0];details.open=true;await details.listeners.toggle[0]();
  assert.equal(details.children[1].textContent,h.uploads[0].text);assert.match(details.children[1].textContent,/修复前原文备份/);
});
test('concatenated legacy fields split correct method and location at explicit triple-pipe boundaries',()=>{
  const h=harness(),raw='知识点|||逆矩阵与转置的关系|||错误方式|||将 $A^TA=|A|E$ 处理|||正确方式|||应先核对 α 与 $AA^*=|A|E$|||错误位置说明|||第一行';
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:['  原正常标签  ',raw,'乘积矩阵求逆']}));
  assert.deepEqual(copy(plan.tags),['  原正常标签  ','逆矩阵与转置的关系','乘积矩阵求逆']);
  assert.deepEqual(copy(plan.values.wrong_method),['将 $A^TA=|A|E$ 处理']);assert.deepEqual(copy(plan.values.correct_method),['应先核对 α 与 $AA^*=|A|E$']);assert.deepEqual(copy(plan.values.error_note),['第一行']);
  assert.equal(plan.values.correct_method[0].includes('错误位置说明'),false);assert.equal(plan.original.tags[1],raw);
});
test('headings allow ordinary whitespace and CRLF before pipes without trimming body whitespace',()=>{
  const h=harness(),wrong='  原文\r\nα ∑ 𝛽\r\n  ',correct='  应先\r\n$A^T$\r\n  ',location='  第一行\r\n  ';
  const raw=`知识点\r\n |||  矩阵求逆\r\n错误方式 \r\n\t||| ${wrong}\r\n正确方式\r\n||| ${correct}\r\n错误位置说明 \r\n ||| ${location}`;
  const parsed=h.context.parseBackfill(raw);assert.equal(parsed['错误方式'],wrong);assert.equal(parsed['正确方式'],correct);assert.equal(parsed['错误位置说明'],location);
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[raw]}));assert.deepEqual(copy(plan.tags),['矩阵求逆']);assert.equal(plan.values.correct_method[0],correct);assert.equal(plan.values.error_note[0],location);
  const unicodeWhitespace=h.context.parseBackfill('正确方式\u00a0|||应先检查|||\u3000错误位置说明\u00a0|||第一行');assert.equal(unicodeWhitespace['正确方式'],'应先检查');assert.equal(unicodeWhitespace['错误位置说明'],'第一行');
});
test('sentence punctuation is a heading boundary while a heading inside a word stays literal',()=>{
  const h=harness();
  for(const boundary of ['。','；',';','.','！','？','!','?','……']){
    const parsed=h.context.parseBackfill(`正确方式|||应先核对${boundary}错误位置说明|||第一行`);
    assert.equal(parsed['正确方式'],`应先核对${boundary}`);assert.equal(parsed['错误位置说明'],'第一行');
  }
  const literal='说明词内错误位置说明|||是原始正文';assert.equal(h.context.parseBackfill('正确方式|||'+literal)['正确方式'],literal);
});
test('a real legacy analysis ending in an unspaced ellipsis keeps punctuation and separates location',()=>{
  const h=harness(),raw='逆矩阵与转置的关系 错误方式|||将 $A^TA=|A|E$ 处理……正确方式|||应先核对 $AA^*=|A|E$……错误位置说明|||第一行';
  const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[' 原正常标签 ',raw]}));
  assert.equal(plan.removed.length,1);assert.deepEqual(copy(plan.tags),[' 原正常标签 ','逆矩阵与转置的关系']);assert.equal(plan.values.wrong_method[0],'将 $A^TA=|A|E$ 处理……');assert.equal(plan.values.correct_method[0],'应先核对 $AA^*=|A|E$……');assert.equal(plan.values.error_note[0],'第一行');assert.equal(plan.original.tags[1],raw);
});
test('explicit-looking pipe headings inside four formula forms stay exact body source',()=>{
  const h=harness();
  for(const [open,close] of [['$','$'],['$$','$$'],['\\(','\\)'],['\\[','\\]']]){
    const formula=open+'\\text{|||错误位置说明\r\n||| 公式原文};α'+close;
    const correct='  先计算 '+formula+'\r\n再验证 ∑  ',raw='知识点|||矩阵|||错误方式|||误用|||正确方式||| '+correct+'|||错误位置说明|||第二行';
    const parsed=h.context.parseBackfill(raw);assert.equal(parsed['正确方式'],correct);assert.equal(parsed['错误位置说明'],'第二行');
    const plan=h.context.window.LegacyRepair.buildPlan(seed({tags:[raw]}));assert.equal(plan.values.correct_method[0],correct);assert.equal(plan.values.error_note[0],'第二行');
  }
});
test('quoted and escaped pipe headings stay literal and repeated headings still reject',()=>{
  const h=harness(),body='“|||错误位置说明||| 中文引用” "|||错误位置说明||| ASCII" \\错误位置说明||| 转义';
  assert.equal(h.context.parseBackfill('正确方式|||'+body)['正确方式'],body);
  assert.deepEqual(copy(h.context.parseBackfill('正确方式|||一|||错误位置说明|||二|||错误位置说明|||三')),{});
});
test('damaged legacy body previews exact source and requires explicit consent before any cloud action',async()=>{
  const raw='知识点|||矩阵求逆|||错误方式|||误用� α\r\n第二行|||正确方式|||应先核对� $AA^*=|A|E$|||错误位置说明|||第一行�';
  const h=harness({row:{tags:[' 原正常标签 ',raw],wrong_method:' 已有分析 ',correct_method:null}});h.open();
  assert.match(h.get('repairDamageNotice').textContent,/原始数据存在损坏字符，请人工确认后再保存/);assert.equal(h.get('repairDamageNotice').classes.has('hidden'),false);assert.equal(h.get('repairDamageAck').checked,false);
  assert.equal(h.get('repairChoice-wrong_method').value,'keep');await h.confirm();assert.equal(h.uploads.length,0);assert.equal(h.writes.length,0);
  h.get('repairDamageAck').checked=true;await h.confirm();assert.equal(h.writes.length,1);assert.equal(h.database.wrong_method,' 已有分析 ');assert.equal(h.database.correct_method,'应先核对� $AA^*=|A|E$');assert.equal(h.database.error_note,'第一行�');
  const archive=JSON.parse(h.uploads[0].text);assert.equal(archive.original.tags[1],raw);assert.equal(archive.damage_acknowledged,true);assert.equal(archive.proposed.correct_method,'应先核对� $AA^*=|A|E$');
});
test('short damaged knowledge stays abnormal rather than becoming a normal chip',async()=>{
  const h=harness({row:{tags:[' 原正常标签 ','矩阵�求逆|||错误方式|||误用|||正确方式|||应先求逆|||错误位置说明|||第一步']}});h.open();
  const retained=h.get('repairKeptTags').children;assert.equal(retained[1].textContent,'矩阵�求逆');assert.equal(retained[1].classes.has('repair-raw-item'),true);assert.equal(retained[1].classes.has('repair-preview-item'),false);
  h.get('repairDamageAck').checked=true;await h.confirm();assert.deepEqual(h.database.tags,[' 原正常标签 ','矩阵�求逆']);
});
test('consent resets on new preview and manual changes; newly injected damage is rejected even with acknowledgement',async()=>{
  const h=harness({row:{tags:['矩阵|||错误方式|||原错误�|||正确方式|||正常方法']}});h.open();h.get('repairDamageAck').checked=true;
  h.choices('wrong_method','manual','补充\r\n原错误�');h.get('repairManual-wrong_method').listeners.input[0]();assert.equal(h.get('repairDamageAck').checked,false);
  h.context.window.LegacyRepair.close();h.open();assert.equal(h.get('repairDamageAck').checked,false);
  h.choices('correct_method','manual','新引入�损坏');h.get('repairDamageAck').checked=true;await h.confirm();assert.equal(h.uploads.length,0);assert.equal(h.writes.length,0);assert.match(h.get('repairMessage').textContent,/新的损坏字符/);
});
test('manual merge may carry acknowledged intact damaged blocks but cannot save unpaired UTF-16',()=>{
  const h=harness(),api=h.context.window.LegacyRepair,plan=api.buildPlan(seed({tags:['矩阵|||错误方式|||原错误�']})),choices=api.defaultChoices(plan);
  choices.wrong_method={mode:'manual',manual:'新增解释\r\n原错误�\r\n结束'};
  assert.equal(api.choosePatch(plan,choices,{acknowledgeDamage:true}).wrong_method,choices.wrong_method.manual);
  choices.wrong_method.manual='原错误�\ud800';assert.throws(()=>api.choosePatch(plan,choices,{acknowledgeDamage:true}),/无法保存的 Unicode/);
});
test('revoking damaged-source consent during backup aborts CAS and removes only this request archive',async()=>{
  const h=harness({row:{tags:['矩阵|||错误方式|||原错误�']},afterUpload:api=>{api.get('repairDamageAck').checked=false}});h.open();h.get('repairDamageAck').checked=true;await h.confirm();assert.equal(h.writes.length,0);assert.deepEqual(h.removals,[h.uploads[0].path]);assert.match(h.get('repairMessage').textContent,/人工确认/);
});
test('manual changes during fresh read retain preview and abort before archive upload',async()=>{
  const h=harness({duringRead:api=>{assert.equal(api.get('repairManual-wrong_method').disabled,true);api.get('repairManual-wrong_method').value='读取期间新合并'}});h.open();h.choices('wrong_method','manual','提交的合并');await h.confirm();
  assert.equal(h.uploads.length,0);assert.equal(h.writes.length,0);assert.equal(h.get('repairManual-wrong_method').value,'读取期间新合并');assert.match(h.get('repairMessage').textContent,/预览已改变/);assert.equal(h.get('repairManual-wrong_method').disabled,false);
});
test('changed damaged manual merge and renewed acknowledgement during upload cannot submit old patch',async()=>{
  const h=harness({row:{tags:['矩阵|||错误方式|||原错误�']},afterUpload:api=>{
    assert.equal(api.get('repairDamageAck').disabled,true);api.get('repairManual-wrong_method').value='再次手动合并\r\n原错误�';api.get('repairDamageAck').checked=true;
  }});h.open();h.choices('wrong_method','manual','最初合并\r\n原错误�');h.get('repairDamageAck').checked=true;await h.confirm();
  assert.equal(h.writes.length,0);assert.deepEqual(h.removals,[h.uploads[0].path]);assert.equal(h.get('repairManual-wrong_method').value,'再次手动合并\r\n原错误�');assert.match(h.get('repairMessage').textContent,/预览已改变/);assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);assert.equal(h.get('repairDamageAck').disabled,false);
});
test('unexpected programmatic manual change after CAS starts keeps preview text after applied update',async()=>{
  const h=harness({beforeUpdate:api=>{assert.equal(api.get('repairManual-wrong_method').disabled,true);api.get('repairManual-wrong_method').value='CAS期间的后续合并'}});h.open();h.choices('wrong_method','manual','确认提交');await h.confirm();
  assert.equal(h.database.wrong_method,'确认提交');assert.equal(h.get('repairManual-wrong_method').value,'CAS期间的后续合并');assert.equal(h.context.window.LegacyRepair.hasUnsavedChanges(),true);assert.equal(h.get('repairModal').classes.has('hidden'),false);assert.match(h.get('repairMessage').textContent,/后续输入已保留/);
});
