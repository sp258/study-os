/* Old-tag repair is explicit, previewed and backed up before any database write. */
window.LegacyRepair=(()=>{
  const fields=[['wrong_method','错误方式'],['correct_method','正确方式'],['error_note','错误位置说明']];
  let preview=null,saving=false,returnFocus=null,archiveToken=0;
  const clone=value=>JSON.parse(JSON.stringify(value));
  const sourceSnapshot=row=>({id:row.id,user_id:row.user_id,tags:clone(row.tags||[]),...Object.fromEntries(fields.map(([key])=>[key,row[key]??null]))});
  const sameSource=(left,right)=>JSON.stringify(sourceSnapshot(left))===JSON.stringify(sourceSnapshot(right));
  const plain=value=>String(value??'');
  const hasUnpairedSurrogate=value=>/[\uD800-\uDFFF]/u.test(plain(value));
  function extractTag(raw){
    if(typeof raw!=='string'||hasUnpairedSurrogate(raw)||walkTextOutsideMath(raw,()=>{}))return null;
    const source=/^\s*知识点\s*\|\|\|/u.test(raw)?raw:'知识点 ||| '+raw;
    const parsed=parseBackfill(source);
    if(!Object.hasOwn(parsed,'知识点')||!fields.some(([,label])=>Object.hasOwn(parsed,label)&&parsed[label].trim()))return null;
    const concepts=splitTextTags(parsed['知识点'],'；;\r\n');
    if(!concepts.length||concepts.some(tag=>{
      const reason=classifyKnowledgeTag(tag).reason;
      if(!reason)return false;
      if(reason!=='damaged')return true;
      // A short damaged concept remains an abnormal tag, never a normal chip.
      // Validate its structure without replacing or guessing any character.
      let outside='';walkTextOutsideMath(tag,(_i,ch)=>{outside+=ch});
      return /错误方式|正确方式|错误位置说明|\|\|\||[\r\n。！？!?]/u.test(outside)||Array.from(outside).length>40||Array.from(tag).length>260;
    }))return null;
    return {concepts,values:Object.fromEntries(fields.filter(([,label])=>Object.hasOwn(parsed,label)).map(([key,label])=>[key,parsed[label]]))};
  }
  function buildPlan(row){
    const tags=[],removed=[],unresolved=[],values=Object.fromEntries(fields.map(([key])=>[key,[]]));
    for(const [index,tag] of (Array.isArray(row.tags)?row.tags:[]).entries()){
      if(!classifyKnowledgeTag(tag).reason){tags.push(tag);continue}
      const extracted=extractTag(tag);
      if(!extracted){tags.push(tag);unresolved.push({index,raw:tag});continue}
      tags.push(...extracted.concepts);removed.push({index,raw:tag,concepts:extracted.concepts});
      for(const [key,value] of Object.entries(extracted.values)){
        if(!values[key].includes(value))values[key].push(value);
      }
    }
    const original=sourceSnapshot(row),damaged=[...original.tags,...fields.map(([key])=>original[key])].some(hasDamagedText);
    return {original,tags,removed,unresolved,values,damaged};
  }
  function defaultChoices(plan){
    return Object.fromEntries(fields.map(([key])=>[key,{
      mode:plain(plan.original[key]).length||!plan.values[key].length?'keep':'extracted',
      manual:[plain(plan.original[key]),...plan.values[key]].filter(value=>value.length).join('\n\n')
    }]));
  }
  function choosePatch(plan,choices,{acknowledgeDamage=false}={}){
    if([...plan.tags,...fields.map(([key])=>plan.original[key])].some(hasUnpairedSurrogate))throw new Error('原文含无法保存的 Unicode 字符，请先人工核对');
    if(plan.damaged&&!acknowledgeDamage)throw new Error('原始数据存在损坏字符，请人工确认后再保存');
    const patch={tags:clone(plan.tags)};
    for(const [key] of fields){
      const choice=choices[key];
      if(!choice||choice.mode==='keep')continue;
      if(choice.mode==='extracted'&&plan.values[key].length)patch[key]=plan.values[key].join('\n\n');
      else if(choice.mode==='manual')patch[key]=plain(choice.manual);
      else throw new Error('请选择有效的修复方式');
      if(hasUnpairedSurrogate(patch[key]))throw new Error('合并内容含无法保存的 Unicode 字符，请先核对原文');
      if(hasDamagedText(patch[key])){
        const allowed=[plain(plan.original[key]),...plan.values[key]].filter(hasDamagedText),covered=new Set();
        // Only unchanged damaged source blocks can be carried through a manual
        // merge. This validation never changes the text that will be saved.
        for(const source of allowed){
          for(let start=patch[key].indexOf(source);start>=0;start=patch[key].indexOf(source,start+1)){
            for(let i=0;i<source.length;i++)if(source[i]==='\uFFFD')covered.add(start+i);
          }
        }
        if(!plan.damaged||!acknowledgeDamage||Array.from(patch[key].matchAll(/\uFFFD/g)).some(match=>!covered.has(match.index)))throw new Error('合并内容含新的损坏字符，请核对原文；只可人工确认保留原始损坏段落');
      }
    }
    return patch;
  }
  // PostgREST eq on a text[] accepts a PostgreSQL array literal. Quote every
  // value and escape both backslashes and quotes; commas/braces stay literal.
  function arrayLiteral(values){
    return '{'+values.map(value=>value===null?'NULL':'"'+String(value).replace(/\\/g,'\\\\').replace(/"/g,'\\"')+'"').join(',')+'}';
  }
  function detailHasEdits(){
    if(!currentMistake)return false;
    if(getRawEditor('aiBackfillText').trim())return true;
    return !savedDetailDraft||savedDetailDraft.id!==currentMistake.id||JSON.stringify(readDetailDraft())!==JSON.stringify(savedDetailDraft);
  }
  const detailFingerprint=()=>JSON.stringify({id:currentMistake?.id,draft:currentMistake?readDetailDraft():null,ai:getRawEditor('aiBackfillText')});
  function message(text){if($('repairMessage'))$('repairMessage').textContent=text}
  function render(row){
    archiveToken++;
    if(!row)return clear();
    const plan=buildPlan(row),count=plan.removed.length;
    $('repairAvailability').textContent=count?`检测到 ${count} 条可修复的旧版异常数据`:plan.unresolved.length?'其余异常标签无法可靠解析，请核对原文后手动处理。':'';
    $('repairLegacyData').classList.toggle('hidden',!count);
    $('repairAvailability').classList.toggle('hidden',!count&&!plan.unresolved.length);
    $('detailOriginalData').textContent=JSON.stringify(row,null,2);
    $('repairArchives').replaceChildren();
    $('detailRawData').open=false;
  }
  function make(tag,text,className){const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node}
  function drawPreview(plan){
    $('repairDamageNotice').textContent=plan.damaged?'原始数据存在损坏字符，请人工确认后再保存':'';
    $('repairDamageNotice').classList.toggle('hidden',!plan.damaged);
    $('repairDamageConsent').classList.toggle('hidden',!plan.damaged);
    $('repairDamageAck').checked=false;
    $('repairKeptTags').replaceChildren();
    for(const tag of plan.tags){
      const abnormal=Boolean(classifyKnowledgeTag(tag).reason),node=make('div',undefined,abnormal?'repair-raw-item':'repair-preview-item');
      renderSafeMath(node,tag);$('repairKeptTags').append(node);
    }
    if(plan.unresolved.length)$('repairKeptTags').append(make('p','无法可靠解析的异常原文仍保留，不会猜测或删除。','muted'));
    $('repairRemovedTags').replaceChildren();
    for(const item of plan.removed){const node=make('div',undefined,'repair-raw-item');renderSafeMath(node,item.raw);$('repairRemovedTags').append(node)}
    $('repairFields').replaceChildren();
    const choices=defaultChoices(plan);
    for(const [key,label] of fields){
      const section=make('section',undefined,'repair-field');section.append(make('h3',label));
      const columns=make('div',undefined,'repair-compare');
      const existing=make('div');existing.append(make('h4','现有内容'));
      const existingBody=make('div',undefined,'repair-field-body');renderSafeMath(existingBody,plan.original[key]??'（空）');existing.append(existingBody);
      const extracted=make('div');extracted.append(make('h4',plan.values[key].length>1?'旧数据提取内容（多条，按原顺序）':'旧数据提取内容'));
      for(const value of plan.values[key]){const node=make('div',undefined,'repair-field-body');renderSafeMath(node,value);extracted.append(node)}
      if(!plan.values[key].length)extracted.append(make('p','未从旧标签提取此字段','muted'));
      columns.append(existing,extracted);section.append(columns);
      const selectLabel=make('label','处理方式');selectLabel.htmlFor='repairChoice-'+key;
      const select=make('select');select.id='repairChoice-'+key;select.dataset.repairField=key;
      for(const [value,text] of [['keep','保留现有'],['extracted','使用旧数据'],['manual','手动合并']]){
        const option=make('option',text);option.value=value;if(value==='extracted'&&!plan.values[key].length)option.disabled=true;select.append(option);
      }
      select.value=choices[key].mode;
      const textarea=make('textarea');textarea.id='repairManual-'+key;textarea.rows=5;textarea.setAttribute('aria-label',label+'手动合并');section.append(selectLabel,select,textarea);
      $('repairFields').append(section);setRawEditor(textarea.id,choices[key].manual);
      if(typeof registerRawPasteEditor==='function')registerRawPasteEditor(textarea);
      textarea.classList.toggle('hidden',select.value!=='manual');
      const resetConsent=()=>{if(plan.damaged)$('repairDamageAck').checked=false;refreshForUpdate()};
      select.addEventListener('change',()=>{textarea.classList.toggle('hidden',select.value!=='manual');resetConsent()});
      textarea.addEventListener('input',resetConsent);
    }
  }
  function readChoices(){return Object.fromEntries(fields.map(([key])=>[key,{mode:$('repairChoice-'+key).value,manual:getRawEditor('repairManual-'+key)}]))}
  const previewFingerprint=()=>JSON.stringify({choices:readChoices(),acknowledged:$('repairDamageAck').checked===true});
  function lockPreview(locked){
    for(const [key] of fields){$('repairChoice-'+key).disabled=locked;$('repairManual-'+key).disabled=locked}
    $('repairDamageAck').disabled=locked;
  }
  function open(){
    if(saving){toast('正在同步旧数据修复，请等待本次结果');return}
    if(!currentMistake||!user)return;
    if(detailHasEdits()){toast('请先保存详情编辑或处理 AI 回填草稿，再修复旧数据');return}
    const plan=buildPlan(currentMistake);
    if(!plan.removed.length){toast('没有可可靠解析的旧标签，原文保持不变');return}
    preview={plan,userId:user.id,detail:detailFingerprint()};returnFocus=document.activeElement;
    drawPreview(plan);message('请核对原文与提取内容。确认后才会备份原始数据并同步修复。');
    $('repairModal').classList.remove('hidden');
    const sheet=$('repairModal').querySelector?.('.repair-sheet');if(sheet)sheet.scrollTop=0;
    $('repairClose').focus({preventScroll:true});refreshForUpdate();
  }
  function close(){
    if(saving){message('正在备份并同步，请等待结果后关闭');return}
    preview=null;$('repairModal')?.classList.add('hidden');returnFocus?.focus?.();returnFocus=null;refreshForUpdate();
  }
  function clear(){
    archiveToken++;preview=null;
    $('repairModal')?.classList.add('hidden');
    $('repairLegacyData')?.classList.add('hidden');
    $('repairArchives')?.replaceChildren();
  }
  function stillCurrent(context){return preview===context&&user?.id===context.userId&&currentMistake?.id===context.plan.original.id&&detailFingerprint()===context.detail&&!detailHasEdits()}
  async function removeArchive(path){
    try{const result=await sb.storage.from('mistake-images').remove([path]);if(result.error)console.warn('Repair archive cleanup failed',result.error)}catch(error){console.warn('Repair archive cleanup failed',error)}
  }
  async function confirm(){
    if(!preview||saving)return;
    const context=preview;
    if(!stillCurrent(context)){message('详情已改变，请先保存并重新打开修复预览');return}
    let patch;
    try{patch=choosePatch(context.plan,readChoices(),{acknowledgeDamage:$('repairDamageAck').checked===true})}catch(error){message(error.message);return}
    const submitted=previewFingerprint();
    saving=true;$('repairConfirm').disabled=true;lockPreview(true);
    let archivePath='',applied=false,updateStarted=false,confirmedNoWrite=false;
    try{
      message('正在核对最新数据…');
      const read=await sb.from('mistakes').select('*').eq('id',context.plan.original.id).eq('user_id',context.userId);
      if(read.error)throw new Error('无法读取最新数据，未修复；请检查连接后重试');
      const fresh=read.data?.[0];
      if(!fresh||!sameSource(fresh,context.plan.original))throw new Error('数据已在其他设备改变，未修复；请刷新详情并重新预览');
      if(!stillCurrent(context))throw new Error('详情编辑或账号已改变，未修复；请保存后重新预览');
      if(context.plan.damaged&&!$('repairDamageAck').checked)throw new Error('原始数据存在损坏字符，请人工确认后再保存');
      if(previewFingerprint()!==submitted)throw new Error('修复预览已改变，尚未同步；当前输入已保留，请核对后重新确认');
      const archive={version:'v3-alpha-1.9',created_at:new Date().toISOString(),note:'修复前原文备份；备份存在不代表数据库修复已完成。',original:sourceSnapshot(fresh),removed:context.plan.removed,proposed:patch,damage_acknowledged:context.plan.damaged&&$('repairDamageAck').checked===true};
      archivePath=`${context.userId}/legacy-repairs/${fresh.id}/${crypto.randomUUID()}.json`;
      message('正在备份原始数据…');
      const upload=await sb.storage.from('mistake-images').upload(archivePath,new Blob([JSON.stringify(archive,null,2)],{type:'application/json'}),{contentType:'application/json',upsert:false});
      if(upload.error){archivePath='';throw new Error('原始数据备份失败，未修改数据库；请检查 Storage 权限或连接')}
      if(!stillCurrent(context))throw new Error('备份期间详情编辑或账号已改变，未修复；请保存后重新预览');
      if(context.plan.damaged&&!$('repairDamageAck').checked)throw new Error('原始数据存在损坏字符，请人工确认后再保存');
      if(previewFingerprint()!==submitted)throw new Error('修复预览已改变，尚未同步；当前输入已保留，请核对后重新确认');
      message('正在同步确认的修复…');
      let update=sb.from('mistakes').update(patch).eq('id',fresh.id).eq('user_id',context.userId).eq('tags',arrayLiteral(fresh.tags||[]));
      for(const [key] of fields)update=fresh[key]==null?update.is(key,null):update.eq(key,fresh[key]);
      updateStarted=true;
      const result=await update.select('*');
      if(result.error)throw new Error('同步结果未确认，原文备份已保留；请刷新详情核对后重试');
      if(result.data?.length!==1){confirmedNoWrite=true;throw new Error('数据已在其他设备改变，未修复；请刷新详情并重新预览')}
      applied=true;
      if(user?.id!==context.userId){if(preview===context)clear();return}
      const unchanged=stillCurrent(context),row=result.data[0];
      if(user?.id===context.userId&&currentMistake?.id===fresh.id){
        const markers={marker_x:currentMistake.marker_x,marker_y:currentMistake.marker_y};
        currentMistake={...currentMistake,...row,...markers};savedDetailDraft=detailDraftFromRow(row);
      }
      if(preview===context&&previewFingerprint()!==submitted){
        message('已同步确认时的内容；预览中的后续输入已保留，请复制后关闭并在详情中继续编辑');
        return;
      }
      preview=null;$('repairModal').classList.add('hidden');
      message('修复成功，原始数据已备份');toast('旧数据已修复，原文可在高级 / 原始数据中查看');
      const afterWrite=detailFingerprint();
      await loadAll();
      if(unchanged&&user?.id===context.userId&&currentMistake?.id===fresh.id&&detailFingerprint()===afterWrite)await openDetail(fresh.id);
      else if(user?.id===context.userId&&currentMistake?.id===fresh.id){renderDetailTags(currentMistake.tags);render(currentMistake)}
      if(user?.id===context.userId&&currentMistake?.id===fresh.id)$('saveDetail')?.focus();
      returnFocus=null;
    }catch(error){message(error.message||(updateStarted?'同步结果未确认，原文备份已保留，请刷新核对':'修复失败，原始数据未修改'));if(archivePath&&!applied&&(!updateStarted||confirmedNoWrite))await removeArchive(archivePath)}
    finally{saving=false;$('repairConfirm').disabled=false;lockPreview(false);refreshForUpdate()}
  }
  async function loadArchives(){
    if(!currentMistake||!user)return;
    const token=++archiveToken,owner=user.id,id=currentMistake.id,path=`${owner}/legacy-repairs/${id}`;
    const box=$('repairArchives');box.replaceChildren(make('p','正在读取原文备份…','muted'));
    const same=()=>token===archiveToken&&user?.id===owner&&currentMistake?.id===id;
    try{
      const list=await sb.storage.from('mistake-images').list(path,{limit:100,sortBy:{column:'created_at',order:'desc'}});
      if(!same())return;
      if(list.error)throw new Error('无法读取备份，请检查 Storage 权限或连接');
      const files=(list.data||[]).filter(file=>typeof file.name==='string'&&/^[\w-]+\.json$/u.test(file.name));
      box.replaceChildren();
      if(!files.length){box.append(make('p','暂无修复原文备份','muted'));return}
      for(const file of files){
        const details=make('details',undefined,'repair-archive'),summary=make('summary',`修复备份 · ${file.created_at?new Date(file.created_at).toLocaleString():file.name}`);
        const content=make('pre','展开后读取原始数据');details.append(summary,content);box.append(details);
        let loaded=false;
        details.addEventListener('toggle',async()=>{
          if(!details.open||loaded)return;loaded=true;content.textContent='正在读取…';
          try{
            const result=await sb.storage.from('mistake-images').download(path+'/'+file.name);
            if(!same())return;
            if(result.error||!result.data)throw new Error('读取失败，可收起后重试');
            const text=await result.data.text();if(same())content.textContent=text;
          }catch(error){if(same()){content.textContent=error.message;loaded=false}}
        });
      }
      if(files.length===100)box.append(make('p','显示最近 100 条原文备份','muted'));
    }catch(error){if(same())box.replaceChildren(make('p',error.message,'muted'))}
  }
  function init(){
    $('repairLegacyData').onclick=open;$('repairClose').onclick=close;
    $('repairConfirm').onclick=guardDraftSave(confirm);$('loadRepairArchives').onclick=loadArchives;
    $('repairDamageAck').addEventListener('change',refreshForUpdate);
    $('repairModal').addEventListener('click',event=>{if(event.target===$('repairModal'))close()});
    $('repairModal').addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();close();return}
      if(event.key!=='Tab')return;
      const nodes=Array.from($('repairModal').querySelectorAll('button,select,textarea,[tabindex="0"]')).filter(node=>!node.disabled&&!node.closest('.hidden'));
      if(!nodes.length)return;
      if(event.shiftKey&&document.activeElement===nodes[0]){event.preventDefault();nodes.at(-1).focus()}
      else if(!event.shiftKey&&document.activeElement===nodes.at(-1)){event.preventDefault();nodes[0].focus()}
    });
  }
  return {init,render,open,close,clear,hasUnsavedChanges:()=>Boolean(preview)||saving,buildPlan,extractTag,defaultChoices,choosePatch,arrayLiteral,sourceSnapshot,sameSource};
})();
