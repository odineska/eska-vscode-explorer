import { isLayout, type Layout, type Cell } from "./spreadsheet-layout-model.js";
import { isRecord } from "./protocol.js";

export type ChangeKind="added"|"removed"|"changed";
export type CellChange={row:number;column:number;kind:ChangeKind;contentChanged:boolean;formatChanged:boolean};
export type RowChange={row:number;formatChanged:boolean;columnSetChanged:boolean};
export type ColumnSetChange={id:string|null;kind:ChangeKind;sizeChanged:boolean;defaultFormatChanged:boolean;columns:number[]};
export type DrawingChange={beforeId:number|null;afterId:number|null;kind:ChangeKind;contentChanged:boolean;geometryChanged:boolean;formatChanged:boolean;orderChanged:boolean;resourceChanged:boolean};
export type SpreadsheetComparison={projectionOnly:true;uncompared:string[];sourceChanged:boolean;dimensionsChanged:boolean;documentSettingsChanged:boolean;defaultFormatChanged:boolean;areasChanged:boolean;mergesChanged:boolean;remappedColumnSets:number;cells:CellChange[];rows:RowChange[];columnSets:ColumnSetChange[];drawings:DrawingChange[];remappedDrawings:number;pictureResourcesChanged:boolean};
export type SpreadsheetComparisonView={before:Layout|null;after:Layout|null;comparison:SpreadsheetComparison};
const number=(v:unknown,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max;
const flags=(r:Record<string,unknown>,keys:string[])=>keys.every(key=>typeof r[key]==="boolean");
const kind=(v:unknown):v is ChangeKind=>v==="added"||v==="removed"||v==="changed";
const scope=(v:unknown):v is string|null=>v===null||typeof v==="string"&&/^[a-f0-9-]{36}$/.test(v);
const validUncompared=(v:unknown):v is string[]=>{if(!Array.isArray(v))return false;let i=0;if(v[i]==="drawings")i++;if(v[i]==="pictureResources")i++;return v.length===i+2&&v[i]==="effectiveCellFormatting"&&v[i+1]==="unprojectedXml";};
export const comparisonCellKey=(row:number,column:number)=>row*4096+column;

/** Only a fully validated read-only capture may reach the webview. */
export function isSpreadsheetComparisonView(value:unknown):value is SpreadsheetComparisonView {
  if(!isRecord(value)||value.before===null&&value.after===null||!(value.before===null||isLayout(value.before))||!(value.after===null||isLayout(value.after))||!isRecord(value.comparison))return false;
  const c=value.comparison,rows=Math.max(value.before?.rowCount??0,value.after?.rowCount??0),cols=Math.max(value.before?.columnCount??0,value.after?.columnCount??0);
  if(c.projectionOnly!==true||!validUncompared(c.uncompared)||!flags(c,["sourceChanged","dimensionsChanged","documentSettingsChanged","defaultFormatChanged","areasChanged","mergesChanged","pictureResourcesChanged"])||!number(c.remappedColumnSets,4096)||!Array.isArray(c.cells)||c.cells.length>100_000||!Array.isArray(c.rows)||c.rows.length>100_000||!Array.isArray(c.columnSets)||c.columnSets.length>8192||!number(c.remappedDrawings,50000)||!Array.isArray(c.drawings)||c.drawings.length>100000)return false;
  let previous=-1;
  for(const cell of c.cells){if(!isRecord(cell)||!number(cell.row,rows-1)||!number(cell.column,cols-1)||!kind(cell.kind)||!flags(cell,["contentChanged","formatChanged"]))return false;const key=comparisonCellKey(cell.row,cell.column);if(key<=previous)return false;previous=key;}
  previous=-1;
  for(const row of c.rows){if(!isRecord(row)||!number(row.row,rows-1)||row.row<=previous||!flags(row,["formatChanged","columnSetChanged"]))return false;previous=row.row;}
  const seen=new Set<string|null>();
  for(const set of c.columnSets){if(!isRecord(set)||!scope(set.id)||seen.has(set.id)||!kind(set.kind)||!flags(set,["sizeChanged","defaultFormatChanged"])||!Array.isArray(set.columns)||set.columns.length>4096)return false;seen.add(set.id);let p=-1;for(const col of set.columns){if(!number(col,cols-1)||col<=p)return false;p=col;}}
  const before=new Set((value.before?.drawings??[]).map(d=>d.id)),after=new Set((value.after?.drawings??[]).map(d=>d.id));
  if(before.size!==(value.before?.drawings?.length??0)||after.size!==(value.after?.drawings?.length??0)||c.remappedDrawings>Math.min(before.size,after.size))return false;
  for(const layout of [value.before,value.after])if(layout&&((layout.drawingCount!==(layout.drawings?.length??0)&&!c.uncompared.includes("drawings"))||(layout.pictureCount!==(layout.pictures?.length??0)&&!c.uncompared.includes("pictureResources"))))return false;
  if(c.sourceChanged===false&&(c.cells.length||c.rows.length||c.columnSets.length||c.drawings.length||c.remappedColumnSets||c.remappedDrawings||c.pictureResourcesChanged||c.dimensionsChanged||c.documentSettingsChanged||c.defaultFormatChanged||c.areasChanged||c.mergesChanged))return false;
  for(const drawing of c.drawings){
    if(!isRecord(drawing)||!kind(drawing.kind)||!flags(drawing,["contentChanged","geometryChanged","formatChanged","orderChanged","resourceChanged"]))return false;
    const a=drawing.beforeId,b=drawing.afterId;
    if((a!==null&&(!number(a,0xffffffff)||!before.delete(a)))||(b!==null&&(!number(b,0xffffffff)||!after.delete(b)))||
      (drawing.kind==="added"?(a!==null||b===null):drawing.kind==="removed"?(a===null||b!==null):(a===null||b===null))||
      !["contentChanged","geometryChanged","formatChanged","orderChanged","resourceChanged"].some(key=>drawing[key]===true))return false;
  }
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
