import {fieldSearchTerms,fieldMatches} from '../../out/query/field-selection.js';

/** Selection is UI state; indices and all text transformations belong to the supplied core snapshot. */
export function selectItems(current, index, anchor, extend, toggle, indices) {
  const a = extend ? indices.indexOf(anchor) : -1;
  if (a >= 0) {
    const b = indices.indexOf(index);
    return indices.slice(Math.min(a, b), Math.max(a, b) + 1);
  }
  if (toggle) return current.includes(index) ? current.filter(value => value !== index) : [...current, index].sort((a, b) => a - b);
  return [index];
}

/** Render checked values as cells, without parsing expressions or remapping query identities. */
export function itemTable(entries, context) {
  const { element, button, labels: l, selected: initialSelection, choose: publishSelection, run: applyOperation, edit, compose, navigate, writable, busy } = context;
  const wrap = element('div', undefined, `item-table ${context.simple ? 'simple-field-list' : ''}`), toolbar = element('div', undefined, 'item-toolbar controls');
  toolbar.setAttribute('role', 'toolbar'); toolbar.setAttribute('aria-label', l.selection);
  const allIndices = entries.map(row => row.item.index), controls = [];
  const projection = context.filter ? entries.map(row => [row.item.preview, row.item.expression, row.item.visual?.alias].filter(Boolean).join(' ').toLocaleLowerCase()) : undefined;
  let terms = fieldSearchTerms(context.filter?.value ?? ''), indices = matchingIndices();
  function matchingIndices() {
    return terms.length && projection ? allIndices.filter((_, index) => fieldMatches(projection[index], terms)) : allIndices;
  }
  const visibleSet = () => new Set(indices);
  function prune(items, anchor, visible = visibleSet()) {
    return {items:items.filter(index => visible.has(index)),anchor:visible.has(anchor)?anchor:-1};
  }
  let selected = [...initialSelection], membership, anchor = context.anchor, active, first, last;
  if(terms.length){const next=prune(selected,anchor);selected=next.items;anchor=next.anchor;context.reconcile?.(selected,anchor);}
  const run = (operation, items = selected) => {if(operation.kind!=='move'||!terms.length)applyOperation(operation, items);};
  const updateSelection = () => {
    membership = new Set(selected);
    active = entries.filter(row => membership.has(row.item.index));
    first = active[0]; last = active.at(-1);
  };
  updateSelection();
  const reason = operation => !writable ? 'read_only' : operation==='move'&&terms.length ? 'filtered_order' : !active.length ? 'single_item'
    : active.find(row => row.item.unavailable[operation])?.item.unavailable[operation];
  toolbar.append(button(l.edit, () => edit(first), active.length !== 1 ? 'single_item' : reason('replace'), 'edit-selected'));
  toolbar.append(button(l.remove, () => run({kind:'remove'}), reason('remove'), 'remove-selected'));
  toolbar.append(button(l.copy, () => run({kind:'copy', to: entries[0]?.clause.items.length ?? 0}), reason('copy'), 'copy-selected'));
  toolbar.append(button('↑', () => run({kind:'move', to:first.item.index - 1}), !first || first.item.index === 0 ? 'single_item' : reason('move'), 'move-selected-up'));
  toolbar.append(button('↓', () => run({kind:'move', to:last.item.index + 2}), !last || last.item.index + 1 === last.clause.items.length ? 'single_item' : reason('move'), 'move-selected-down'));
  if(context.linkedText)toolbar.append(button(l.showInText,()=>context.locate(first),active.length===1?null:"single_item","show-in-text"));
  wrap.append(toolbar);
  const keys = context.simple ? ['expression'] : context.kind === 'sources' ? ['expression','alias'] : context.kind === 'order' ? ['expression','descending'] : ['group','index'].includes(context.kind) ? ['expression'] : ['expression','alias','aggregate'];
  let input, status, empty;
  if(context.filter){
    wrap.classList.add('result-filtered-table');
    const search=element('div',undefined,'result-search-controls');input=element('input');input.type='search';input.name='resultFilter';input.maxLength=256;input.placeholder=l.resultSearch;input.setAttribute('aria-label',l.resultSearch);input.value=context.filter.value;input.disabled=busy;
    status=element('span',undefined,'result-search-status');status.setAttribute('aria-live','polite');
    search.append(input,status);wrap.append(search);
    input.addEventListener('input',()=>applyFilter(input.value));
    input.addEventListener('keydown',event=>{
      if(event.key==='Escape'&&input.value){event.preventDefault();event.stopPropagation();input.value='';applyFilter('');}
      else if((event.key==='ArrowDown'||event.key==='Enter')&&indices.length){event.preventDefault();controls.find(row=>row.index===indices[0])?.tick.focus();}
    });
  }
  const commentColumn=!context.compact||entries.some(row=>row.item.comments||row.item.children?.length);
  const table = element('table');if(context.compact)table.classList.add('workspace-compact-table');if(!commentColumn)table.classList.add('no-comment-column'); table.setAttribute('aria-label', l.selection); table.setAttribute('aria-multiselectable','true');
  const head = element('thead'), tr = element('tr'), check = element('input'); check.type='checkbox'; check.setAttribute('aria-label',l.selectAll);
  check.checked = !!indices.length && active.length === indices.length; check.indeterminate = !!active.length && !check.checked; check.disabled = busy||!indices.length;
  check.addEventListener('change', () => choose(check.checked ? indices : []));
  const th = element('th'); th.append(check); tr.append(th); for (const key of keys) tr.append(element('th', key === 'descending' ? l.direction : context.simple ? l.selectedFields : context.compact&&key==='aggregate'?l.workspaceAggregate:l[key])); if(commentColumn)tr.append(element('th',l.comments)); head.append(tr); table.append(head);
  const body = element('tbody'), initiallyVisible = terms.length?visibleSet():undefined;
  for (const row of entries) {
    const { item }=row, value=item.visual, tr=element('tr'), chosen=membership.has(item.index);
    tr.dataset.item=String(item.index);if(initiallyVisible&&!initiallyVisible.has(item.index))tr.hidden=true; tr.tabIndex=chosen?0:-1; tr.setAttribute('aria-selected',String(chosen));
    const selectRow = event => choose(selectItems(selected,item.index,anchor,event.shiftKey,event.ctrlKey||event.metaKey,indices),item.index);
    const tick=element('input'); tick.type='checkbox'; tick.checked=chosen; tick.setAttribute('aria-label',`${l.selection} ${item.index+1}`); tick.disabled=busy;
    controls.push({ index: item.index, tr, tick, movable:writable&&!busy&&!item.unavailable.move });
    tick.addEventListener('click',event=>{event.stopPropagation();choose(selectItems(selected,item.index,anchor,event.shiftKey,true,indices),item.index);});
    const td=element('td'); td.append(tick); tr.append(td);
    for (const key of keys) {
      const cell=element('td'), cellValue=key==='expression'?(context.simple ? item.preview : value?.expression ?? value?.table ?? item.preview):value?.[key];
      const display=element('button', key==='descending'?(cellValue?l.descending:l.ascending):key==='aggregate'&&cellValue?l[cellValue]:String(cellValue??''),'cell-value eska-cell-button'); display.type='button'; display.title=String(cellValue??''); display.setAttribute('aria-label',`${l[key]} ${item.index+1}`);
      const openCell=()=> {
        if (!writable || busy || item.unavailable.replace) return;
        if (!value || !(key in value) ) { edit(row); return; }
        const input=element(['aggregate','descending'].includes(key)?'select':'input'); input.name=`cell-${key}`; input.setAttribute('aria-label',l[key]);
        if (key==='aggregate') for (const name of ['','sum','count','minimum','maximum','average']) { const option=element('option',name?l[name]:l.noAggregate);option.value=name; input.append(option); }
        if (key==='descending') for (const [name,label] of [['false',l.ascending],['true',l.descending]]) { const option=element('option',label);option.value=name;input.append(option); }
        input.value=String(value[key]??'');
        const accept=()=> { const expression=structuredClone(value); expression[key]=key==='aggregate'?(input.value||null):key==='descending'?input.value==='true':input.value; compose(expression,row.selection); };
        input.addEventListener('keydown',event=>{ if(event.key==='Enter'){event.preventDefault();accept();} if(event.key==='Escape'){event.preventDefault();context.cells.delete(`${row.selection.statement}:${row.selection.clause}:${item.index}:${key}`);cell.replaceChildren(display);} });
        input.addEventListener('input',()=>context.cells.set(`${row.selection.statement}:${row.selection.clause}:${item.index}:${key}`,input.value));
        input.value=context.cells.get(`${row.selection.statement}:${row.selection.clause}:${item.index}:${key}`)??input.value;
        cell.replaceChildren(input); input.focus(); if(input.select)input.select();
      };
      display.addEventListener('click',event=>{ if (!membership.has(item.index) || event.shiftKey || event.ctrlKey || event.metaKey) selectRow(event); });
      display.addEventListener('dblclick',openCell); display.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key==='F2'){event.preventDefault();openCell();}});
      cell.append(display); tr.append(cell);
      if(context.cells.has(`${row.selection.statement}:${row.selection.clause}:${item.index}:${key}`))openCell();
    }
    const comments=element('td');if(item.comments)comments.append(context.linkedText?button(String(item.comments),()=>context.comments(row),null,'item-comments'):element('span',String(item.comments)));
    for (const child of item.children??[]) comments.append(button(l.editNested,()=>navigate(child),null,'edit-nested'));
    if(commentColumn)tr.append(comments); tr.addEventListener('click',event=>{if(event.target===tr || event.target.tagName==='TD')selectRow(event);});
    tr.addEventListener('keydown',event=> {
      if(event.target!==tr && event.target!==tick)return;
      if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){event.preventDefault();choose(indices);}
      else if(event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)&&!reason('move')){event.preventDefault();if(event.key==='ArrowUp'&&first?.item.index>0)run({kind:'move',to:first.item.index-1});if(event.key==='ArrowDown'&&last?.item.index+1<last.clause.items.length)run({kind:'move',to:last.item.index+2});}
      else if(event.key==='Delete'&&!reason('remove')){event.preventDefault();run({kind:'remove'});}
      else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='d'&&!reason('copy')){event.preventDefault();run({kind:'copy',to:row.clause.items.length});}
      else if(event.key==='Enter')edit(row);
    });
    tr.draggable=!terms.length&&writable&&!busy&&!item.unavailable.move;
    tr.addEventListener('dragstart',event=> { if(terms.length){event.preventDefault();return;}const set=membership.has(item.index)?selected:[item.index]; choose(set,item.index,false); event.dataTransfer.setData('application/x-eska-items',JSON.stringify({clause:row.selection.clause,statement:row.selection.statement,items:set})); });
    tr.addEventListener('dragover',event=>{if(!terms.length&&event.dataTransfer.types.includes('application/x-eska-items')&&writable)event.preventDefault();});
    tr.addEventListener('drop',event=>{event.preventDefault();if(terms.length)return;try{const data=JSON.parse(event.dataTransfer.getData('application/x-eska-items'));if(data.statement===row.selection.statement&&data.clause===row.selection.clause)run({kind:'move',to:item.index},data.items);}catch{ /* Foreign drag data has no authority. */ }});
    body.append(tr);
  }
  function choose(items, nextAnchor = anchor, locate = true) {
    if(terms.length){const next=prune(items,nextAnchor);items=next.items;nextAnchor=next.anchor;}
    const previous = membership;
    selected = items; anchor = nextAnchor; updateSelection(); publishSelection(items, anchor, false, locate);
    refreshControls(previous);
  }
  function refreshControls(previous=membership){
    check.checked = !!indices.length && active.length === indices.length; check.indeterminate = !!active.length && !check.checked;check.disabled=busy||!indices.length;
    for (const { index, tr, tick } of controls) {
      const chosen = membership.has(index);
      if (previous.has(index) !== chosen) {
        tr.setAttribute('aria-selected',String(chosen)); tr.tabIndex=chosen?0:-1;
      }
      if (tick.checked !== chosen) tick.checked = chosen;
    }
    const reasons = [active.length !== 1 ? 'single_item' : reason('replace'), reason('remove'), reason('copy'),
      !first || first.item.index === 0 ? 'single_item' : reason('move'), !last || last.item.index+1 === last.clause.items.length ? 'single_item' : reason('move'), active.length===1?null:'single_item'];
    for (const [index, control] of [...toolbar.children].entries()) {
      control.disabled=!!reasons[index]||busy;
      control.title=control.getAttribute('aria-label')+(reasons[index]?`: ${context.reasonLabel(reasons[index])}`:'');
    }
  }
  function applyFilter(value){
    context.filter.change(value);terms=fieldSearchTerms(value);indices=matchingIndices();
    const visible=visibleSet();
    for(const row of controls){const shown=visible.has(row.index);if(row.tr.hidden===shown)row.tr.hidden=!shown;row.tr.draggable=!terms.length&&row.movable;}
    const next=prune(selected,anchor,visible);
    if(next.items.length!==selected.length||next.anchor!==anchor)choose(next.items,next.anchor,false);else refreshControls();
    refreshStatus();
  }
  function refreshStatus(){if(status){status.textContent=indices.length+'/'+allIndices.length;empty.hidden=!!indices.length;}}
  table.append(body); wrap.append(table);
  if(input){empty=element('p',l.noMatchingFields,'empty result-no-matches');wrap.append(empty);refreshStatus();refreshControls();}
  return wrap;
}
