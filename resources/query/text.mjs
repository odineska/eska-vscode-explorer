import grammar from "../language/sdbl.tmLanguage.json" with {type:"json"};

/** Highlight core-provided UTF-16 ranges without interpreting or injecting query markup. */
export function markedText(node,text,range){
  node.replaceChildren();
  if(!range){node.textContent=text;return;}
  const mark=document.createElement('mark');mark.className='linked-fragment';mark.textContent=text.slice(range.start,range.end);
  node.append(document.createTextNode(text.slice(0,range.start)),mark,document.createTextNode(text.slice(range.end)));
}

/** UTF-8 positions are already owned by the model; byte conversion here is only for display. */
export function displayRange(text,range){
  if(!range||range.start<0||range.end<range.start)return undefined;
  let offset=0,bytes=0,start;
  while(offset<=text.length){
    if(bytes===range.start)start=offset;
    if(bytes===range.end)return start===undefined?undefined:{start,end:offset};
    if(offset===text.length||bytes>range.end)return undefined;
    const cp=text.codePointAt(offset);bytes+=cp<=0x7f?1:cp<=0x7ff?2:cp<=0xffff?3:4;offset+=cp>0xffff?2:1;
  }
}
const keywordPattern=grammar.patterns.find(pattern=>pattern.name==='keyword.control.sdbl')?.match??'';
const keywords=new Set((keywordPattern.split('(?:')[1]?.split(')')[0]??'').split('|'));
/** Decorative highlighting only, from the shipped SDBL grammar. It never alters query text or eligibility. */
export function syntaxText(node,text,range){
  if(text.length>65536)return markedText(node,text,range);
  const spans=[];
  for(const match of text.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:""|[^"])*(?:"|$)|&[\p{L}_][\p{L}\p{N}_]*|[\p{L}_][\p{L}\p{N}_]*|[0-9]+(?:\.[0-9]+)?/gu)){
    const token=match[0],kind=token.startsWith('//')||token.startsWith('/*')?'comment':token.startsWith('"')?'string':token.startsWith('&')?'parameter':keywords.has(token.toUpperCase())?'keyword':/^[0-9]/.test(token)?'number':undefined;
    if(kind)spans.push({start:match.index,end:match.index+token.length,kind});
    if(spans.length>4096)return markedText(node,text,range);
  }
  const fragment=document.createDocumentFragment();let mark;
  const start=range?.start??-1,end=range?.end??-1;
  function append(a,b,kind){
    if(a>=b)return;
    if(a<start&&b>start){append(a,start,kind);append(start,b,kind);return;}
    if(a<end&&b>end){append(a,end,kind);append(end,b,kind);return;}
    let parent=fragment;
    if(start>=0&&a>=start&&b<=end){if(!mark){mark=document.createElement('mark');mark.className='linked-fragment';fragment.append(mark);}parent=mark;}
    if(kind){const span=document.createElement('span');span.className='query-token-'+kind;span.textContent=text.slice(a,b);parent.append(span);}
    else parent.append(document.createTextNode(text.slice(a,b)));
  }
  let cursor=0;for(const span of spans){append(cursor,span.start);append(span.start,span.end,span.kind);cursor=span.end;}append(cursor,text.length);node.replaceChildren(fragment);
}

/** A child dialog prevents interactive parent edits and has keyboard close/focus containment. */
export function mountDialog(root,dialog,close){
  dialog.setAttribute('role','dialog');dialog.setAttribute('aria-modal','true');
  for(const child of root.querySelectorAll(':scope > *'))if(child!==dialog)child.inert=true;
  dialog.inert=false;
  root.append(dialog);
  dialog.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();close();}
    if(event.key==='Tab'){
      const controls=[...dialog.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(node=>node.getClientRects().length);
      const next=controls[(controls.indexOf(document.activeElement)+(event.shiftKey?-1:1)+controls.length)%controls.length];
      if(next){event.preventDefault();next.focus();}
    }
  });
  queueMicrotask(()=>{if(!dialog.inert&&!dialog.contains(document.activeElement))dialog.querySelector('textarea,input:not(:disabled),select:not(:disabled),button:not(:disabled),[tabindex="0"]')?.focus();});
}

/** The editable buffer is private input; only an explicit core preview can turn it into a model. */
export function textEditor(buffer,{element,button,labels:l,submit,close,maxBytes,busy}){
  const dialog=element('form',undefined,'text-editor');dialog.setAttribute('aria-label',l.editText);dialog.append(element('h2',l.editText));
  const input=element('textarea');input.name='queryTextBuffer';input.value=buffer.text;input.spellcheck=false;input.setAttribute('aria-label',l.text);input.disabled=busy;input.maxLength=maxBytes;
  input.addEventListener('input',()=>{buffer.text=input.value;input.setCustomValidity('');});dialog.append(input);
  const accept=button(l.previewChanges,()=>{},null,'text-accept');accept.type='submit';dialog.append(accept,button(l.close,close,null,'text-cancel'));
  dialog.addEventListener('submit',event=>{event.preventDefault();if(new TextEncoder().encode(input.value).length>maxBytes)input.setCustomValidity(l.textLimit);if(!busy&&dialog.reportValidity())submit(input.value,buffer.revision);});
  input.addEventListener('keydown',event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();dialog.requestSubmit();}});return dialog;
}

/** Scroll only the code pane to the marked fragment, without moving its toolbar. */
export function revealMark(node){
  const mark=node?.querySelector('mark');if(!mark)return;
  const r=mark.getBoundingClientRect(),b=node.getBoundingClientRect(),margin=6;
  if(r.top<b.top+margin)node.scrollTop+=r.top-b.top-margin;
  else if(r.bottom>b.bottom-margin)node.scrollTop+=r.bottom-b.bottom+margin;
  if(r.left<b.left+margin)node.scrollLeft+=r.left-b.left-margin;
  else if(r.right>b.right-margin)node.scrollLeft+=r.right-b.right+margin;
}
