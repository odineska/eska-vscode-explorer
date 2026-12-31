import {isRecord} from "./protocol.js";
import type {Layout} from "./spreadsheet-layout-model.js";
import {comparisonCell} from "./spreadsheet-comparison-model.js";
import {rangeValid,contains,type ReplaceRange} from "./spreadsheet-replace-model.js";
export type PaintFormatRequest={sourceRow:number;sourceColumn:number;range:ReplaceRange};
export type PaintedCell={row:number;column:number;beforeFormat:number;afterFormat:number};
export type PaintFormatPlan={snapshot:string;outputSnapshot:string;resultSnapshot:string;changed:boolean;paths:unknown[];sourceFormat:number;skippedCells:number;missingCells:number;unchangedCells:number;addedFormats:number;cells:PaintedCell[]};
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const coord=(v:unknown,max:number):v is number=>count(v)&&v<max;
const id=(v:unknown):v is number=>count(v)&&v>0&&v<=50000;
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const area=(r:ReplaceRange)=>(r.endRow-r.row+1)*(r.endColumn-r.column+1);
export function isPaintFormatRequest(v:unknown):v is PaintFormatRequest {
  return isRecord(v)&&Object.keys(v).length===3&&coord(v.sourceRow,100000)&&coord(v.sourceColumn,4096)&&rangeValid(v.range)&&area(v.range)<=512;
}
/** Verify the backend's exact reviewed receipt against this displayed source. */
export function isPaintFormatPlan(v:unknown,request:PaintFormatRequest,layout:Layout,snapshot:string):v is PaintFormatPlan {
  if(!isRecord(v)||v.snapshot!==snapshot||!hash(v.outputSnapshot)||!hash(v.resultSnapshot)||typeof v.changed!=="boolean"||!Array.isArray(v.paths)||v.paths.length!==Number(v.changed)||v.changed!==(v.resultSnapshot!==snapshot)||!Array.isArray(v.cells)||v.cells.length>512||v.changed!==!!v.cells.length||!id(v.sourceFormat)||comparisonCell(layout,request.sourceRow,request.sourceColumn)?.format!==v.sourceFormat)return false;
  if(!count(v.skippedCells)||!count(v.missingCells)||!count(v.unchangedCells)||!count(v.addedFormats)||v.addedFormats>v.cells.length||v.cells.length+v.skippedCells+v.missingCells+v.unchangedCells!==area(request.range))return false;
  let previous=-1;
  for(const c of v.cells){
    if(!isRecord(c)||!coord(c.row,layout.rowCount)||!coord(c.column,layout.columnCount)||!contains(request.range,c.row,c.column)||!id(c.beforeFormat)||!id(c.afterFormat)||c.beforeFormat===c.afterFormat||c.afterFormat>layout.formats.length+v.addedFormats||comparisonCell(layout,c.row,c.column)?.format!==c.beforeFormat)return false;
    const key=c.row*4096+c.column;if(key<=previous)return false;previous=key;
  }
  return true;
}
