// Word-library controls extend the existing import and review flow without
// changing the words schema. Destructive actions always have an explicit preview.
(() => {
  const PAGE_SIZE=20;
  const state={uid:null,epoch:0,page:1,selected:new Set(),edit:null,action:null,editReturnFocus:null,actionReturnFocus:null,busy:false,importing:false,message:'',initialized:false};
  const element=id=>$(id);
  const account=()=>typeof user==='undefined'?null:user;
  const normalizeWord=value=>String(value??'').trim().toLowerCase();
  const plain=row=>({word:String(row.word??''),meaning:row.meaning==null?null:String(row.meaning)});
  const editValue=()=>({word:element('wordEditWord').value.trim(),meaning:(typeof getRawEditor==='function'?getRawEditor('wordEditMeaning'):element('wordEditMeaning').value).trim()});
  const editBaseline=row=>({word:String(row.word??'').trim(),meaning:String(row.meaning??'').trim()});
  const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const active=(uid,epoch)=>state.uid===uid&&account()?.id===uid&&state.epoch===epoch;
  const refresh=()=>{if(typeof refreshForUpdate==='function')refreshForUpdate()};
  const hidden=(id,value)=>element(id)?.classList.toggle('hidden',value);
  const text=(id,value)=>{if(element(id))element(id).textContent=value};
  const markup=(id,html)=>{const target=element(id);if(target){if(typeof renderMathMarkup==='function')renderMathMarkup(target,html);else target.innerHTML=html}};
  function openModal(id,focusId){
    hidden(id,false);const sheet=element(id)?.querySelector?.('.sheet');if(sheet)sheet.scrollTop=0;
    element(focusId)?.focus({preventScroll:true});
  }
  function closeModal(id,previous){hidden(id,true);(previous?.isConnected!==false&&previous?.focus?previous:element('wordSearch'))?.focus({preventScroll:true})}
  const cacheRows=()=>account()?(cache.words||[]).filter(row=>row.user_id==null||row.user_id===account().id):[];
  const assessment=()=>window.WordAssessment;
  const classification=row=>assessment()?.statusForWord(row.id)||(row.last_grade==='know'?(Number(row.reviews)>=3?'known':'fuzzy'):row.last_grade==='fuzzy'?'fuzzy':'unknown');
  function ensureAccount(){const uid=account()?.id||null;if(state.uid!==uid){clear();state.uid=uid}return uid}
  function filteredRows(rows,{search='',filter='all',sort='newest'}={},date=today()){
    const query=String(search).trim().toLowerCase();
    const filtered=rows.filter(row=>{
      if(query&&!String(row.word??'').toLowerCase().includes(query)&&!String(row.meaning??'').toLowerCase().includes(query))return false;
      if(filter==='due')return Boolean(row.next_review)&&row.next_review<=date;
      if(filter==='new')return Number(row.reviews||0)===0;
      if(['unknown','fuzzy','known','mastered'].includes(filter)&&assessment())return classification(row)===filter;
      const masteredStage=typeof REVIEW==='undefined'?5:REVIEW.length-1;
      if(filter==='learning')return Number(row.reviews||0)>0&&Number(row.stage||0)<masteredStage;
      if(filter==='mastered')return Number(row.reviews||0)>0&&Number(row.stage||0)>=masteredStage;
      if(filter==='reviewed')return Number(row.reviews||0)>0;
      return true;
    });
    const recent=(a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))||String(b.id).localeCompare(String(a.id));
    filtered.sort((a,b)=>sort==='alpha'?(normalizeWord(a.word).localeCompare(normalizeWord(b.word))||recent(a,b)):sort==='due'?(String(a.next_review||'9999-12-31').localeCompare(String(b.next_review||'9999-12-31'))||recent(a,b)):recent(a,b));
    return filtered;
  }
  function view(){return filteredRows(cacheRows(),{search:element('wordSearch')?.value||'',filter:element('wordFilter')?.value||'all',sort:element('wordSort')?.value||'newest'})}
  function currentPage(){return view().slice((state.page-1)*PAGE_SIZE,state.page*PAGE_SIZE)}
  function hasUnsavedChanges(){
    return state.busy||state.importing||Boolean(state.action)||(Boolean(state.edit)&&!equal(editValue(),editBaseline(state.edit.row)));
  }
  function render(){
    ensureAccount();
    const all=cacheRows(),visible=view(),pages=Math.max(1,Math.ceil(visible.length/PAGE_SIZE));
    state.page=Math.max(1,Math.min(state.page,pages));
    const complete=typeof learningSourcesReady==='undefined'||learningSourcesReady;
    if(complete){const existing=new Set(all.map(row=>row.id));for(const id of state.selected)if(!existing.has(id))state.selected.delete(id)}
    const rows=visible.slice((state.page-1)*PAGE_SIZE,state.page*PAGE_SIZE);
    text('wordLibraryStatus',`${all.length} 个单词 · 符合条件 ${visible.length} 个${complete?'':' · 同步尚未完整，当前显示已加载记录'}`);
    text('wordSelectedCount',`已选 ${state.selected.size} 个`);
    text('wordPageLabel',`第 ${state.page} / ${pages} 页`);
    text('wordManageMessage',state.message);
    for(const id of ['wordBatchDelete','wordBatchReset','wordClearSelection'])if(element(id))element(id).disabled=!state.selected.size||state.busy||state.importing;
    if(element('wordSelectPage'))element('wordSelectPage').disabled=!rows.length||state.busy||state.importing;
    if(element('wordPreviousPage'))element('wordPreviousPage').disabled=state.page===1;
    if(element('wordNextPage'))element('wordNextPage').disabled=state.page===pages;
    markup('wordList',rows.length?rows.map(row=>{
      const id=esc(row.id),word=esc(row.word),meaning=esc(row.meaning||'');
      const category=classification(row),labels=assessment()?.LABELS,extra=assessment()?`<p class="word-library-meta">当前分类：${labels[category]}</p><label class="word-state-control">手动调整<select class="word-state-select" data-word-state="${id}" aria-label="调整 ${word} 的分类">${assessment().STATES.map(key=>`<option value="${key}"${key===category?' selected':''}>${labels[key]}</option>`).join('')}</select></label>`:'',actions=assessment()?`<button type="button" class="secondary small" data-word-queue="${id}">加入今日旧词</button><button type="button" class="ghost small" data-word-history="${id}">测验历史</button>`:'';
      return `<div class="word-library-row"><label class="word-selection-control"><input type="checkbox" data-word-select="${id}" aria-label="选择 ${word}"${state.selected.has(row.id)?' checked':''}></label><div class="word-library-content"><strong class="word-library-term">${word}</strong><div class="word-library-meaning">${meaning||'暂无释义'}</div>${extra}<p class="word-library-meta">复习 ${Number(row.reviews)||0} 次 · 阶段 ${Number(row.stage)||0} · 下次 ${esc(row.next_review||'未安排')}</p></div><div class="word-library-actions">${actions}<button type="button" class="ghost small" data-word-edit="${id}">编辑</button><button type="button" class="secondary small" data-word-reset="${id}">重置复习</button><button type="button" class="danger small" data-word-delete="${id}">删除</button></div></div>`;
    }).join(''):`<div class="empty">${all.length?'没有符合当前条件的单词。':'还没有单词。'}</div>`);
  }
  async function readOwnerWords(uid=account()?.id){
    if(!uid||!sb)throw new Error('请先登录');
    const rows=[],seen=new Set();
    for(let offset=0;;offset+=1000){
      let query=sb.from('words').select('*').eq('user_id',uid).order('created_at',{ascending:false}).order('id',{ascending:false});
      const paginated=typeof query.range==='function';if(paginated)query=query.range(offset,offset+999);
      const result=await query;if(result.error)throw result.error;
      for(const row of result.data||[]){if(row.user_id!==uid||seen.has(row.id))continue;seen.add(row.id);rows.push(row)}
      if(!paginated||(result.data||[]).length<1000)return rows;
    }
  }
  function setEditInputs(row){
    element('wordEditWord').value=String(row.word??'');
    if(typeof setRawEditor==='function')setRawEditor('wordEditMeaning',String(row.meaning??''));else element('wordEditMeaning').value=String(row.meaning??'');
  }
  function openEdit(id){
    if(!ensureAccount()||state.busy||state.importing||state.action)return false;
    if(state.edit&&!equal(editValue(),editBaseline(state.edit.row))){text('wordEditMessage','当前编辑尚未保存，请先保存或取消。');return false}
    const row=cacheRows().find(value=>value.id===id);if(!row)return false;
    state.editReturnFocus=document.activeElement;state.edit={row:{...row}};setEditInputs(row);text('wordEditMessage','');text('wordEditHeading','编辑单词');openModal('wordEditModal','wordEditWord');refresh();return true;
  }
  function closeEdit(){
    if(state.busy)return false;
    state.edit=null;closeModal('wordEditModal',state.editReturnFocus);state.editReturnFocus=null;if(element('wordEditWord'))element('wordEditWord').value='';if(element('wordEditMeaning'))setEditInputs({});text('wordEditMessage','');refresh();return true;
  }
  function scopeSnapshot(query,row,uid,{progress=false}={}){
    query=query.eq('id',row.id).eq('user_id',uid).eq('word',row.word);
    query=row.meaning==null?query.is('meaning',null):query.eq('meaning',row.meaning);
    if(progress){
      for(const name of ['stage','reviews','next_review','last_grade'])query=row[name]==null?query.is(name,null):query.eq(name,row[name]);
    }
    return query;
  }
  function cacheSaved(row){const index=cache.words.findIndex(value=>value.id===row.id);if(index<0)cache.words.push(row);else cache.words[index]=row}
  async function syncAfterWrite(uid,epoch){
    if(!active(uid,epoch))return;
    try{await loadAll()}catch(error){if(active(uid,epoch))state.message='云端修改已完成，重新同步失败，请稍后刷新。'}
    if(active(uid,epoch))render();
  }
  async function saveEdit(){
    if(!ensureAccount()||!state.edit||state.busy||state.importing)return false;
    const row={...state.edit.row},submitted=editValue(),uid=state.uid,epoch=state.epoch;
    if(!submitted.word){text('wordEditMessage','单词不能为空。');return false}
    state.busy=true;setBusy(true);text('wordEditMessage','检查最新词库并保存…');refresh();
    try{
      const latest=await readOwnerWords(uid);if(!active(uid,epoch))return false;
      const current=latest.find(value=>value.id===row.id);
      if(!current||!equal(plain(current),plain(row))){text('wordEditMessage','云端单词已变更或删除，未覆盖。请保留输入，取消后重新同步再编辑。');return false}
      if(latest.some(value=>value.id!==row.id&&normalizeWord(value.word)===normalizeWord(submitted.word))){text('wordEditMessage','词库中已有同名单词（忽略大小写和首尾空白），请调整名称。');return false}
      const result=await scopeSnapshot(sb.from('words').update(submitted),current,uid).select('*');if(!active(uid,epoch))return false;
      if(result.error){text('wordEditMessage',result.error.code==='23505'?'词库中已有同名单词，请调整名称；输入已保留。':'保存失败，输入已保留，请重试。');return false}
      if(result.data?.length!==1||result.data[0].id!==row.id||result.data[0].user_id!==uid){text('wordEditMessage','保存结果未确认，输入已保留，请重新同步核对。');return false}
      const saved=result.data[0];cacheSaved(saved);state.edit.row={...saved};
      const unchanged=equal(editValue(),submitted);
      if(unchanged){setEditInputs(saved);state.edit=null;closeModal('wordEditModal',state.editReturnFocus);state.editReturnFocus=null;state.message='单词已更新。'}
      else text('wordEditMessage','已保存提交时的内容，当前新编辑尚未保存。');
      await syncAfterWrite(uid,epoch);return true;
    }catch(error){if(active(uid,epoch))text('wordEditMessage','无法读取或保存最新词库，输入已保留，请重试。');return false}
    finally{if(active(uid,epoch)){state.busy=false;setBusy(false);render();refresh()}}
  }
  function requestAction(kind,ids){
    if(!ensureAccount()||state.busy||state.importing)return false;
    if(state.edit&&!equal(editValue(),editBaseline(state.edit.row))){state.message='当前单词编辑尚未保存，请先保存或取消。';render();return false}
    const chosen=new Set(ids),rows=cacheRows().filter(row=>chosen.has(row.id)).map(row=>({...row}));if(!rows.length)return false;
    state.actionReturnFocus=document.activeElement;state.action={kind,rows};setBusy(false);text('wordActionTitle',kind==='delete'?'删除单词确认':'重置复习确认');
    text('wordActionDescription',kind==='delete'?`将永久删除下列 ${rows.length} 个单词，同时删除它们的测验历史、手动分类和今日旧词列表记录。既有学习记录保留；词库删除无法撤销。`:`将重置下列 ${rows.length} 个单词的旧复习进度，重新从今天开始。单词、释义、创建日期、手动分类、测验历史和既有学习记录保留。`);
    previewRows(rows);
    text('wordActionConfirm',kind==='delete'?`确认删除 ${rows.length} 个`:`确认重置 ${rows.length} 个`);text('wordActionMessage','');openModal('wordActionModal','wordActionCancel');refresh();return true;
  }
  const requestDelete=ids=>requestAction('delete',Array.isArray(ids)?ids:[ids]);
  const requestReset=ids=>requestAction('reset',Array.isArray(ids)?ids:[ids]);
  function previewRows(rows){markup('wordActionPreview',rows.map(row=>`<div class="word-action-item"><strong class="word-library-term">${esc(row.word)}</strong><div class="word-library-meaning">${esc(row.meaning||'')}</div><div class="word-library-meta">复习 ${Number(row.reviews)||0} 次 · 下次 ${esc(row.next_review||'未安排')}</div></div>`).join(''))}
  function cancelAction(){if(state.busy)return false;state.action=null;setBusy(false);closeModal('wordActionModal',state.actionReturnFocus);state.actionReturnFocus=null;text('wordActionMessage','');refresh();return true}
  function setBusy(value){
    for(const id of ['wordEditSave','wordEditCancel','wordActionConfirm','wordActionCancel'])if(element(id))element(id).disabled=value;
    if(element('wordActionConfirm')&&state.action?.blocked)element('wordActionConfirm').disabled=true;
  }
  async function confirmAction(){
    if(!ensureAccount()||!state.action||state.action.blocked||state.busy||state.importing)return false;
    const action=state.action,uid=state.uid,epoch=state.epoch,failed=[],completed=[];
    state.busy=true;setBusy(true);text('wordActionMessage','检查最新词库并处理…');refresh();
    try{
      const latest=await readOwnerWords(uid);if(!active(uid,epoch))return false;
      for(const original of action.rows){
        if(!active(uid,epoch))return false;
        const row=latest.find(value=>value.id===original.id);
        const snapshot=value=>({word:value.word,meaning:value.meaning??null,stage:value.stage,reviews:value.reviews,next_review:value.next_review,last_grade:value.last_grade??null});
        if(!row||!equal(snapshot(row),snapshot(original))){failed.push(original);continue}
        const query=action.kind==='delete'?sb.from('words').delete():sb.from('words').update({stage:0,reviews:0,last_grade:null,next_review:today()});
        let result;try{result=await scopeSnapshot(query,row,uid,{progress:true}).select('*')}catch(error){result={error}}
        if(!active(uid,epoch))return false;
        if(result.error||result.data?.length!==1||result.data[0].id!==row.id||result.data[0].user_id!==uid){failed.push(original);continue}
        completed.push(original.id);state.selected.delete(original.id);
        if(action.kind==='delete'){cache.words=cache.words.filter(value=>value.id!==original.id);if(state.edit?.row.id===original.id){state.edit=null;hidden('wordEditModal',true)}}
        else cacheSaved(result.data[0]);
      }
      state.message=`${action.kind==='delete'?'删除':'重置'}成功 ${completed.length} 个${failed.length?`，未完成 ${failed.length} 个（失败或云端已变更）`:''}。`;
      if(failed.length){state.action={kind:action.kind,rows:failed,blocked:true};for(const row of failed)state.selected.add(row.id);previewRows(failed);text('wordActionDescription',`以下 ${failed.length} 个单词的操作未确认成功，请同步核对。`);text('wordActionConfirm',`未确认 ${failed.length} 个`);text('wordActionMessage',`${state.message} 未确认项仍在预览中，请取消后同步核对，再重新选择。`);element('wordActionConfirm').disabled=true}
      else{state.action=null;closeModal('wordActionModal',state.actionReturnFocus);state.actionReturnFocus=null}
      await syncAfterWrite(uid,epoch);return failed.length===0;
    }catch(error){if(active(uid,epoch))text('wordActionMessage','无法读取最新词库，未执行操作，请重试。');return false}
    finally{if(active(uid,epoch)){state.busy=false;setBusy(false);render();refresh()}}
  }
  async function importWords(rows,source=element('bulkWords').value){
    if(!ensureAccount()||state.importing||state.busy)return false;
    const uid=state.uid,epoch=state.epoch,submitted=String(source).trim();state.importing=true;state.message='';text('wordInsertError','');refresh();
    let added=0,skipped=0;const failed=[];
    try{
      const latest=await readOwnerWords(uid);if(!active(uid,epoch))return false;
      const seen=new Set(latest.map(row=>normalizeWord(row.word)));
      for(const original of rows){
        if(!active(uid,epoch))return false;
        const word=String(original.word??'').trim(),meaning=String(original.meaning??'').trim(),key=normalizeWord(word);if(!word)continue;
        if(seen.has(key)){skipped++;continue}seen.add(key);
        let result;try{result=await sb.from('words').insert({user_id:uid,word,meaning,next_review:today()}).select('*')}catch(error){result={error}}
        if(!active(uid,epoch))return false;
        if(result.error){if(result.error.code==='23505')skipped++;else failed.push({word});continue}
        if(result.data?.length===1&&result.data[0].user_id===uid&&normalizeWord(result.data[0].word)===key){added++;cacheSaved(result.data[0])}else failed.push({word});
      }
      text('wordInsertError',failed.length?`新增 ${added} 个；跳过重复 ${skipped} 个；失败 ${failed.length} 个：${failed.map(row=>row.word).join('、')}。原输入已保留，可重试。`:'');
      state.message=`新增 ${added} 个，跳过重复 ${skipped} 个${failed.length?`，失败 ${failed.length} 个`:''}。`;
      if(!failed.length){
        if(element('bulkWords').value.trim()===submitted){element('bulkWords').value='';element('wordParsePreview').replaceChildren()}
        if(typeof acknowledgeFormDraft==='function')acknowledgeFormDraft('words',{bulkWords:''});
      }
      await syncAfterWrite(uid,epoch);return failed.length===0;
    }catch(error){if(active(uid,epoch))text('wordInsertError','无法读取最新词库，未继续导入；输入已保留，请重试。');return false}
    finally{if(active(uid,epoch)){state.importing=false;render();refresh()}}
  }
  function clear(){
    state.epoch++;state.uid=null;state.page=1;state.selected.clear();state.edit=null;state.action=null;state.editReturnFocus=null;state.actionReturnFocus=null;state.busy=false;state.importing=false;state.message='';
    hidden('wordEditModal',true);hidden('wordActionModal',true);
    for(const id of ['wordSearch','wordEditWord','wordEditMeaning'])if(element(id))element(id).value='';
    if(element('wordFilter'))element('wordFilter').value=assessment()?'unknown':'all';if(element('wordSort'))element('wordSort').value='newest';
    text('wordEditMessage','');text('wordActionMessage','');text('wordManageMessage','');setBusy(false);
  }
  function init(){
    if(state.initialized||!element('wordSearch')||!element('wordEditModal'))return;state.initialized=true;
    element('wordSearch').addEventListener('input',()=>{state.page=1;render()});
    for(const id of ['wordFilter','wordSort'])element(id).addEventListener('change',()=>{state.page=1;render();assessment()?.render()});
    for(const id of ['wordEditWord','wordEditMeaning'])element(id).addEventListener('input',()=>{text('wordEditMessage','当前编辑尚未保存。');refresh()});
    element('wordList').addEventListener('change',event=>{const select=event.target.closest?.('[data-word-state]');if(select){assessment()?.setManualState(select.dataset.wordState,select.value);return}const input=event.target.closest?.('[data-word-select]');if(!input)return;const id=input.dataset.wordSelect;if(input.checked)state.selected.add(id);else state.selected.delete(id);render()});
    element('wordList').addEventListener('click',event=>{
      for(const [key,action] of [['wordEdit',openEdit],['wordDelete',id=>requestDelete([id])],['wordReset',id=>requestReset([id])],['wordQueue',id=>assessment()?.addOldWords([id])],['wordHistory',id=>assessment()?.openHistory(id)]]){const name=key.replace(/[A-Z]/g,ch=>`-${ch.toLowerCase()}`),button=event.target.closest?.(`[data-${name}]`);if(button){action(button.dataset[key]);break}}
    });
    element('wordSelectPage').onclick=()=>{for(const row of currentPage())state.selected.add(row.id);render()};
    element('wordClearSelection').onclick=()=>{state.selected.clear();render()};
    element('wordPreviousPage').onclick=()=>{state.page--;render()};element('wordNextPage').onclick=()=>{state.page++;render()};
    element('wordBatchDelete').onclick=()=>requestDelete([...state.selected]);element('wordBatchReset').onclick=()=>requestReset([...state.selected]);
    if(element('wordBatchQueue'))element('wordBatchQueue').onclick=()=>{const category=element('wordQueueCategory')?.value||'selected';return assessment()?.addOldWords(category==='selected'?[...state.selected]:cacheRows().filter(row=>classification(row)===category).map(row=>row.id))};
    element('wordEditCancel').onclick=closeEdit;element('wordActionCancel').onclick=cancelAction;
    element('wordEditSave').onclick=guardDraftSave(saveEdit);element('wordActionConfirm').onclick=guardDraftSave(confirmAction);
    for(const [id,cancel] of [['wordEditModal',closeEdit],['wordActionModal',cancelAction]])element(id).addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();cancel();return}
      if(event.key!=='Tab')return;
      const modal=element(id),controls=Array.from(modal.querySelectorAll?.('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex="0"]')||[]);
      const first=controls[0],last=controls[controls.length-1];
      if(!first){event.preventDefault();modal.focus({preventScroll:true});return}
      if(event.shiftKey&&(document.activeElement===first||!controls.includes(document.activeElement))){event.preventDefault();last.focus({preventScroll:true})}
      else if(!event.shiftKey&&(document.activeElement===last||!controls.includes(document.activeElement))){event.preventDefault();first.focus({preventScroll:true})}
    });
    render();
  }
  window.WordManager=Object.freeze({init,clear,render,hasUnsavedChanges,normalizeWord,filteredRows,PAGE_SIZE,readOwnerWords,openEdit,closeEdit,saveEdit,requestDelete,requestReset,confirmAction,cancelAction,importWords});
})();
