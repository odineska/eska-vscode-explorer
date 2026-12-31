import assert from "node:assert/strict";
import test from "node:test";
import {isPaintFormatRequest,isPaintFormatPlan} from "../out/spreadsheet-paint-model.js";
const req={sourceRow:0,sourceColumn:0,range:{row:0,column:1,endRow:0,endColumn:2}};
const snapshot="a".repeat(64), layout={rowCount:1,columnCount:3,formats:[{},{}],rows:[{index:0,cells:[{column:0,format:1},{column:1,format:2}]}]};
const receipt=()=>({snapshot,outputSnapshot:"b".repeat(64),resultSnapshot:"c".repeat(64),changed:true,paths:[{}],sourceFormat:1,skippedCells:0,missingCells:1,unchangedCells:0,addedFormats:1,cells:[{row:0,column:1,beforeFormat:2,afterFormat:3}]});
test("format painter admits only an explicit bounded range",()=>{assert.ok(isPaintFormatRequest(req));assert.equal(isPaintFormatRequest({...req,unknown:true}),false);assert.equal(isPaintFormatRequest({...req,sourceRow:-1}),false);assert.equal(isPaintFormatRequest({...req,range:{...req.range,endRow:512}}),false);});
test("format painter reviews exact original format references and coherent counters",()=>{assert.ok(isPaintFormatPlan(receipt(),req,layout,snapshot));for(const mutate of [p=>p.sourceFormat=2,p=>p.cells[0].beforeFormat=1,p=>p.cells[0].afterFormat=9,p=>p.missingCells=0,p=>p.cells.push(p.cells[0]),p=>p.resultSnapshot=snapshot]){const p=receipt();mutate(p);assert.equal(isPaintFormatPlan(p,req,layout,snapshot),false);}});
