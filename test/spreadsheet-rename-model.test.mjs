import assert from "node:assert/strict";
import test from "node:test";
import {isLayoutRenameRequest,isLayoutRenamePlan} from "../out/spreadsheet-rename-model.js";
const snapshot="a".repeat(64),req={kind:"parameter",from:"Имя",to:"Новое",acknowledgeCodeUnchanged:true};
const layout={rowCount:1,columnCount:2,formats:[{fillType:"Parameter"},{fillType:"Template"}],rows:[{index:0,cells:[{column:0,format:1,parameter:"Имя"},{column:1,format:2,texts:{ru:"[Имя] [иМя]"}}]}],areas:[{name:"Имя"}],drawings:[{id:12,parameter:"Имя"}]};
const receipt=()=>({snapshot,outputSnapshot:"b".repeat(64),resultSnapshot:"c".repeat(64),changed:true,paths:[{}],codeUnchanged:true,total:4,occurrences:[{kind:"cell",row:0,column:0,count:1},{kind:"template",row:0,column:1,language:"ru",count:2},{kind:"drawing",drawingId:12,count:1}]});
test("layout rename requires valid names and explicit BSL scope",()=>{assert.ok(isLayoutRenameRequest(req));assert.equal(isLayoutRenameRequest({...req,acknowledgeCodeUnchanged:false}),false);assert.equal(isLayoutRenameRequest({...req,to:"[]"}),false);assert.equal(isLayoutRenameRequest({...req,kind:"drawing"}),false);});
test("rename receipt requires real cell, template and drawing coordinates and exact counts",()=>{assert.ok(isLayoutRenamePlan(receipt(),req,layout,snapshot));for(const mutate of [p=>p.codeUnchanged=false,p=>p.occurrences[1].count=1,p=>p.occurrences[2].drawingId=5,p=>p.occurrences[0].column=1,p=>p.occurrences.push(p.occurrences[0])]){const p=receipt();mutate(p);assert.equal(isLayoutRenamePlan(p,req,layout,snapshot),false);}});
