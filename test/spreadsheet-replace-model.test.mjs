import assert from "node:assert/strict";
import test from "node:test";
import {isReplaceTextRequest,parseReplaceRange,isReplaceTextPlan} from "../out/spreadsheet-replace-model.js";
const request={query:"товар",replacement:"Материал",language:"ru",caseSensitive:false};
const snapshot="a".repeat(64);
const layout={rowCount:2,columnCount:3,rows:[{index:0,cells:[{column:1,texts:{ru:"Товар"}}]}]};
const receipt=()=>({snapshot,outputSnapshot:"b".repeat(64),resultSnapshot:"c".repeat(64),changed:true,paths:[{}],matchedCells:2,occurrences:2,skippedCells:1,skippedOccurrences:1,unchangedCells:0,unexaminedCells:0,cells:[{row:0,column:1,before:"Товар",after:"Материал",occurrences:1}]});
test("replace range and request are bounded and literal",()=>{assert.ok(isReplaceTextRequest(request));assert.deepEqual(parseReplaceRange("r3c4:R1C2"),{row:0,column:1,endRow:2,endColumn:3});assert.equal(parseReplaceRange(""),undefined);assert.equal(parseReplaceRange("R0C1"),null);assert.equal(parseReplaceRange("R100001C2"),null);assert.equal(isReplaceTextRequest({...request,query:""}),false);assert.equal(isReplaceTextRequest({...request,foo:1}),false);assert.ok(isReplaceTextRequest({...request,replacement:""}));});
test("review requires real cell content and coherent counts",()=>{assert.ok(isReplaceTextPlan(receipt(),request,layout,snapshot));for(const modify of [p=>p.cells[0].before="Старое",p=>p.cells.push(p.cells[0]),p=>p.occurrences=0,p=>p.changed=false,p=>p.snapshot="d".repeat(64),p=>p.cells[0].column=2]){const p=receipt();modify(p);assert.equal(isReplaceTextPlan(p,request,layout,snapshot),false);}assert.equal(isReplaceTextPlan(receipt(),{...request,range:{row:0,column:0,endRow:0,endColumn:0}},layout,snapshot),false);});
