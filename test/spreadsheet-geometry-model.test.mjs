import {test} from "node:test";
import assert from "node:assert/strict";
import {axisRange,isGeometryRequest,geometryPreview} from "../out/spreadsheet-geometry-model.js";
test("row and column ranges are one-based, bounded, deduplicated and disjoint",()=>{
 assert.deepEqual(axisRange("R1:R4; R3 R9","R",10,512),[0,1,2,3,8]);
 assert.deepEqual(axisRange("C2:C3","C",8,4096),[1,2]);
 for(const val of ["R0","R1:R1000","R2:R1","C3","R1:x"])assert.equal(axisRange(val,"R",10,512),undefined);
});
test("geometry draft uses reviewed identities without mutating saved rows and formats",()=>{
 const cells=[{column:0,format:1,texts:{ru:"Text"}}];
 const layout={defaultFormat:1,rowCount:10,columnCount:8,columnSets:[{id:null,size:8,defaultFormat:null,columns:[]}],rows:[{index:2,columnsId:null,format:null,cells}]};
 const request={columnSets:[{target:{create:"narrow"},size:3,columns:[{index:0,formatIndex:2}]}],rows:[{row:2,scope:{key:"narrow"},formatIndex:3},{row:3,scope:{key:"narrow"}}]};
 assert.ok(isGeometryRequest(request));assert.equal(geometryPreview(layout,request,{}),undefined);
 const id="0f728c31-e204-4a0d-847f-8a0e2ddef56b",draft=geometryPreview(layout,request,{narrow:id});
 assert.equal(draft.rows[0].columnsId,id);assert.equal(draft.rows[0].format,3);assert.equal(draft.rows[0].cells,cells);assert.equal(layout.rows[0].columnsId,null);
 assert.deepEqual(draft.columnSets[1],{id,size:3,defaultFormat:null,columns:[[0,2]]});
 assert.equal(isGeometryRequest({...request,rows:[{row:2},{row:2}]}),false);
});
