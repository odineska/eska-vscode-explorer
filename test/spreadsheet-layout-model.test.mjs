import test from "node:test";
import assert from "node:assert/strict";
import { isLayout, SheetGeometry, cellText, offsetIndex } from "../out/spreadsheet-layout-model.js";
const id="0f728c31-e204-4a0d-847f-8a0e2ddef56b";
const format=(width,height=null)=>({width,height,font:null,backColor:null,textColor:null,borderColor:null,horizontalAlignment:null,verticalAlignment:null,textPlacement:null,fillType:null,border:null,leftBorder:null,rightBorder:null,topBorder:null,bottomBorder:null,hidden:null,indent:null});
const cell=(column,text,parameter=null)=>({column,format:null,texts:{ru:text},parameter,value:null,editableLanguages:parameter?[]:["ru"]});
const fixture=()=>({rowCount:8,columnCount:4,defaultFormat:null,defaultLanguage:"ru",columnSets:[{id:null,size:4,defaultFormat:null,columns:[[0,1]]},{id,size:4,defaultFormat:null,columns:[[0,2]]}],
  formats:[format(32),format(64)],fonts:[],lines:[],rows:[{index:0,format:null,columnsId:null,cells:[cell(0,"Шапка"),cell(3,"","Сумма")]},{index:5,format:null,columnsId:id,cells:[cell(1,"Строка")]}],
  merges:[{row:0,column:0,endRow:0,endColumn:1,columnsId:null},{row:5,column:0,endRow:5,endColumn:1,columnsId:id}],areas:[{name:"Шапка",kind:"Rows",columnsId:null,beginRow:0,endRow:0,beginColumn:-1,endColumn:-1}],languages:["ru"],drawingCount:0,pictureCount:0});
test("layout projection validates exact sparse coordinates and independent column sets",()=>{
  const l=fixture();assert.ok(isLayout(l));const g=new SheetGeometry(l,1);
  assert.equal(g.forRow(0)[1],32);assert.equal(g.forRow(5)[1],64);
  assert.equal(offsetIndex(g.forRow(0),48),1);assert.equal(offsetIndex(g.forRow(5),48),0);
  assert.deepEqual(g.anchor(0,1),{row:0,column:0});assert.deepEqual(g.anchor(5,1),{row:5,column:0});
  assert.deepEqual(g.anchor(4,1),{row:4,column:1});
  assert.equal(g.maxWidth,256);
  const named={name:"Данные",kind:"Columns",columnsId:id,beginRow:-1,endRow:-1,beginColumn:2,endColumn:3};assert.deepEqual(g.areaStart(named,0),{row:5,column:2});assert.equal(g.rowOffsets[8],192);
  const zoomed=new SheetGeometry(l,2);assert.equal(zoomed.forRow(5)[1],128);assert.equal(zoomed.rowOffsets[8],384);
  assert.equal(cellText(g.cell(0,3),"ru"),"<Сумма>");
  assert.equal(cellText(g.cell(0,0),"ru"),"Шапка");
});
test("malformed wire data cannot allocate a sheet or invent write eligibility",()=>{
  const l=fixture();l.rowCount=100_001;assert.equal(isLayout(l),false);
  const shorter=fixture();shorter.columnSets[1].size=2;const sg=new SheetGeometry(shorter,1);assert.equal(sg.rowLimit(5),2);
  const m=fixture();m.rows[1].columnsId="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";assert.equal(isLayout(m),false);
  const d=fixture();d.rows[0].cells.push(cell(1,"out of order"));assert.equal(isLayout(d),false);
  const e=fixture();e.rows[0].cells[0].editableLanguages.push("en");assert.equal(isLayout(e),false);
});
