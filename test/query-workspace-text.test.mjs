import {test} from 'node:test';
import assert from 'node:assert/strict';
import {displayRange, syntaxText} from '../resources/query/text.mjs';
import {layoutPreferences} from '../resources/query/layout.mjs';

test('unified preview converts only exact UTF-8 boundaries and keeps bounded preferences',()=>{
  assert.deepEqual(displayRange('😀Жabc',{start:4,end:6}),{start:2,end:3});
  assert.deepEqual(displayRange('😀Жabc',{start:0,end:9}),{start:0,end:6});
  assert.equal(displayRange('😀Жabc',{start:1,end:6}),undefined);
  assert.equal(displayRange('😀Жabc',{start:4,end:8.5}),undefined);
  const state=layoutPreferences({version:1,page:{0:'workspace'},workspacePreview:false});
  assert.equal(state.page[0],'workspace');assert.equal(state.workspacePreview,false);
  assert.equal(layoutPreferences({version:1,workspacePreview:'true'}).workspacePreview,null);
});

test('decorative highlights preserve exact text, strings/comments and the core selected range',()=>{
  const real=globalThis.document;
  const create=tag=>({tag,children:[],_text:'',className:'',
    append(...nodes){for(const n of nodes)this.children.push(...(n.tag==='fragment'?n.children:[n]));},
    replaceChildren(...nodes){this._text='';this.children=[];this.append(...nodes);},
    get textContent(){return this._text+this.children.map(n=>n.textContent).join('');},
    set textContent(value){this._text=value;this.children=[];}
  });
  globalThis.document={createDocumentFragment:()=>create('fragment'),createElement:create,createTextNode:value=>Object.assign(create('#text'),{_text:value})};
  try{
    const source='ВЫБРАТЬ &Дата, "😀 &НеПараметр" // &Комментарий\nИЗ Т', start=source.indexOf('&Дата');
    const root=create('pre');syntaxText(root,source,{start,end:start+'&Дата'.length});
    assert.equal(root.textContent,source);
    const all=(node)=>[node,...node.children.flatMap(all)];
    assert.deepEqual(all(root).filter(n=>n.tag==='mark').map(n=>n.textContent),['&Дата']);
    assert.deepEqual(all(root).filter(n=>n.className==='query-token-parameter').map(n=>n.textContent),['&Дата']);
    assert.ok(all(root).some(n=>n.className==='query-token-keyword'&&n.textContent==='ВЫБРАТЬ'));
    assert.ok(all(root).some(n=>n.className==='query-token-string'&&n.textContent.includes('&НеПараметр')));
    const large='ВЫБРАТЬ '.repeat(10000);syntaxText(root,large);assert.equal(root.textContent,large);assert.equal(root.children.length,0);
  }finally{globalThis.document=real;}
});
