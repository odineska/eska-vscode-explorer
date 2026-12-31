import { isRecord } from "./protocol.js";
import type { Layout } from "./spreadsheet-layout-model.js";
import { comparisonCell } from "./spreadsheet-comparison-model.js";

export type ReplaceRange={row:number;column:number;endRow:number;endColumn:number};
export type ReplaceTextRequest={query:string;replacement:string;language:string;caseSensitive:boolean;wholeCell?:boolean;range?:ReplaceRange};
export type ReplacedCell={row:number;column:number;before:string;after:string;occurrences:number};
export type ReplaceTextPlan={snapshot:string;outputSnapshot:string;resultSnapshot:string;changed:boolean;paths:unknown[];matchedCells:number;occurrences:number;skippedCells:number;skippedOccurrences:number;unchangedCells:number;unexaminedCells:number;cells:ReplacedCell[]};
const utf8=new TextEncoder(),bytes=(s:string)=>utf8.encode(s).length;
const count=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const index=(x:unknown,n:number):x is number=>count(x)&&x<n;
const hash=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export const rangeValid=(v:unknown):v is ReplaceRange=>isRecord(v)&&Object.keys(v).length===4&&index(v.row,100000)&&index(v.column,4096)&&index(v.endRow,100000)&&index(v.endColumn,4096)&&v.row<=v.endRow&&v.column<=v.endColumn;
export const contains=(range:ReplaceRange,row:number,column:number)=>row>=range.row&&row<=range.endRow&&column>=range.column&&column<=range.endColumn;
export function isReplaceTextRequest(value:unknown):value is ReplaceTextRequest{
  return isRecord(value)&&Object.keys(value).every(k=>["query","replacement","language","caseSensitive","wholeCell","range"].includes(k))&&typeof value.query==="string"&&value.query.length>0&&bytes(value.query)<=1024&&typeof value.replacement==="string"&&bytes(value.replacement)<=16384&&typeof value.language==="string"&&value.language.length<=32&&/^[A-Za-z]{2,3}([-_][A-Za-z0-9]{1,8})*$/.test(value.language)&&!["con","prn","aux","nul"].includes(value.language.toLowerCase())&&typeof value.caseSensitive==="boolean"&&(value.wholeCell===undefined||typeof value.wholeCell==="boolean")&&(value.range===undefined||rangeValid(value.range));
}
export function parseReplaceRange(text:string):ReplaceRange|undefined|null{
  const trimmed=text.trim();if(!trimmed)return undefined;
  const m=/^R([1-9][0-9]{0,5})C([1-9][0-9]{0,3})(?::R([1-9][0-9]{0,5})C([1-9][0-9]{0,3}))?$/i.exec(trimmed);
  if(!m)return null;
  const row=Number(m[1])-1,column=Number(m[2])-1,endRow=Number(m[3]??m[1])-1,endColumn=Number(m[4]??m[2])-1;
  const range={row:Math.min(row,endRow),column:Math.min(column,endColumn),endRow:Math.max(row,endRow),endColumn:Math.max(column,endColumn)};
  return rangeValid(range)?range:null;
}
/** Validate the exact reviewed receipt against the displayed revision. Do not infer writer permission in JS. */
export function isReplaceTextPlan(value:unknown,request:ReplaceTextRequest,layout:Layout,snapshot:string):value is ReplaceTextPlan {
  if(!isRecord(value)||value.snapshot!==snapshot||!hash(value.outputSnapshot)||!hash(value.resultSnapshot)||typeof value.changed!=="boolean"||!Array.isArray(value.paths)||value.paths.length!==Number(value.changed)||value.changed!==(value.resultSnapshot!==snapshot)||!Array.isArray(value.cells)||value.cells.length>512||value.changed!==!!value.cells.length)return false;
  const {matchedCells,occurrences,skippedCells,skippedOccurrences,unchangedCells,unexaminedCells}=value;
  if(!count(matchedCells)||!count(occurrences)||!count(skippedCells)||!count(skippedOccurrences)||!count(unchangedCells)||!count(unexaminedCells)||matchedCells!==skippedCells+unchangedCells+value.cells.length||skippedOccurrences<skippedCells)return false;
  let previous=-1,total=0,size=0;
  for(const cell of value.cells){
    if(!isRecord(cell)||!index(cell.row,layout.rowCount)||!index(cell.column,layout.columnCount)||typeof cell.before!=="string"||typeof cell.after!=="string"||cell.before===cell.after||!count(cell.occurrences)||cell.occurrences===0||comparisonCell(layout,cell.row,cell.column)?.texts[request.language]!==cell.before||request.range&&!contains(request.range,cell.row,cell.column))return false;
    const key=cell.row*4096+cell.column;if(key<=previous)return false;previous=key;
    const before=bytes(cell.before),after=bytes(cell.after);if(before>16384||after>16384)return false;
    size+=before+after;total+=cell.occurrences;if(!Number.isSafeInteger(total))return false;
  }
  return size<=256*1024&&total+skippedOccurrences+unchangedCells<=occurrences;
}
