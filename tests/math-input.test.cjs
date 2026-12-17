const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const app=readFileSync(path.join(__dirname,'..','app.js'),'utf8');
const source=readFileSync(path.join(__dirname,'..','math-input.js'),'utf8');
function harness(){
  const ids=['wrongMethod','correctMethod','errorNote','mNote','variantAnswer'],nodes={},previewCalls=[],jobs=new Map();let now=0,nextTimer=0;
  const document={activeElement:null,listeners:{},getElementById:id=>nodes[id]||null,createElement:tag=>new Element(tag),addEventListener(name,fn){(this.listeners[name]??=[]).push(fn)}};
  class Element{
    constructor(tag='div',id=''){this.tagName=tag.toUpperCase();this.id=id;this._value='';this.selectionStart=0;this.selectionEnd=0;this.children=[];this.dataset={};this.listeners={};this.attributes={};this.textContent='';this.focusOptions=[]}
    set value(value){this._value=String(value).replace(/\r\n?/g,'\n');this.selectionStart=this.selectionEnd=this._value.length}
    get value(){return this._value}
    append(...children){for(const child of children){this.children.push(child);child.parentNode=this}}
    replaceChildren(...children){this.children=[];this.append(...children)}
    insertBefore(child,before){this.children.splice(this.children.indexOf(before),0,child);child.parentNode=this}
    insertAdjacentElement(_position,child){const parent=this.parentNode;parent.children.splice(parent.children.indexOf(this)+1,0,child);child.parentNode=parent}
    setAttribute(name,value){this.attributes[name]=value}
    addEventListener(name,fn){(this.listeners[name]??=[]).push(fn)}
    dispatchEvent(event){for(const fn of this.listeners[event.type]||[])fn(event);return true}
    focus(options){if(document.activeElement!==this){document.activeElement?.dispatchEvent({type:'blur'});document.activeElement=this;this.dispatchEvent({type:'focus'})}this.focusOptions.push(options)}
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;this.dispatchEvent({type:'select'})}
  }
  for(const id of ids){nodes[id]=new Element('textarea',id);const parent=new Element();parent.append(nodes[id]);nodes[id+'Preview']=new Element('div',id+'Preview')}
  const context={document,window:{},console,Event:class{constructor(type,options){this.type=type;Object.assign(this,options)}},setTimeout(fn,delay){const id=++nextTimer;jobs.set(id,{fn,at:now+delay});return id},clearTimeout(id){jobs.delete(id)},renderSafeMath(target,value){previewCalls.push({id:target.id,raw:value});target.textContent=value}};
  vm.createContext(context);
  vm.runInContext(app.slice(app.indexOf('const $='),app.indexOf('// Remember clipboard')),context);
  vm.runInContext(app.slice(app.indexOf('function walkTextOutsideMath'),app.indexOf('function splitTextTags')),context);
  vm.runInContext(source,context);const api=context.window.MathInput;api.init();
  function set(id,value,start=value.length,end=start){context.__id=id;context.__value=value;vm.runInContext('setRawEditor(__id,__value)',context);nodes[id].focus();nodes[id].setSelectionRange(start,end)}
  return {api,nodes,document,previewCalls,context,set,get(id){context.__id=id;return vm.runInContext('getRawEditor(__id)',context)},advance(ms){now+=ms;for(const [id,job]of [...jobs])if(job.at<=now){jobs.delete(id);job.fn()}},toolbar(id){return nodes[id].parentNode.children.find(node=>node.dataset.mathFor===id)}};
}
test('toolbar has exactly the requested thirteen symbols and initializes once per editor',()=>{
  const h=harness(),toolbar=h.toolbar('wrongMethod');assert.equal(toolbar.children[1].children.map(button=>button.textContent).join(''),'=+−×÷±≠<>≤≥→∞');
  h.api.init();assert.equal(h.nodes.wrongMethod.parentNode.children.filter(node=>node.dataset.mathFor==='wrongMethod').length,1);
});
test('a Unicode symbol inserts at the middle without rewriting Chinese, emoji, formula or edge spaces',()=>{
  const h=harness();h.set('wrongMethod','  中文 😀 后面 $α^2$  ',5);assert.equal(h.api.insert('wrongMethod','leq'),true);assert.equal(h.get('wrongMethod'),'  中文 ≤😀 后面 $α^2$  ');assert.equal(h.nodes.wrongMethod.selectionStart,6);
});
test('selected Unicode and CRLF remain exact raw text when embedded into a fraction',()=>{
  const h=harness();h.set('correctMethod','前\r\nα😀\r\n后',2,5);h.api.insert('correctMethod','frac');
  assert.equal(h.get('correctMethod'),'前\r\n$\\frac{α😀}{}$\r\n后');assert.equal(h.nodes.correctMethod.value.slice(h.nodes.correctMethod.selectionStart-1,h.nodes.correctMethod.selectionStart+1),'{}');
});
for(const [key,expected,caret]of [['sup','$^{}$',3],['sub','$_{}$',3],['frac','$\\frac{}{}$',7],['sqrt','$\\sqrt{}$',7],['paren','$\\left(\\right)$',7],['abs','$\\left|\\right|$',7],['lim','$\\lim_{x\\to } $',12],['int','$\\int_{}^{} $',7],['sum','$\\sum_{}^{} $',7]]){
  test(`${key} template wraps in mixed prose and places the caret at its first argument`,()=>{const h=harness();h.set('mNote','解释：最后',3);h.api.insert('mNote',key);assert.equal(h.get('mNote'),'解释：'+expected+'最后');assert.equal(h.nodes.mNote.selectionStart,3+caret);assert.equal(h.nodes.mNote.selectionEnd,3+caret)});
}
test('superscript embeds selected content into the exponent and preserves the rest',()=>{const h=harness();h.set('wrongMethod','x 2 中文',2,3);h.api.insert('wrongMethod','sup');assert.equal(h.get('wrongMethod'),'x $^{2}$ 中文');assert.equal(h.nodes.wrongMethod.selectionStart,6)});
for(const key of ['pmatrix','vmatrix'])test(`${key} leaves a,b,c,d editable and selects the first cell`,()=>{
  const h=harness();h.set('variantAnswer','矩阵：',3);h.api.insert('variantAnswer',key);assert.equal(h.get('variantAnswer'),`矩阵：$\\begin{${key}}\na & b \\\\\nc & d\n\\end{${key}}$`);assert.equal(h.nodes.variantAnswer.value.slice(h.nodes.variantAnswer.selectionStart,h.nodes.variantAnswer.selectionEnd),'a');
});
for(const [open,close]of [['$','$'],['$$','$$'],['\\(','\\)'],['\\[','\\]']])test(`insertion inside ${open}…${close} retains its original delimiters without nesting`,()=>{
  const h=harness(),value=`前${open}α${close}后`;h.set('errorNote',value,1+open.length,2+open.length);h.api.insert('errorNote','sqrt');assert.equal(h.get('errorNote'),`前${open}\\sqrt{α}${close}后`);
});
test('an unfinished formula opener remains available for editing without adding another pair',()=>{const h=harness();h.set('errorNote','推导 $x',5);h.api.insert('errorNote','frac');assert.equal(h.get('errorNote'),'推导 $x\\frac{}{}')});
test('escaped dollar outside a formula is preserved and does not disable automatic wrapping',()=>{const h=harness();h.set('mNote','价格 \\$5 ',7);h.api.insert('mNote','sqrt');assert.equal(h.get('mNote'),'价格 \\$5 $\\sqrt{}$')});
test('keyboard toolbar activation uses the last textarea selection and restores focus without scrolling',()=>{
  const h=harness();h.set('wrongMethod','左右',1);const button=h.toolbar('wrongMethod').children[1].children[0];button.focus();button.dispatchEvent({type:'click'});assert.equal(h.get('wrongMethod'),'左=右');assert.equal(h.document.activeElement,h.nodes.wrongMethod);assert.equal(h.nodes.wrongMethod.focusOptions.at(-1).preventScroll,true);
});
test('mouse pointerdown keeps selection while touch pointerdown permits horizontal dragging',()=>{
  const h=harness();h.set('wrongMethod','abc',1,2);const button=h.toolbar('wrongMethod').children[1].children[0];let prevented=0;
  button.dispatchEvent({type:'pointerdown',pointerType:'mouse',preventDefault(){prevented++}});assert.equal(prevented,1);
  button.dispatchEvent({type:'pointerdown',pointerType:'touch',preventDefault(){prevented++}});assert.equal(prevented,1);assert.equal(h.get('wrongMethod'),'abc');
  button.dispatchEvent({type:'mousedown',preventDefault(){prevented++}});assert.equal(prevented,2);
});
test('an unmatched trailing backslash cannot escape the automatically inserted opening delimiter',()=>{
  const h=harness();h.set('mNote','前文 \\');assert.equal(h.api.insert('mNote','frac'),false);assert.equal(h.get('mNote'),'前文 \\');
  h.set('mNote','前文 \\\\');assert.equal(h.api.insert('mNote','frac'),true);assert.equal(h.get('mNote'),'前文 \\\\$\\frac{}{}$');
});
test('rapid edits preview only the latest raw text after 220ms and never interpret HTML',()=>{
  const h=harness();h.set('mNote','first');h.nodes.mNote.dispatchEvent({type:'input'});h.advance(100);h.set('mNote','<img onerror=evil()> $x^2$\r\n中文');h.nodes.mNote.dispatchEvent({type:'input'});h.advance(219);assert.equal(h.previewCalls.length,0);h.advance(1);assert.deepEqual(h.previewCalls,[{id:'mNotePreview',raw:'<img onerror=evil()> $x^2$\r\n中文'}]);
});
test('all five preview targets debounce separately and clear cancels record-specific pending work',()=>{
  const h=harness();for(const id of Object.keys(h.api.TARGETS)){h.set(id,id);h.nodes[id].dispatchEvent({type:'input'})}h.api.clear('wrongMethod');h.advance(220);assert.equal(h.previewCalls.filter(call=>call.raw).length,4);assert.deepEqual(h.previewCalls.filter(call=>call.id==='wrongMethodPreview'),[{id:'wrongMethodPreview',raw:''}]);h.api.clear();
});
test('account clear removes hidden old previews and cancels old work without writing into any editor',()=>{
  const h=harness();h.set('mNote','旧账号公式 $A^T$\r\n原文');h.nodes.mNote.dispatchEvent({type:'input'});h.advance(220);assert.equal(h.nodes.mNotePreview.textContent,'旧账号公式 $A^T$\r\n原文');
  h.nodes.mNote.dispatchEvent({type:'input'});h.api.clear();assert.equal(h.nodes.mNotePreview.textContent,'');assert.equal(h.get('mNote'),'旧账号公式 $A^T$\r\n原文');
  h.set('mNote','新账号正文');h.advance(500);assert.equal(h.nodes.mNotePreview.textContent,'');h.nodes.mNote.dispatchEvent({type:'input'});h.advance(220);assert.equal(h.nodes.mNotePreview.textContent,'新账号正文');
});
for(const phase of ['focus','selection','dispatch'])test(`an exception during ${phase} restores exact raw text and its selection`,()=>{
  const h=harness();const original='前\r\nα😀\r\n后';h.set('wrongMethod',original,2,5);const editor=h.nodes.wrongMethod;
  const method=phase==='focus'?'focus':phase==='selection'?'setSelectionRange':'dispatchEvent',base=editor[method].bind(editor);let fail=true;
  editor[method]=(...args)=>{if(fail){fail=false;throw new Error('simulated browser failure')}return base(...args)};
  assert.equal(h.api.insert('wrongMethod','frac'),false);assert.equal(h.get('wrongMethod'),original);assert.equal(editor.selectionStart,2);assert.equal(editor.selectionEnd,5);h.advance(300);assert.ok(h.previewCalls.every(call=>call.raw===original));
});
test('changed editor content invalidates a toolbar selection snapshot instead of using stale offsets',()=>{
  const h=harness();h.set('wrongMethod','old content',2);const button=h.toolbar('wrongMethod').children[1].children[0];button.focus();h.context.__id='wrongMethod';h.context.__value='新';vm.runInContext('setRawEditor(__id,__value)',h.context);button.dispatchEvent({type:'click'});assert.equal(h.get('wrongMethod'),'新=');
});
for(const value of ['$A$','$$A$$','\\(A\\)','\\[A\\]'])test(`selecting a whole ${value} formula fails safely without nested delimiters or data loss`,()=>{const h=harness();h.set('wrongMethod',value,0,value.length);assert.equal(h.api.insert('wrongMethod','frac'),false);assert.equal(h.get('wrongMethod'),value)});
test('a range crossing math boundaries and a caret inside a two-character delimiter preserve the source',()=>{
  const h=harness();h.set('wrongMethod','文 $A$ 后',0,4);assert.equal(h.api.insert('wrongMethod','frac'),false);assert.equal(h.get('wrongMethod'),'文 $A$ 后');
  h.set('wrongMethod','$$A$$',1);assert.equal(h.api.insert('wrongMethod','sqrt'),false);assert.equal(h.get('wrongMethod'),'$$A$$');
  h.set('wrongMethod','\\(A\\)',1);assert.equal(h.api.insert('wrongMethod','plus'),false);assert.equal(h.get('wrongMethod'),'\\(A\\)');
});
test('a selection that would split a surrogate pair is rejected without creating damaged Unicode',()=>{const h=harness();h.set('wrongMethod','α😀后',2);assert.equal(h.api.insert('wrongMethod','equals'),false);assert.equal(h.get('wrongMethod'),'α😀后')});
test('unknown or invalid helper context fails without rewriting the raw source',()=>{const h=harness();h.set('wrongMethod','  原文  ',2);assert.equal(h.api.insert('wrongMethod','missing'),false);h.context.walkTextOutsideMath=()=>{throw new Error('invalid')};assert.equal(h.api.insert('wrongMethod','frac'),false);assert.equal(h.get('wrongMethod'),'  原文  ')});
