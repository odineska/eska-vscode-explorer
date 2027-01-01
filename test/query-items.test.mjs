import {test} from 'node:test';
import assert from 'node:assert/strict';
import {itemTable, selectItems} from '../resources/query/items.mjs';
/** Filtered rows use visible UI order; selection never invents a hidden core index. */
test('item selection supports replace toggle range and filtered select all',()=>{
 const indices=[0,2,4,7];
 assert.deepEqual(selectItems([0],4,0,false,false,indices),[4]);
 assert.deepEqual(selectItems([0],4,0,false,true,indices),[0,4]);
 assert.deepEqual(selectItems([0,4],0,4,false,true,indices),[4]);
 assert.deepEqual(selectItems([0],7,2,true,false,indices),[2,4,7]);
 assert.deepEqual(selectItems([0],2,99,true,false,indices),[2]);
});

test('bulk selection preserves filtered command order and touches only changed rows', () => {
  let writes = 0, selection, command;
  const element = () => ({
    children: [], dataset: {}, listeners: {}, attributes: {},
    append(...items) { this.children.push(...items); },
    addEventListener(name, fn) { this.listeners[name] = fn; },
    setAttribute(name, value) { this.attributes[name] = value; if (name === 'aria-selected') writes++; },
    getAttribute(name) { return this.attributes[name]; },
  });
  const indices = Array.from({ length: 500 }, (_, i) => 2 * i);
  const clause = { items: indices }, entries = indices.map(index => ({
    item: { index, unavailable: {} }, clause, selection: { statement: 0, clause: 0, item: index },
  }));
  const table = itemTable(entries, { element, button: element, labels: {}, simple: true, cells: new Map(),
    selected: [], writable: true, reasonLabel: String, choose(items) { selection = items; },
    run(_, items) { command = items; } });
  const body = table.children[1].children[1], rows = body.children;
  const key = (key, ctrlKey = false) => rows[0].listeners.keydown({ target: rows[0], key, ctrlKey, preventDefault() {} });
  key('a', true);
  assert.deepEqual(selection, indices);
  assert.ok(rows.every(row => row.tabIndex === 0 && row.attributes['aria-selected'] === 'true'));
  writes = 0;
  rows[2].listeners.click({ target: rows[2], ctrlKey: true });
  assert.equal(writes, 1);
  assert.equal(rows[2].children[0].children[0].checked, false);
  rows[7].listeners.click({ target: rows[7], shiftKey: true });
  key('Delete');
  assert.deepEqual(command, indices.slice(2, 8));
});

/** Native text controls expose UTF-16 offsets, including surrogate pairs and a selected replacement. */
test('expression insertion uses the cursor and not a reconstructed SQL expression',async()=>{
 const {insertAtSelection}=await import('../resources/query/expression.mjs');
 let event,focused=false;
 const control={value:'😀 + old',selectionStart:5,selectionEnd:8,setRangeText(value,start,end){this.value=this.value.slice(0,start)+value+this.value.slice(end);this.selectionStart=this.selectionEnd=start+value.length;},dispatchEvent(value){event=value;},focus(){focused=true;}};
 insertAtSelection(control,'T.Name');assert.equal(control.value,'😀 + T.Name');assert.equal(control.selectionStart,11);assert.equal(event.type,'input');assert.equal(focused,true);
});

test('result filter drops hidden selection, selects visible indices and prevents reordering',()=>{
  let chosen, command, filter='', located, reconciled;
  const element=(tag,text,cls)=>({tag,text,cls,children:[],dataset:{},listeners:{},attributes:{},hidden:false,classList:{add(){}},
    append(...children){this.children.push(...children);}, addEventListener(name,fn){this.listeners[name]=fn;},
    setAttribute(name,value){this.attributes[name]=value;},getAttribute(name){return this.attributes[name];}});
  const button=(label,action,reason,cls)=>Object.assign(element('button',label,cls),{action,disabled:!!reason});
  const clause={items:[0,1,2,3]}, entries=clause.items.map(index=>({item:{index,preview:'Catalog.Field'+index,expression:'Catalog.Field'+index,visual:{alias:index%2?'Итог'+index:'Другое'+index},unavailable:{}},clause,selection:{statement:0,clause:0,item:index}}));
  const wrap=itemTable(entries,{element,button,labels:{},simple:true,cells:new Map(),writable:true,selected:[0],anchor:0,reasonLabel:String,
    filter:{value:'',change(value){filter=value;}},reconcile(items){reconciled=items;},choose(items,anchor,redraw,locate){chosen=items;located=locate;},run(operation,items){command={operation,items};}});
  const [toolbar,search,table]=wrap.children, input=search.children[0], rows=table.children[1].children, header=table.children[0].children[0].children[0].children[0];
  input.value='итог';input.listeners.input();
  assert.equal(filter,'итог');assert.deepEqual(chosen,[]);assert.equal(located,false);assert.equal(reconciled,undefined);
  assert.deepEqual(rows.filter(row=>!row.hidden).map(row=>+row.dataset.item),[1,3]);
  assert.equal(search.children[1].textContent,'2/4');
  header.checked=true;header.listeners.change();
  assert.deepEqual(chosen,[1,3]);assert.ok(toolbar.children[3].disabled&&toolbar.children[4].disabled);
  assert.ok(rows.every(row=>!row.draggable));
  rows[1].listeners.keydown({target:rows[1],key:'ArrowDown',altKey:true,preventDefault(){}});
  assert.equal(command,undefined);
  rows[1].listeners.keydown({target:rows[1],key:'Delete',preventDefault(){}});
  assert.deepEqual(command,{operation:{kind:'remove'},items:[1,3]});
  input.value='нет';input.listeners.input();assert.deepEqual(chosen,[]);assert.ok(header.disabled);
  input.value='';input.listeners.input();assert.ok(rows.every(row=>!row.hidden&&row.draggable));assert.deepEqual(chosen,[]);
});
