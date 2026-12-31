import { test } from "node:test";
import assert from "node:assert/strict";
import { SheetGeometry } from "../out/spreadsheet-layout-model.js";
import { canInsertAt,isNewCells,parseSpreadsheetTsv,pastedNewCells,styleRange } from "../out/spreadsheet-insert-model.js";
const id="0f728c31-e204-4a0d-847f-8a0e2ddef56b";
const cell=(column)=>({column,format:null,texts:{ru:"existing"},parameter:null,value:null,editableLanguages:["ru"]});
const fixture=()=>new SheetGeometry({rowCount:4,columnCount:4,documentHeight:4,virtualRows:4,defaultFormat:null,defaultLanguage:"ru",columnSets:[{id:null,size:4,defaultFormat:null,columns:[]},{id,size:2,defaultFormat:null,columns:[]}],formats:[],fonts:[],lines:[],rows:[{index:2,format:null,columnsId:id,cells:[]},{index:3,format:null,columnsId:null,cells:[cell(0)]}],merges:[{row:1,column:0,endRow:1,endColumn:1,columnsId:null}],areas:[],languages:["ru"],drawingCount:0,pictureCount:0},1);
test("clipboard TSV preserves quotes, line breaks and tabs inside fields",()=>{
  assert.deepEqual(parseSpreadsheetTsv('A\t"B\nC"\r\n"quote ""ok"""\t"tab\tinside"\r\n'),[["A","B\nC"],['quote "ok"',"tab\tinside"]]);
  assert.equal(parseSpreadsheetTsv('"unfinished'),undefined);
  assert.equal(parseSpreadsheetTsv('a\t'.repeat(5000)),undefined);
});
test("paste previews a bounded atomic range and refuses mixed column sets, existing cells or covered merges",()=>{
  const g=fixture();
  assert.deepEqual(pastedNewCells("A\tB",g,{row:0,column:1}),{cells:[{row:0,column:1,content:{kind:"text",text:"A"}},{row:0,column:2,content:{kind:"text",text:"B"}}]});
  assert.deepEqual(pastedNewCells("A\tB",g,{row:1,column:0}),{reason:"occupied"});
  assert.deepEqual(pastedNewCells("A\nB",g,{row:1,column:2}),{reason:"band"});
  assert.deepEqual(pastedNewCells("A",g,{row:3,column:0}),{reason:"occupied"});
  assert.equal(canInsertAt(g,2,2),false);assert.equal(canInsertAt(g,1,0),true);
  assert.equal(canInsertAt(g,1,1),false);assert.equal(canInsertAt(g,3,0),false);
});
test("typed cell batches reject duplicates and invalid style references or absent style",()=>{
  const cell={row:1,column:2,content:{kind:"styleOnly"},patch:{backColor:"#DCEBFA"}};
  assert.equal(isNewCells([cell]),true);
  assert.equal(isNewCells([cell,cell]),false);
  assert.equal(isNewCells([{...cell,formatIndex:1}]),false);
  assert.equal(isNewCells([{row:1,column:2,content:{kind:"styleOnly"}}]),false);
  assert.equal(isNewCells([{row:1,column:2,content:{kind:"parameter",name:"Товар",detailParameter:"Номенклатура"}}]),true);
});

test("style ranges accept disjoint compact addresses and reject overwrite, covered merge, wrong fill and oversize",()=>{
  const g=fixture();g.layout.formats.push({fillType:"Text"},{fillType:"Parameter"});
  assert.deepEqual(styleRange("R1C1:R1C3; R3C2; R1C2",g,1).map(c=>[c.row,c.column,c.formatIndex]),[[0,0,1],[0,1,1],[0,2,1],[2,1,1]]);
  for(const range of ["R2C1:R2C2","R4C1","R3C3","R1C1:R99999C2","R0C1","R1C3:R1C1"])assert.equal(styleRange(range,g,1),undefined);
  assert.equal(styleRange("R1C1",g,2),undefined);
  assert.equal(styleRange("R1C1",g,0)[0].formatIndex,0);
  assert.equal(isNewCells([{row:0,column:0,content:{kind:"text",text:"x"},formatIndex:0}]),false);
});
