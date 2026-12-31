import test from "node:test";import assert from "node:assert/strict";
import {referenceChoices,isReferenceQuery,isReferenceResult,referenceKey} from "../out/spreadsheet-reference-model.js";
const q={kind:"area",name:"Шапка"},snapshot="a".repeat(64);
const hit={relativePath:"Ext/ManagedApplicationModule.bsl",sourceSnapshot:"b".repeat(64),line:1,column:3,endColumn:8,confidence:"explicitTemplate",syntax:"getArea"};
const result={snapshot,kind:q.kind,name:q.name,offset:0,nextOffset:null,total:1,items:[hit],scanComplete:true,dynamicReferencesUnknown:true,scanScope:"modulesMentioningTemplate",scannedModules:1,skippedModules:0,scanBounded:false};
test("reference selections retain independent area, parameter, detail and drawing identity",()=>{
 const layout={formats:[{fillType:"Template"}],areas:[{name:"Шапка"}],rows:[{cells:[{parameter:"Имя",detailParameter:"Имя",format:1,texts:{ru:"Счёт [Номер]"}}]}],drawings:[{names:["Имя"],parameter:"Имя"}]};
 const choices=referenceChoices(layout).map(referenceKey);
 assert.deepEqual(new Set(choices),new Set(["area:Шапка","parameter:Имя","parameter:Номер","detail:Имя","drawing:Имя"]));
 assert.equal(isReferenceQuery({kind:"area",name:"bad:query"}),false);
 assert.ok(isReferenceQuery(q));
});
test("reference results reject mismatched snapshot and unsafe paths or impossible spans",()=>{
 assert.ok(isReferenceResult(result,q,snapshot,0));
 assert.equal(isReferenceResult(result,q,"c".repeat(64),0),false);
 for(const path of ["../wrong.bsl","/tmp/wrong.bsl","C:\\Users\\wrong.bsl","Ext/../wrong.bsl","Ext/x.xml"]){
  assert.equal(isReferenceResult({...result,items:[{...hit,relativePath:path}]},q,snapshot,0),false,path);
 }
 assert.equal(isReferenceResult({...result,items:[{...hit,endColumn:3}]},q,snapshot,0),false);
 assert.equal(isReferenceResult({...result,dynamicReferencesUnknown:false},q,snapshot,0),false);
});
