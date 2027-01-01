import { fieldSearchTerms, fieldMatches } from '../../out/query/field-selection.js';

/** Text controls use native UTF-16 selection; ESKA still validates the entire resulting expression. */
export function insertAtSelection(control, value, replace=false) {
  const start=replace?0:control.selectionStart??control.value.length,end=replace?control.value.length:control.selectionEnd??start;
  control.setRangeText(value,start,end,'end');control.dispatchEvent(new Event('input',{bubbles:true}));control.focus();
}

/** Pick a full field identity for an explicit operand, without assembling or interpreting query text. */
export function expressionTools(form, {element,button,labels:l,fields,state}) {
  const controls=[...form.querySelectorAll('input:not([type=checkbox]),textarea')].filter(node=>!['alias','table','name'].includes(node.name));
  if(!controls.length)return;
  const names=controls.map(control=>control.closest('label')?.firstChild?.textContent?.trim()||control.getAttribute('aria-label')||l.expression);
  const counts=new Map(),seen=new Map();
  for(const name of names)counts.set(name,(counts.get(name)??0)+1);
  const labelAt=index=>{const name=names[index],ordinal=(seen.get(name)??0)+1;seen.set(name,ordinal);return counts.get(name)>1?`${name} (${ordinal})`:name;};
  // The selection is local to this form, including compound predicates with repeated operands.
  const tools=element('details',undefined,'expression-tools');tools.open=state.open===true;tools.addEventListener('toggle',()=>{if(tools.isConnected)state.open=tools.open;});
  tools.append(element('summary',l.insertField));
  const bar=element('div',undefined,'expression-picker-controls');
  const targetLabel=element('label',l.fieldTarget),target=element('select');target.className='expression-target';target.name='expressionTarget';
  for(const [index,control] of controls.entries()){const item=element('option',labelAt(index));item.value=String(index);item.disabled=control.disabled;target.append(item);}
  let active=controls[state.target]&&!controls[state.target].disabled?state.target:controls.findIndex(control=>!control.disabled);
  target.value=String(active);target.disabled=active<0;
  function chooseTarget(index){if(controls[index]&&!controls[index].disabled){active=index;state.target=index;target.value=String(index);}}
  for(const [index,control] of controls.entries())control.addEventListener('focus',()=>chooseTarget(index));
  for(const event of ['input','change'])target.addEventListener(event,()=>chooseTarget(Number(target.value)));targetLabel.append(target);
  const modeLabel=element('label',l.fieldInsertMode),mode=element('select');mode.className='expression-mode';mode.name='expressionMode';
  for(const [value,label] of [['insert',l.fieldInsertAtCursor],['replace',l.fieldReplaceExpression]]){const option=element('option',label);option.value=value;mode.append(option);}
  mode.value=state.mode==='replace'?'replace':'insert';for(const event of ['input','change'])mode.addEventListener(event,()=>{state.mode=mode.value;});modeLabel.append(mode);bar.append(targetLabel,modeLabel);
  const search=element('input');search.type='search';search.name='expressionSearch';search.value=state.search??'';search.placeholder=l.fieldSearch;search.setAttribute('aria-label',l.fieldSearch);
  const status=element('small',undefined,'expression-match-status');status.setAttribute('aria-live','polite');bar.append(search,status);tools.append(bar);
  const choices=element('div',undefined,'expression-choices');choices.setAttribute('aria-label',l.fieldSearch);tools.append(choices);
  const records=[...new Set(fields)].map(value=>({value,folded:value.toLocaleLowerCase()}));
  let shown=[],buttons=new Map();
  function pick(value){chooseTarget(Number(target.value));const control=controls[active];if(control&&!control.disabled)insertAtSelection(control,value,mode.value==='replace');}
  function focus(index){const value=shown[Math.max(0,Math.min(shown.length-1,index))];if(value!==undefined){const node=buttons.get(value);node?.focus();node?.scrollIntoView({block:'nearest'});}}
  function create(value){const node=button(value,()=>pick(value),null,'insert-expression-field');node.title=value;node.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();focus(shown.indexOf(value)+(event.key==='ArrowDown'?1:-1));}
    else if(event.key==='Home'||event.key==='End'){event.preventDefault();focus(event.key==='Home'?0:shown.length-1);}
  });return node;}
  /** Reuse still-visible buttons and never ask the backend for a text filter. */
  function draw(){
    const terms=fieldSearchTerms(search.value),next=[];let matches=0;
    for(const record of records)if(fieldMatches(record.folded,terms)){matches++;if(next.length<100)next.push(record.value);}
    status.textContent=matches?`${l.fieldMatches}: ${next.length}/${matches}`:l.noMatchingFields;
    if(next.length===shown.length&&next.every((value,index)=>value===shown[index]))return;
    const retained=new Map(next.map(value=>[value,buttons.get(value)??create(value)]));choices.replaceChildren(...retained.values());shown=next;buttons=retained;
  }
  search.addEventListener('input',()=>{state.search=search.value;draw();});
  search.addEventListener('keydown',event=>{
    if(event.key==='ArrowDown'||event.key==='Enter'){event.preventDefault();if(event.key==='ArrowDown')focus(0);else if(shown.length)pick(shown[0]);}
    else if(event.key==='Escape'&&search.value){event.preventDefault();event.stopPropagation();search.value=state.search='';draw();}
  });
  draw();form.append(tools);
}
