const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const source=readFileSync(path.join(__dirname,'..','school-schedule.js'),'utf8');
const copy=value=>JSON.parse(JSON.stringify(value));
const ids=['schoolScheduleDays','schoolScheduleSave','schoolScheduleMessage','schoolScheduleStatus','schoolScheduleCopyMonday','schoolScheduleCloudPreview','schoolScheduleUseCloud','todaySchoolSchedule','schoolTimeReminder','checkinHistorySchoolSchedule'];
const decode=value=>value.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
class Element{
  constructor(id,attrs={}){this.id=id;this.attrs=attrs;this.value=attrs.value||'';this.textContent='';this.disabled=false;this.hidden=false;this.checked=false;this.listeners={};this.nodes=[];this.htmlWrites=0;this.dataset={};for(const [key,value] of Object.entries(attrs))if(key.startsWith('data-'))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase())]=value}
  set innerHTML(value){this.html=value;this.htmlWrites++;this.nodes=[];for(const match of value.matchAll(/<(?:input|button|p)\b([^>]*)>/g)){const attrs={};for(const attr of match[1].matchAll(/([a-z][a-z0-9-]*)="([^"]*)"/g))attrs[attr[1]]=decode(attr[2]);this.nodes.push(new Element('',attrs))}}
  get innerHTML(){return this.html||''}
  querySelectorAll(selector){return this.nodes.filter(node=>Object.hasOwn(node.attrs,selector.slice(1,-1)))}
  addEventListener(name,listener){(this.listeners[name]??=[]).push(listener)}
  dispatch(name,target=this){for(const listener of this.listeners[name]||[])listener({type:name,target})}
  closest(selector){return Object.hasOwn(this.attrs,selector.slice(1,-1))?this:null}
  click(){if(!this.disabled)return this.onclick?.({target:this})}
}
function canonical(rows){return rows.map(row=>({weekday:Number(row.weekday),start_time:row.start_time.slice(0,5),end_time:row.end_time.slice(0,5)})).sort((a,b)=>a.weekday-b.weekday||a.start_time.localeCompare(b.start_time)||a.end_time.localeCompare(b.end_time))}
function row(weekday,start='08:00',end='09:00',extra={}){return {id:`${weekday}-${start}`,user_id:'user-1',weekday,start_time:start,end_time:end,...extra}}
function harness(options={}){
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)])),targets=[2,3,4,5].map(day=>{const node=new Element('',{'data-school-copy-day':String(day)});node.checked=true;return node});
  let now=new Date(options.now||'2026-10-13T12:00:00Z').getTime(),count=0;
  const control={data:copy(options.rows||[]),reads:[],writes:[],errors:{},holdSave:false,pending:[],readHook:null,response:null,refreshes:0};
  class ClockDate extends Date{constructor(...args){super(...(args.length?args:[now]))}static now(){return now}}
  class Query{
    constructor(table){this.table=table;this.filters=[];this.start=0;this.end=Infinity}
    select(fields){this.fields=fields;return this}
    eq(column,value){this.filters.push([column,value]);return this}
    order(){return this}
    range(start,end){this.start=start;this.end=end;return this}
    then(resolve,reject){
      control.reads.push({table:this.table,filters:copy(this.filters),fields:this.fields,start:this.start});
      const finish=()=>control.errors.read?{error:copy(control.errors.read)}:{data:copy(control.data.filter(row=>this.filters.every(([column,value])=>row[column]===value)).slice(this.start,this.end+1)),error:null};
      return Promise.resolve(control.readHook?.(finish)||finish()).then(resolve,reject);
    }
  }
  const context={window:{},document:{getElementById:id=>elements[id]||null,querySelectorAll:selector=>selector==='[data-school-copy-day]'?targets:[],addEventListener(){}},Date:ClockDate,console,user:{id:'user-1'},$:id=>elements[id],refreshForUpdate(){control.refreshes++},guardDraftSave:action=>action};
  context.sb={from:table=>new Query(table),rpc(name,payload){
    const uid=context.user.id,request={name,payload:copy(payload),uid};control.writes.push(request);
    const finish=()=>{
      if(control.errors.save)return {error:copy(control.errors.save)};
      if(control.response)return copy(control.response);
      const current=canonical(control.data.filter(row=>row.user_id===uid));
      if(JSON.stringify(current)!==JSON.stringify(request.payload.p_expected))return {data:{ok:false,conflict:true,slots:current},error:null};
      control.data=control.data.filter(row=>row.user_id!==uid).concat(request.payload.p_slots.map(slot=>({...slot,user_id:uid,id:`saved-${++count}`})));
      return {data:{ok:true,slots:copy(request.payload.p_slots)},error:null};
    };
    if(control.holdSave)return new Promise(resolve=>control.pending.push(()=>resolve(finish())));
    return Promise.resolve(finish());
  }};
  vm.createContext(context);vm.runInContext(source,context,{filename:'school-schedule.js'});const api=context.window.SchoolSchedule;api.init();
  return {api,context,elements,control,targets,setNow(value){now=new Date(value).getTime()},keys(day){return Array.from(elements.schoolScheduleDays.innerHTML.matchAll(/data-school-row="([^"]+)"/g),match=>match[1]).filter(key=>{const node=elements.schoolScheduleDays.nodes.find(node=>node.dataset.schoolKey===key);return !day||node?.attrs['aria-label']===`周${['','一','二','三','四','五','六','日'][day]}开始时间`})},edit(key,field,value){const node=elements.schoolScheduleDays.nodes.find(node=>node.dataset.schoolKey===key&&node.dataset.schoolField===field);assert.ok(node);node.value=value;elements.schoolScheduleDays.dispatch('input',node);return node},add(day,start='08:00',end='09:00'){const key=api.addSlot(day);assert.ok(key);api.updateSlot(key,'start_time',start);api.updateSlot(key,'end_time',end);return key}};
}

test('validates seven local weekdays, strict times, overlap, adjacency, duplicates and overnight windows',()=>{
  const {api}=harness();
  const normalized=api.normalizeSlots([{weekday:7,start_time:'18:00',end_time:'19:00'},{weekday:1,start_time:'09:00',end_time:'10:00'},{weekday:1,start_time:'08:00',end_time:'09:00'}]);
  assert.equal(normalized.ok,true);assert.deepEqual(copy(normalized.slots).map(slot=>slot.start_time),['08:00','09:00','18:00']);
  for(const slots of [[{weekday:0,start_time:'08:00',end_time:'09:00'}],[{weekday:8,start_time:'08:00',end_time:'09:00'}],[{weekday:1,start_time:'8:00',end_time:'09:00'}],[{weekday:1,start_time:'23:00',end_time:'00:30'}],[{weekday:1,start_time:'09:00',end_time:'09:00'}],[{weekday:1,start_time:'09:00',end_time:'24:00'}],[{weekday:1,start_time:'08:00',end_time:'10:00'},{weekday:1,start_time:'09:00',end_time:'11:00'}],[{weekday:1,start_time:'08:00',end_time:'09:00'},{weekday:1,start_time:'08:00',end_time:'09:00'}]])assert.equal(api.normalizeSlots(slots).ok,false);
  assert.equal(api.normalizeSlots([]).ok,true);
});
test('owner reads normalize database TIME and show occupied course minutes without adding study totals',async()=>{
  const h=harness({rows:[row(2,'08:00:00','09:00:00'),row(2,'10:00:00','10:45:00'),row(2,'12:00','13:00',{user_id:'other',id:'foreign'})]});await h.api.load();
  assert.ok(h.control.reads.every(read=>read.table==='school_schedule'&&read.filters.some(([column,value])=>column==='user_id'&&value==='user-1')));
  const result=copy(h.api.scheduleForDate('2026-10-13'));assert.equal(result.ready,true);assert.equal(result.weekday,2);assert.equal(result.courseOccupied,105);assert.equal(result.slots.length,2);assert.equal(Object.hasOwn(result,'minutes'),false);assert.equal(Object.hasOwn(result,'studyMinutes'),false);
  assert.match(h.elements.todaySchoolSchedule.textContent,/08:00–09:00、10:00–10:45/);assert.match(h.elements.schoolTimeReminder.textContent,/课程占用/);assert.equal(h.api.hasUnsavedChanges(),false);
  const noClass=h.api.scheduleForDate('2026-10-14');assert.equal(noClass.ready,true);assert.equal(noClass.courseOccupied,0);assert.match(noClass.display,/没有安排课程/);
  assert.equal(h.api.scheduleForDate('2026-02-30').ready,false);
});
test('date-only calendar strings use local noon in either UTC direction',async()=>{
  const old=process.env.TZ;
  try{for(const zone of ['Pacific/Kiritimati','America/Los_Angeles']){process.env.TZ=zone;const h=harness({rows:[row(1)]});await h.api.load();assert.equal(h.api.scheduleForDate('2026-10-12').weekday,1);assert.equal(h.api.scheduleForDate('2026-10-12').courseOccupied,60);assert.equal(h.api.scheduleForDate('2026-10-11').weekday,7)}}finally{process.env.TZ=old}
});
test('add, edit and delete remain draft actions until one canonical fullweek RPC, and empty days mean no class',async()=>{
  const h=harness({rows:[row(5),row(1,'10:00','11:00')]});await h.api.load();
  const monday=h.keys(1)[0];h.api.deleteSlot(monday);const tuesday=h.add(2,'13:00','14:30');h.api.updateSlot(tuesday,'end_time','15:00');h.add(1,'08:00','09:00');
  assert.equal(h.control.writes.length,0);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,0);
  assert.equal(await h.elements.schoolScheduleSave.click(),true);assert.equal(h.control.writes.length,1);
  const write=h.control.writes[0];assert.equal(write.name,'replace_school_schedule_v191');assert.deepEqual(write.payload.p_expected,[{weekday:1,start_time:'10:00',end_time:'11:00'},{weekday:5,start_time:'08:00',end_time:'09:00'}]);assert.deepEqual(write.payload.p_slots,[{weekday:1,start_time:'08:00',end_time:'09:00'},{weekday:2,start_time:'13:00',end_time:'15:00'},{weekday:5,start_time:'08:00',end_time:'09:00'}]);
  assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,120);
  for(const key of h.keys())h.api.deleteSlot(key);assert.equal(await h.api.save(),true);assert.deepEqual(h.control.writes[1].payload.p_slots,[]);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,0);
});
test('blank, overlapping and cross-midnight drafts block every write and preserve editor input',async()=>{
  const h=harness();await h.api.load();const key=h.api.addSlot(1);assert.equal(h.elements.schoolScheduleSave.disabled,true);
  h.edit(key,'start_time','23:00');h.edit(key,'end_time','01:00');assert.equal(await h.api.save(),false);assert.equal(h.control.writes.length,0);assert.match(h.elements.schoolScheduleMessage.textContent,/跨夜/);
  h.edit(key,'start_time','08:00');h.edit(key,'end_time','10:00');const overlap=h.add(1,'09:00','11:00');assert.equal(await h.api.save(),false);assert.match(h.elements.schoolScheduleMessage.textContent,/重叠/);
  h.api.updateSlot(overlap,'start_time','10:00');assert.equal(h.elements.schoolScheduleSave.disabled,false);assert.equal(await h.api.save(),true);
});
test('Monday copying is manual, honors custom weekday targets, displays changes and supports no-class Monday',async()=>{
  const h=harness({rows:[row(1,'08:30','09:30'),row(2,'10:00','11:00'),row(5,'12:00','13:00')]});await h.api.load();
  h.targets[1].checked=false;h.targets[2].checked=false;h.elements.schoolScheduleCopyMonday.click();assert.equal(h.control.writes.length,0);assert.match(h.elements.schoolScheduleMessage.textContent,/周二、周五.*手动保存/);
  await h.api.save();assert.deepEqual(h.control.writes[0].payload.p_slots,[{weekday:1,start_time:'08:30',end_time:'09:30'},{weekday:2,start_time:'08:30',end_time:'09:30'},{weekday:5,start_time:'08:30',end_time:'09:30'}]);
  h.api.deleteSlot(h.keys(1)[0]);assert.equal(h.api.copyMonday([2,2,6,7]),true);assert.match(h.elements.schoolScheduleMessage.textContent,/无课安排/);await h.api.save();assert.deepEqual(h.control.writes[1].payload.p_slots,[{weekday:5,start_time:'08:30',end_time:'09:30'}]);
  assert.equal(h.api.copyMonday([]),false);h.api.addSlot(1);assert.equal(h.api.copyMonday([3]),false);
});
test('enforces the shared per-day limit without mutating an existing valid draft',async()=>{
  const h=harness();await h.api.load();for(let index=0;index<14;index++)h.add(1,`${String(index).padStart(2,'0')}:00`,`${String(index).padStart(2,'0')}:30`);
  assert.equal(h.api.addSlot(1),false);assert.equal(h.keys(1).length,14);assert.equal(await h.api.save(),true);
});
test('typing and repeated renders preserve dynamic time input nodes and native mobile controls',async()=>{
  const h=harness({rows:[row(1)]});await h.api.load();const key=h.keys(1)[0],writes=h.elements.schoolScheduleDays.htmlWrites;
  const input=h.edit(key,'start_time','08:15');h.api.render();assert.equal(h.elements.schoolScheduleDays.htmlWrites,writes);assert.equal(h.elements.schoolScheduleDays.nodes.find(node=>node.dataset.schoolKey===key&&node.dataset.schoolField==='start_time'),input);assert.equal(input.value,'08:15');
  assert.match(h.elements.schoolScheduleDays.innerHTML,/type="time" step="60"/);assert.equal((h.elements.schoolScheduleDays.innerHTML.match(/data-school-day="/g)||[]).length,7);
});
test('missing migration and failed reads preserve drafts and display unavailable instead of false zero course time',async()=>{
  const h=harness();h.control.errors.read={code:'PGRST205',message:'Could not find the table'};await h.api.load();assert.equal(h.elements.schoolScheduleSave.disabled,true);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,null);assert.match(h.elements.schoolScheduleMessage.textContent,/v1\.9\.1 SQL migration/);
  const key=h.add(2,'08:00','09:00');delete h.control.errors.read;await h.api.load();assert.equal(h.api.hasUnsavedChanges(),true);h.control.errors.read={message:'offline'};await h.api.load();assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.api.scheduleForDate('2026-10-13').ready,false);assert.equal(h.keys(2)[0],key);
  delete h.control.errors.read;await h.api.load();h.control.errors.save={code:'PGRST202',message:'Could not find the function'};await h.api.save();assert.match(h.elements.schoolScheduleMessage.textContent,/v1\.9\.1 SQL migration/);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.elements.schoolScheduleSave.disabled,true);
});
test('malformed cloud times or overlapping duplicate windows stay unavailable and never enter display HTML',async()=>{
  for(const rows of [[row(1,'08:00:01','09:00:00')],[row(1),row(1,'08:00','09:00',{id:'duplicate'})],[row(1,'<img src=x onerror=evil()>','09:00')]]){
    const h=harness({rows});await h.api.load();assert.equal(h.api.scheduleForDate('2026-10-12').ready,false);assert.equal(h.api.scheduleForDate('2026-10-12').courseOccupied,null);assert.match(h.elements.schoolScheduleMessage.textContent,/格式无效/);assert.equal(h.elements.schoolScheduleDays.innerHTML.includes('onerror'),false);
  }
});
test('sync preserves unsaved drafts and original CAS baseline, then equal cloud content restores clean state',async()=>{
  const h=harness({rows:[row(2)]});await h.api.load();const key=h.keys(2)[0];h.edit(key,'end_time','09:30');
  h.control.data=[row(2,'10:00','11:00')];await h.api.load();assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.elements.schoolScheduleCloudPreview.hidden,false);assert.match(h.elements.schoolScheduleCloudPreview.textContent,/10:00–11:00/);assert.equal(h.elements.schoolScheduleSave.disabled,true);assert.equal(h.elements.schoolScheduleDays.nodes.find(node=>node.dataset.schoolKey===key&&node.dataset.schoolField==='end_time').value,'09:30');
  h.control.data=[row(2,'08:00','09:30')];await h.api.load();assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.elements.schoolScheduleCloudPreview.hidden,true);
  h.control.data=[row(2,'12:00','13:00')];await h.api.load();assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,60);assert.match(h.elements.todaySchoolSchedule.textContent,/12:00–13:00/);
});
test('CAS refuses an unseen other-device change atomically and only explicit cloud adoption discards a draft',async()=>{
  const h=harness({rows:[row(2)]});await h.api.load();h.edit(h.keys(2)[0],'end_time','09:30');h.control.data=[row(2,'10:00','11:00')];
  assert.equal(await h.api.save(),false);assert.deepEqual(h.control.writes[0].payload.p_expected,[{weekday:2,start_time:'08:00',end_time:'09:00'}]);assert.equal(h.control.data[0].start_time,'10:00');assert.equal(h.api.hasUnsavedChanges(),true);assert.match(h.elements.schoolScheduleMessage.textContent,/保存已停止/);
  assert.equal(await h.api.save(),false);assert.equal(h.control.writes.length,1);assert.equal(h.elements.schoolScheduleUseCloud.hidden,false);assert.equal(h.elements.schoolScheduleUseCloud.click(),true);assert.equal(h.api.hasUnsavedChanges(),false);assert.match(h.elements.todaySchoolSchedule.textContent,/10:00–11:00/);
});
test('other device already saving the exact submitted week confirms clean without replacement',async()=>{
  const h=harness({rows:[row(2)]});await h.api.load();h.edit(h.keys(2)[0],'end_time','09:30');h.control.data=[row(2,'08:00','09:30')];assert.equal(await h.api.save(),true);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.elements.schoolScheduleCloudPreview.hidden,true);
});
test('failed or inconsistent saves retain the whole draft and allow retry',async()=>{
  const h=harness();await h.api.load();const key=h.add(2);h.control.errors.save={message:'offline'};assert.equal(await h.api.save(),false);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.keys(2)[0],key);assert.equal(h.elements.schoolScheduleSave.disabled,false);assert.match(h.elements.schoolScheduleMessage.textContent,/保存失败/);
  delete h.control.errors.save;h.control.response={data:{ok:true,slots:[]}};assert.equal(await h.api.save(),false);assert.equal(h.api.hasUnsavedChanges(),true);assert.match(h.elements.schoolScheduleMessage.textContent,/内容不一致/);
  h.control.response=null;assert.equal(await h.api.save(),true);assert.equal(h.api.hasUnsavedChanges(),false);
});
test('duplicate saves are blocked while edits or deletion during save remain dirty and use the next confirmed baseline',async()=>{
  const h=harness();await h.api.load();const key=h.add(2);h.control.holdSave=true;const saving=h.api.save();assert.equal(h.elements.schoolScheduleSave.disabled,true);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(await h.api.save(),false);assert.equal(h.control.writes.length,1);
  h.edit(key,'end_time','09:45');h.control.pending.shift()();await saving;assert.equal(h.control.data[0].end_time,'09:00');assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.elements.schoolScheduleDays.nodes.find(node=>node.dataset.schoolKey===key&&node.dataset.schoolField==='end_time').value,'09:45');
  h.control.holdSave=false;await h.api.save();assert.deepEqual(h.control.writes[1].payload.p_expected,[{weekday:2,start_time:'08:00',end_time:'09:00'}]);assert.equal(h.api.hasUnsavedChanges(),false);
  h.api.updateSlot(key,'end_time','10:00');h.control.holdSave=true;const next=h.api.save();h.api.deleteSlot(key);h.control.pending.shift()();await next;assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.keys(2).length,0);
});
test('a snapshot read started before a completed save cannot replace its confirmed cloud schedule',async()=>{
  const h=harness();await h.api.load();let release;h.control.readHook=finish=>{const snapshot=finish();return new Promise(resolve=>{release=()=>resolve(snapshot)})};
  const reading=h.api.load();await Promise.resolve();await Promise.resolve();h.add(2);await h.api.save();release();await reading;assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,60);
});
test('account changes and same-account reauthentication isolate late save responses and clear all previews',async()=>{
  for(const nextUid of ['user-2','user-1']){
    const h=harness();await h.api.load();h.add(2);h.control.holdSave=true;const saving=h.api.save();h.api.clear();h.context.user={id:nextUid};await h.api.load();const fresh=h.add(3,'10:00','11:00');h.control.pending.shift()();await saving;
    assert.equal(h.keys(3)[0],fresh);assert.equal(h.keys(2).length,0);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,0);assert.equal(h.control.writes[0].uid,'user-1');assert.equal(h.elements.schoolScheduleCloudPreview.hidden,true);
  }
});
test('a late read from an old account cannot expose or replace the new account schedule',async()=>{
  const h=harness({rows:[row(2),row(2,'10:00','12:00',{user_id:'user-2',id:'new-owner'})]});let release;
  h.control.readHook=finish=>new Promise(resolve=>{release=()=>resolve(finish())});const oldLoad=h.api.load();await Promise.resolve();await Promise.resolve();h.api.clear();h.context.user={id:'user-2'};h.control.readHook=null;await h.api.load();release();await oldLoad;
  assert.equal(h.api.scheduleForDate('2026-10-13').courseOccupied,120);assert.match(h.elements.todaySchoolSchedule.textContent,/10:00–12:00/);
});
