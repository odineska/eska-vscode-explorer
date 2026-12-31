import {isRecord} from "./protocol.js";
import type {Layout} from "./spreadsheet-layout-model.js";

export type ReferenceKind="area"|"parameter"|"detail"|"drawing";
export type ReferenceQuery={kind:ReferenceKind;name:string};
export type ReferenceHit={relativePath:string;sourceSnapshot:string;line:number;column:number;endColumn:number;confidence:"explicitTemplate"|"candidate";syntax:string};
export type ReferenceResult={snapshot:string;kind:ReferenceKind;name:string;offset:number;nextOffset:number|null;total:number;items:ReferenceHit[];scanComplete:boolean;dynamicReferencesUnknown:true;scanScope:"modulesMentioningTemplate";scannedModules:number;skippedModules:number;scanBounded:boolean};
const kinds=["area","parameter","detail","drawing"] as const;
const int=(v:unknown,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=0&&v<=max;
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{64}$/.test(v);
const identifier=(v:unknown):v is string=>typeof v==="string"&&v.length<=128&&/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v);
export function isReferenceQuery(v:unknown):v is ReferenceQuery{
  return isRecord(v)&&kinds.includes(v.kind as ReferenceKind)&&identifier(v.name);
}
export const referenceKey=(q:ReferenceQuery)=>q.kind+":"+q.name;
export function referenceChoices(layout:Layout):ReferenceQuery[]{
  const values=new Map<string,ReferenceQuery>();
  const add=(kind:ReferenceKind,name:unknown)=>{if(!identifier(name))return;const q={kind,name};values.set(referenceKey(q),q);};
  for(const a of layout.areas)add("area",a.name);
  for(const row of layout.rows)for(const c of row.cells){
    add("parameter",c.parameter);add("detail",c.detailParameter);
    if(typeof c.format==="number"&&c.format>0&&layout.formats[c.format-1]?.fillType==="Template")for(const text of Object.values(c.texts))for(const hit of text.matchAll(/\[([\p{L}_][\p{L}\p{N}_]*)\]/gu))add("parameter",hit[1]);
  }
  for(const d of layout.drawings??[]){add("parameter",d.parameter);add("detail",d.detailParameter);for(const n of d.names??[])add("drawing",n);}
  return [...values.values()].sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)||a.name.localeCompare(b.name));
}
export function isReferenceResult(v:unknown,query:ReferenceQuery,snapshot:string,offset:number):v is ReferenceResult{
  if(!isRecord(v)||v.snapshot!==snapshot||v.kind!==query.kind||v.name!==query.name||v.offset!==offset||!int(v.total,10000)||!Array.isArray(v.items)||v.items.length>64||
    v.nextOffset!==null&&(!int(v.nextOffset,10000)||v.nextOffset!==offset+v.items.length||v.nextOffset>=v.total)||typeof v.scanComplete!=="boolean"||v.dynamicReferencesUnknown!==true||v.scanScope!=="modulesMentioningTemplate"||
    !int(v.scannedModules,25000)||!int(v.skippedModules)||typeof v.scanBounded!=="boolean"||offset+v.items.length>v.total&&v.items.length>0)return false;
  return v.items.every(hit=>isRecord(hit)&&typeof hit.relativePath==="string"&&hit.relativePath.length<=4096&&/\.bsl$/i.test(hit.relativePath)&&
    !hit.relativePath.includes("\0")&&!hit.relativePath.split(/[\\/]/).some(p=>!p||p==="."||p==="..")&&!/^[A-Za-z]:/.test(hit.relativePath)&&
    hash(hit.sourceSnapshot)&&int(hit.line,4000000)&&int(hit.column,4000000)&&int(hit.endColumn,4000000)&&hit.endColumn>hit.column&&
    (hit.confidence==="explicitTemplate"||hit.confidence==="candidate")&&typeof hit.syntax==="string");
}
