import {isRecord} from "./protocol.js";
import type {Layout,Row,Cell,Merge} from "./spreadsheet-layout-model.js";
import {comparisonCell} from "./spreadsheet-comparison-model.js";
import {contains,rangeValid,type ReplaceRange} from "./spreadsheet-replace-model.js";
export type Point={row:number;column:number};
export type CopyRangeRequest={source:ReplaceRange;destination:Point};
export type CopiedCell={sourceRow:number;sourceColumn:number;row:number;column:number};
export type CopyRangePlan={snapshot:string;outputSnapshot:string;resultSnapshot:string;changed:true;paths:unknown[];cells:CopiedCell[];merges:ReplaceRange[]};
const count=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0;
const point=(v:unknown):v is Point=>isRecord(v)&&Object.keys(v).length===2&&count(v.row)&&v.row<100000&&count(v.column)&&v.column<4096;
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const area=(r:ReplaceRange)=>(r.endRow-r.row+1)*(r.endColumn-r.column+1);
export const intersects=(a:ReplaceRange,b:ReplaceRange)=>a.row<=b.endRow&&b.row<=a.endRow&&a.column<=b.endColumn&&b.column<=a.endColumn;
const inside=(a:ReplaceRange,b:ReplaceRange)=>contains(a,b.row,b.column)&&contains(a,b.endRow,b.endColumn);
export function targetRange(r:CopyRangeRequest):ReplaceRange{return {...r.destination,endRow:r.destination.row+r.source.endRow-r.source.row,endColumn:r.destination.column+r.source.endColumn-r.source.column};}
export function isCopyRangeRequest(v:unknown):v is CopyRangeRequest{
  if(!isRecord(v)||Object.keys(v).length!==2||!rangeValid(v.source)||!point(v.destination)||area(v.source)>512)return false;
  const r={source:v.source,destination:v.destination};const target=targetRange(r);return rangeValid(target)&&!intersects(r.source,target);
}
const rectKey=(r:ReplaceRange)=>`${r.row}:${r.column}:${r.endRow}:${r.endColumn}`;
/** Verify every explicit source record and enclosing merge, not just returned counts. */
export function isCopyRangePlan(v:unknown,r:CopyRangeRequest,layout:Layout,snapshot:string):v is CopyRangePlan{
  if(!isCopyRangeRequest(r)||!isRecord(v)||v.snapshot!==snapshot||!hash(v.outputSnapshot)||!hash(v.resultSnapshot)||v.resultSnapshot===snapshot||v.changed!==true||!Array.isArray(v.paths)||v.paths.length!==1||!Array.isArray(v.cells)||v.cells.length===0||v.cells.length>512||!Array.isArray(v.merges)||v.merges.length>256)return false;
  const s=r.source,t=targetRange(r);if(s.endRow>=layout.rowCount||t.endRow>=layout.rowCount||s.endColumn>=layout.columnCount||t.endColumn>=layout.columnCount)return false;
  const expected=new Set<number>();for(let y=s.row;y<=s.endRow;y++)for(let x=s.column;x<=s.endColumn;x++)if(comparisonCell(layout,y,x))expected.add(y*4096+x);
  for(let y=t.row;y<=t.endRow;y++)for(let x=t.column;x<=t.endColumn;x++)if(comparisonCell(layout,y,x))return false;
  if(expected.size!==v.cells.length)return false;
  for(const c of v.cells){if(!isRecord(c)||Object.keys(c).length!==4||!count(c.sourceRow)||!count(c.sourceColumn)||!contains(s,c.sourceRow,c.sourceColumn)||c.row!==t.row+c.sourceRow-s.row||c.column!==t.column+c.sourceColumn-s.column||!expected.delete(c.sourceRow*4096+c.sourceColumn))return false;}
  const merges=new Set<string>();for(const m of layout.merges){if(intersects(m,t))return false;if(intersects(m,s)){if(m.columnsId!==null||!inside(s,m))return false;merges.add(rectKey({row:t.row+m.row-s.row,column:t.column+m.column-s.column,endRow:t.row+m.endRow-s.row,endColumn:t.column+m.endColumn-s.column}));}}
  return merges.size===v.merges.length&&v.merges.every(m=>rangeValid(m)&&merges.delete(rectKey(m)));
}
/** Copy only affected row objects and source cell records; do not touch the style catalogue. */
export function copyRangePreview(layout:Layout,plan:CopyRangePlan):Layout{
  const changed=new Map<number,Cell[]>();for(const c of plan.cells){const source=comparisonCell(layout,c.sourceRow,c.sourceColumn);if(!source)continue;let cells=changed.get(c.row);if(!cells){cells=[];changed.set(c.row,cells);}cells.push({...source,column:c.column});}
  const rows:Row[]=layout.rows.map(row=>{const cells=changed.get(row.index);if(!cells)return row;changed.delete(row.index);return {...row,cells:[...row.cells,...cells].sort((a,b)=>a.column-b.column)};});
  for(const [index,cells] of changed)rows.push({index,format:null,columnsId:null,cells:cells.sort((a,b)=>a.column-b.column)});rows.sort((a,b)=>a.index-b.index);
  const merges:Merge[]=[...layout.merges,...plan.merges.map(m=>({...m,columnsId:null}))];return {...layout,rows,merges};
}
