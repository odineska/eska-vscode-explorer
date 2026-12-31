import test from "node:test";import assert from "node:assert/strict";
import {isDiagnosticPage} from "../out/spreadsheet-diagnostics-model.js";
const snapshot="a".repeat(64),item={code:"missingFormat",severity:"error",location:{row:14,column:1,columnsId:null},subject:{format:999}};
const result={snapshot,view:"diagnostics",offset:0,nextOffset:null,total:1,items:[item],errors:1,warnings:0,complete:true,projectionOnly:true};
test("diagnostics require consistent totals, exact snapshot and valid sparse coordinates",()=>{
 assert.ok(isDiagnosticPage(result,snapshot,0));
 assert.equal(isDiagnosticPage(result,"b".repeat(64),0),false);
 assert.equal(isDiagnosticPage({...result,total:2},snapshot,0),false);
 assert.equal(isDiagnosticPage({...result,items:[{...item,location:{row:100000,column:1,columnsId:null}}]},snapshot,0),false);
 assert.equal(isDiagnosticPage({...result,items:[{...item,code:"anything"}]},snapshot,0),false);
 assert.ok(isDiagnosticPage({...result,items:[{...item,location:null}]},snapshot,0));
});
