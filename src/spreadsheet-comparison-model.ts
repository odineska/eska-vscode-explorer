import { isLayout, type Layout, type Cell } from "./spreadsheet-layout-model.js";
import { isRecord } from "./protocol.js";

export type ChangeKind="added"|"removed"|"changed";
export type CellChange={row:number;column:number;kind:ChangeKind;contentChanged:boolean;formatChanged:boolean};
export type RowChange={row:number;formatChanged:boolean;columnSetChanged:boolean};
export type ColumnSetChange={id:string|null;kind:ChangeKind;sizeChanged:boolean;defaultFormatChanged:boolean;columns:number[]};
export type SpreadsheetComparison={projectionOnly:true;uncompared:string[];sourceChanged:boolean;dimensionsChanged:boolean;documentSettingsChanged:boolean;defaultFormatChanged:boolean;areasChanged:boolean;mergesChanged:boolean;remappedColumnSets:number;cells:CellChange[];rows:RowChange[];columnSets:ColumnSetChange[]};
export type SpreadsheetComparisonView={before:Layout|null;after:Layout|null;comparison:SpreadsheetComparison};
const number=(v:unknown,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max;
const flags=(r:Record<string,unknown>,keys:string[])=>keys.every(key=>typeof r[key]==="boolean");
const kind=(v:unknown):v is ChangeKind=>v==="added"||v==="removed"||v==="changed";
const scope=(v:unknown):v is string|null=>v===null||typeof v==="string"&&/^[a-f0-9-]{36}$/.test(v);
export const comparisonCellKey=(row:number,column:number)=>row*4096+column;

/** Only a fully validated read-only capture may reach the webview. */
export function isSpreadsheetComparisonView(value:unknown):value is SpreadsheetComparisonView {
  if(!isRecord(value)||value.before===null&&value.after===null||!(value.before===null||isLayout(value.before))||!(value.after===null||isLayout(value.after))||!isRecord(value.comparison))return false;
  const c=value.comparison,rows=Math.max(value.before?.rowCount??0,value.after?.rowCount??0),cols=Math.max(value.before?.columnCount??0,value.after?.columnCount??0);
  if(c.projectionOnly!==true||!Array.isArray(c.uncompared)||c.uncompared.length!==4||!c.uncompared.every((v,i)=>v===["drawings","pictureResources","effectiveCellFormatting","unprojectedXml"][i])||!flags(c,["sourceChanged","dimensionsChanged","documentSettingsChanged","defaultFormatChanged","areasChanged","mergesChanged"])||!number(c.remappedColumnSets,4096)||!Array.isArray(c.cells)||c.cells.length>100_000||!Array.isArray(c.rows)||c.rows.length>100_000||!Array.isArray(c.columnSets)||c.columnSets.length>8192)return false;
  let previous=-1;
  for(const cell of c.cells){if(!isRecord(cell)||!number(cell.row,rows-1)||!number(cell.column,cols-1)||!kind(cell.kind)||!flags(cell,["contentChanged","formatChanged"]))return false;const key=comparisonCellKey(cell.row,cell.column);if(key<=previous)return false;previous=key;}
  previous=-1;
  for(const row of c.rows){if(!isRecord(row)||!number(row.row,rows-1)||row.row<=previous||!flags(row,["formatChanged","columnSetChanged"]))return false;previous=row.row;}
  const seen=new Set<string|null>();
  for(const set of c.columnSets){if(!isRecord(set)||!scope(set.id)||seen.has(set.id)||!kind(set.kind)||!flags(set,["sizeChanged","defaultFormatChanged"])||!Array.isArray(set.columns)||set.columns.length>4096)return false;seen.add(set.id);let p=-1;for(const col of set.columns){if(!number(col,cols-1)||col<=p)return false;p=col;}}
  return [value.before,value.after].every(layout=>!layout||layout.rows.every(row=>row.cells.every(cell=>!cell.editableLanguages.length&&cell.formatEditable!==true)));
}

/** Lookup in ordered sparse records without constructing a dense coordinate map. */
export function comparisonCell(layout:Layout|null|undefined,row:number,column:number):Cell|undefined {
 const rows=layout?.rows;if(!rows)return;let lo=0,hi=rows.length;
 while(lo<hi){const m=(lo+hi)>>>1;if(rows[m]!.index<row)lo=m+1;else hi=m;}
 const cells=rows[lo]?.index===row?rows[lo]!.cells:undefined;if(!cells)return;
 lo=0;hi=cells.length;while(lo<hi){const m=(lo+hi)>>>1;if(cells[m]!.column<column)lo=m+1;else hi=m;}
 return cells[lo]?.column===column?cells[lo]:undefined;
}

/** Retain BOM and line endings so comparison captures represent exact UTF-8 bytes. */
export function decodeComparisonXml(bytes:Uint8Array):string {
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(bytes);
}
