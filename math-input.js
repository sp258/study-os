// Shortcuts edit raw text only; the existing safe renderer owns MathJax output.
(() => {
  const TARGETS={wrongMethod:'wrongMethodPreview',correctMethod:'correctMethodPreview',errorNote:'errorNotePreview',mNote:'mNotePreview',variantAnswer:'variantAnswerPreview'};
  const GROUPS={basic:[['equals','='],['plus','+'],['minus','−'],['times','×'],['divide','÷'],['plusminus','±'],['neq','≠'],['less','<'],['greater','>'],['leq','≤'],['geq','≥'],['arrow','→'],['infinity','∞']],structure:[['sup','上标'],['sub','下标'],['frac','分数'],['sqrt','根号'],['paren','括号'],['abs','绝对值']],calculus:[['lim','lim 极限'],['int','∫ 积分'],['sum','Σ 求和']],matrix:[['pmatrix','矩阵'],['vmatrix','行列式']]};
  const labels={basic:'符号',structure:'结构',calculus:'高数',matrix:'线代'};
  const selections=new Map(),timers=new Map(),hints=new Map(),initialized=new Set();
  const lookup=id=>document.getElementById(id);
  const raw=id=>getRawEditor(id);
  function remember(id){const editor=lookup(id);if(editor)selections.set(id,{start:editor.selectionStart,end:editor.selectionEnd,visible:editor.value,raw:raw(id)})}
  function clear(id){
    for(const key of id?[id]:Object.keys(TARGETS)){selections.delete(key);clearTimeout(timers.get(key));timers.delete(key);const target=lookup(TARGETS[key]);if(target)renderSafeMath(target,'')}
  }
  function schedulePreview(id){
    if(!Object.hasOwn(TARGETS,id))return;
    clearTimeout(timers.get(id));
    timers.set(id,setTimeout(()=>{timers.delete(id);const editor=lookup(id),target=lookup(TARGETS[id]);if(editor&&target)renderSafeMath(target,raw(id))},220));
  }
  function template(key,selected){
    let text,start,end;
    if(key==='sup'||key==='sub'){text=`${key==='sup'?'^':'_'}{${selected}}`;start=2+selected.length;end=start}
    else if(key==='frac'){text=`\\frac{${selected}}{}`;start=selected?text.length-1:6;end=start}
    else if(key==='sqrt'){text=`\\sqrt{${selected}}`;start=6+selected.length;end=start}
    else if(key==='paren'||key==='abs'){const open=key==='paren'?'(':'|',close=key==='paren'?')':'|';text=`\\left${open}${selected}\\right${close}`;start=6+selected.length;end=start}
    else if(key==='lim'){text=`\\lim_{x\\to ${selected}} `;start=selected?text.length:11;end=start}
    else if(key==='int'||key==='sum'){text=`\\${key}_{${selected}}^{} `;start=selected?text.length-2:6;end=start}
    else if(key==='pmatrix'||key==='vmatrix'){const value=selected||'a';text=`\\begin{${key}}\n${value} & b \\\\\nc & d\n\\end{${key}}`;start=key.length+9;end=start+value.length}
    else return null;
    return {text,start,end};
  }
  function splitSurrogate(source,index){const before=source.charCodeAt(index-1),after=source.charCodeAt(index);return before>=0xD800&&before<=0xDBFF&&after>=0xDC00&&after<=0xDFFF}
  function splitDelimiter(source,index){
    if(source[index-1]==='$'&&source[index]==='$')return true;
    if(source[index-1]!=='\\'||!/[()[\]$]/.test(source[index]||''))return false;
    let escapes=0;for(let i=index-2;i>=0&&source[i]==='\\';i--)escapes++;
    return escapes%2===0;
  }
  function selectedDelimiter(source){
    for(let i=0;i<source.length;i++){if(source[i]==='\\'){if(/[()[\]]/.test(source[i+1]||''))return true;i++}else if(source[i]==='$')return true}
    return false;
  }
  function visibleOffset(source,offset){let visible=0;for(let i=0;i<offset;i++){if(source[i]==='\r'&&source[i+1]==='\n'&&i+1<offset)i++;visible++}return visible}
  function hint(id,message){const node=hints.get(id);if(node)node.textContent=message}
  function insert(id,key){
    const editor=lookup(id);if(!editor||!Object.hasOwn(TARGETS,id))return false;
    let restore=null;
    try{
      const source=raw(id),saved=selections.get(id),valid=document.activeElement!==editor&&saved&&saved.visible===editor.value&&saved.raw===source;
      const start=rawTextOffset(source,valid?saved.start:editor.selectionStart),end=rawTextOffset(source,valid?saved.end:editor.selectionEnd);
      if(splitSurrogate(source,start)||splitSurrogate(source,end)){hint(id,'请完整选中字符后插入，原文未修改。');return false}
      if(splitDelimiter(source,start)||splitDelimiter(source,end)){hint(id,'请将光标移到公式分隔符之外或完整公式内部；原文未修改。');return false}
      const symbol=GROUPS.basic.find(item=>item[0]===key)?.[1],selected=source.slice(start,end);
      const spec=symbol?{text:symbol,start:symbol.length,end:symbol.length}:template(key,selected);
      if(!spec)return false;
      const before=walkTextOutsideMath(source.slice(0,start),()=>{}),after=walkTextOutsideMath(source.slice(0,end),()=>{});
      if(before!==after||selectedDelimiter(selected)){hint(id,'请只选择公式内部的内容，避免跨过公式分隔符；原文未修改。');return false}
      if(!symbol){
        let escapes=0;for(let i=start-1;i>=0&&source[i]==='\\';i--)escapes++;
        if(!before&&escapes%2){hint(id,'光标前有未配对的反斜杠，请先完成输入再插入公式；原文未修改。');return false}
        if(!before){spec.text=`$${spec.text}$`;spec.start++;spec.end++}
      }
      const next=source.slice(0,start)+spec.text+source.slice(end);
      restore={source,start:valid?saved.start:editor.selectionStart,end:valid?saved.end:editor.selectionEnd};
      setRawEditor(id,next);editor.focus({preventScroll:true});
      editor.setSelectionRange(visibleOffset(next,start+spec.start),visibleOffset(next,start+spec.end));
      remember(id);editor.dispatchEvent(new Event('input',{bubbles:true}));
      hint(id,symbol?'已插入符号。':'已插入公式模板；公式外自动加 $…$，公式内直接插入。');return true;
    }catch(error){
      if(restore){
        try{setRawEditor(id,restore.source)}catch{}
        try{editor.setSelectionRange(restore.start,restore.end)}catch{}
        try{editor.focus({preventScroll:true})}catch{}
        clearTimeout(timers.get(id));timers.delete(id);
        try{renderSafeMath(lookup(TARGETS[id]),raw(id))}catch{}
      }
      let unchanged=!restore;try{if(restore)unchanged=raw(id)===restore.source}catch{}
      hint(id,unchanged?'快捷输入暂未完成，原文保留，请继续手动编辑。':'快捷输入未完成，请核对当前内容后继续手动编辑。');return false;
    }
  }
  function init(){
    for(const id of Object.keys(TARGETS)){
      const editor=lookup(id);if(!editor||initialized.has(id))continue;initialized.add(id);
      const toolbar=document.createElement('div');toolbar.className='math-toolbar';toolbar.dataset.mathFor=id;
      const group=document.createElement('select');group.className='math-group';group.setAttribute('aria-label','数学快捷输入分组');
      for(const [value,label] of Object.entries(labels)){const option=document.createElement('option');option.value=value;option.textContent=label;group.append(option)}group.value='basic';
      const tools=document.createElement('div');tools.className='math-tools';tools.setAttribute('role','group');tools.setAttribute('aria-label','插入数学符号或公式模板');
      const notice=document.createElement('p');notice.className='math-input-hint';notice.setAttribute('role','status');notice.textContent='结构模板在公式外自动加 $…$；支持中英文与公式混合输入。';hints.set(id,notice);
      const buttons=()=>{
        tools.replaceChildren();
        for(const [key,label] of GROUPS[group.value]){
          const button=document.createElement('button');button.type='button';button.className='math-tool';button.dataset.mathKey=key;button.textContent=label;button.setAttribute('aria-label',`插入${label}`);
          button.addEventListener('pointerdown',event=>{if(document.activeElement===editor)remember(id);if(event.pointerType==='mouse')event.preventDefault()});
          // Compatibility mouse events follow a touch tap, but not a scroll.
          button.addEventListener('mousedown',event=>event.preventDefault());
          button.addEventListener('click',()=>insert(id,key));tools.append(button);
        }
      };
      group.addEventListener('change',buttons);buttons();toolbar.append(group,tools);editor.parentNode.insertBefore(toolbar,editor);editor.insertAdjacentElement('afterend',notice);
      for(const name of ['select','keyup','pointerup','focus','blur'])editor.addEventListener(name,()=>remember(id));
      editor.addEventListener('input',()=>{remember(id);schedulePreview(id)});
    }
    if(!init.selectionListener){document.addEventListener('selectionchange',()=>{const id=document.activeElement?.id;if(Object.hasOwn(TARGETS,id))remember(id)});init.selectionListener=true}
  }
  window.MathInput=Object.freeze({init,insert,schedulePreview,clear,template,TARGETS});
})();
