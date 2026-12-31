import {test} from "node:test";
import assert from "node:assert/strict";
import {rectangleAddress,isRegionsRequest,regionsPreview} from "../out/spreadsheet-regions-model.js";
test("merge addresses are bounded and reject degenerate extents; rectangular area may be one cell",()=>{
 assert.deepEqual(rectangleAddress("R2C3:R5C7"),{row:1,column:2,endRow:4,endColumn:6});
 for(const x of ["R0C1:R2C2","R1C1:R1C1","R2C1:R1C1","R1C4097:R1C4098"])assert.equal(rectangleAddress(x),undefined);
 assert.deepEqual(rectangleAddress("R1C1:R1C1",true),{row:0,column:0,endRow:0,endColumn:0});
});
test("region preview creates and removes visual areas and merge records without changing cells",()=>{
 const rows=[{index:0,cells:[{column:0,texts:{ru:"Data"}},{column:1,texts:{}}]}],old={row:2,column:0,endRow:2,endColumn:1,columnsId:null};
 const layout={rows,areas:[{name:"Old"}],merges:[old]};
 const req={areas:[{name:"Шапка",kind:"Rows",beginRow:0,endRow:1,beginColumn:-1,endColumn:-1}],merges:[rectangleAddress("R1C1:R1C2")],removeAreas:["Old"],unmerge:[{row:2,column:0,endRow:2,endColumn:1}]};
 assert.ok(isRegionsRequest(req));
 const draft=regionsPreview(layout,req);assert.equal(draft.rows,rows);assert.equal(draft.areas[0].name,"Шапка");assert.equal(draft.merges[0].row,0);assert.equal(layout.merges[0],old);
});
