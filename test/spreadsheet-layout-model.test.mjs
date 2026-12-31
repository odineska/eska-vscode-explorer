import test from "node:test";
import assert from "node:assert/strict";
import { isLayout, SheetGeometry, cellText, offsetIndex, nextMatchIndex } from "../out/spreadsheet-layout-model.js";
const id="0f728c31-e204-4a0d-847f-8a0e2ddef56b";
const format=(width,height=null)=>({width,height,font:null,backColor:null,textColor:null,borderColor:null,horizontalAlignment:null,verticalAlignment:null,textPlacement:null,fillType:null,border:null,leftBorder:null,rightBorder:null,topBorder:null,bottomBorder:null,hidden:null,indent:null});
const cell=(column,text,parameter=null)=>({column,format:null,texts:{ru:text},parameter,value:null,editableLanguages:parameter?[]:["ru"]});
const fixture=()=>({rowCount:8,columnCount:4,defaultFormat:null,defaultLanguage:"ru",columnSets:[{id:null,size:4,defaultFormat:null,columns:[[0,1]]},{id,size:4,defaultFormat:null,columns:[[0,2]]}],
  formats:[format(32),format(64)],fonts:[],lines:[],rows:[{index:0,format:null,columnsId:null,cells:[cell(0,"Шапка"),cell(3,"","Сумма")]},{index:5,format:null,columnsId:id,cells:[cell(1,"Строка")]}],
  merges:[{row:0,column:0,endRow:0,endColumn:1,columnsId:null},{row:5,column:0,endRow:5,endColumn:1,columnsId:id}],areas:[{name:"Шапка",kind:"Rows",columnsId:null,beginRow:0,endRow:0,beginColumn:-1,endColumn:-1}],languages:["ru"],drawingCount:0,pictureCount:0});
test("layout projection validates exact sparse coordinates and independent column sets",()=>{
  const l=fixture();assert.ok(isLayout(l));const g=new SheetGeometry(l,1);
  assert.equal(g.forRow(0)[1],28);assert.equal(g.forRow(5)[1],56);
  assert.equal(offsetIndex(g.forRow(0),42),1);assert.equal(offsetIndex(g.forRow(5),42),0);
  assert.deepEqual(g.anchor(0,1),{row:0,column:0});assert.deepEqual(g.anchor(5,1),{row:5,column:0});
  assert.deepEqual(g.anchor(4,1),{row:4,column:1});
  assert.equal(g.maxWidth,224);
  const named={name:"Данные",kind:"Columns",columnsId:id,beginRow:-1,endRow:-1,beginColumn:2,endColumn:3};assert.deepEqual(g.areaStart(named,0),{row:5,column:2});assert.equal(g.rowOffsets[8],120);
  const zoomed=new SheetGeometry(l,2);assert.equal(zoomed.forRow(5)[1],112);assert.equal(zoomed.rowOffsets[8],240);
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

test("native invoice horizontal coordinates agree with 1C drawing calibration",()=>{
  const l=fixture();l.rowCount=75;l.columnCount=33;l.rows=[];l.merges=[];l.areas=[];
  l.formats=[format(8),format(24),format(null,45)];
  l.defaultFormat=3;l.columnSets=[{id:null,size:33,defaultFormat:null,columns:Array.from({length:33},(_,i)=>[i,i===0?1:2])}];
  const drawing={id:1,kind:"Picture",format:null,beginRow:32,beginRowOffset:4,endRow:41,endRowOffset:40,beginColumn:15,beginColumnOffset:48,endColumn:22,endColumnOffset:60,columnsId:null,zOrder:1,pictureIndex:1,pictureSize:"Proportionally",detailParameter:"Печать",texts:{}};
  l.drawings=[drawing];l.pictures=[{index:1,available:true,reference:false}];assert.ok(isLayout(l));
  const g=new SheetGeometry(l,1),rect=g.drawingRect(drawing);
  // Native invoice seal 83.8729166667mm wide position, 39.9520833333mm width at 96dpi.
  assert.ok(Math.abs(rect.x-317)<0.001);assert.ok(Math.abs(rect.width-151)<0.001);
  assert.equal(g.rowOffsets[1],15);assert.ok(Math.abs(rect.y-(32*15+4/3))<0.001);
});

test("diagnostic projection admits only semantic column scope errors",()=>{
  const unknown=fixture();unknown.rows[1].columnsId="aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  assert.equal(isLayout(unknown),false);assert.equal(isLayout(unknown,true),true);
  const g=new SheetGeometry(unknown,1);assert.ok(Number.isFinite(g.forRow(5)[1]));
  const duplicate=fixture();duplicate.columnSets.push(duplicate.columnSets[0]);
  assert.equal(isLayout(duplicate),false);assert.equal(isLayout(duplicate,true),true);
  duplicate.rows[0].cells.push(cell(1,"out of order"));assert.equal(isLayout(duplicate,true),false);
});

test("search starts at either end and wraps without skipping a match",()=>{
  assert.equal(nextMatchIndex(-1,4,1),0);assert.equal(nextMatchIndex(-1,4,-1),3);
  assert.equal(nextMatchIndex(3,4,1),0);assert.equal(nextMatchIndex(0,4,-1),3);
  assert.equal(nextMatchIndex(8,4,-1),3);assert.equal(nextMatchIndex(0,0,1),-1);
});
