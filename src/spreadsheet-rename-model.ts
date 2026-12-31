import {isRecord} from "./protocol.js";
import type {Layout} from "./spreadsheet-layout-model.js";
import {comparisonCell} from "./spreadsheet-comparison-model.js";
import {isReferenceQuery} from "./spreadsheet-reference-model.js";
export type RenameKind="area"|"parameter"|"detail";
export type LayoutRenameRequest={kind:RenameKind;from:string;to:string;acknowledgeCodeUnchanged:true};
export type RenamedOccurrence=({kind:"area"}|{kind:"cell";row:number;column:number}|{kind:"template";row:number;column:number;language:string}|{kind:"drawing";drawingId:number})&{count:number};
export type LayoutRenamePlan={snapshot:string;outputSnapshot:string;resultSnapshot:string;changed:true;paths:unknown[];occurrences:RenamedOccurrence[];total:number;codeUnchanged:true};
const int=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const hash=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
const same=(a:string|null|undefined,b:string)=>{if(a===null||a===undefined)return false;const left=Array.from(a),right=Array.from(b);return left.length===right.length&&left.every((c,i)=>{const d=right[i]!;return c===d||c.toLowerCase()===d.toLowerCase()||c.toUpperCase()===d.toUpperCase();});};
export function isLayoutRenameRequest(v:unknown):v is LayoutRenameRequest {
  return isRecord(v)&&Object.keys(v).length===4&&(v.kind==="area"||v.kind==="parameter"||v.kind==="detail")&&isReferenceQuery({kind:v.kind,name:v.from})&&isReferenceQuery({kind:v.kind,name:v.to})&&v.from!==v.to&&typeof v.from==="string"&&typeof v.to==="string"&&new TextEncoder().encode(v.from).length<=256&&new TextEncoder().encode(v.to).length<=256&&v.acknowledgeCodeUnchanged===true;
}
export function isLayoutRenamePlan(v:unknown,request:LayoutRenameRequest,layout:Layout,snapshot:string):v is LayoutRenamePlan {
  if(!isRecord(v)||v.snapshot!==snapshot||!hash(v.outputSnapshot)||!hash(v.resultSnapshot)||v.resultSnapshot===snapshot||v.changed!==true||v.codeUnchanged!==true||!Array.isArray(v.paths)||v.paths.length!==1||!Array.isArray(v.occurrences)||!v.occurrences.length||v.occurrences.length>512||!int(v.total,1,512))return false;
  let count=0;const seen=new Set<string>();
  for(const item of v.occurrences){
    if(!isRecord(item)||!int(item.count,1,512))return false;let key:string;
    if(item.kind==="area"){if(request.kind!=="area"||item.count!==1||layout.areas.filter(a=>same(a.name,request.from)).length!==1)return false;key="area";}
    else if(item.kind==="drawing"){if(request.kind!=="parameter"||item.count!==1||!int(item.drawingId,0,4294967295)||!layout.drawings?.some(d=>d.id===item.drawingId&&same(d.parameter,request.from)))return false;key=`drawing:${item.drawingId}`;}
    else if(item.kind==="cell"||item.kind==="template"){
      if(!int(item.row,0,layout.rowCount-1)||!int(item.column,0,layout.columnCount-1)||request.kind==="area")return false;
      const cell=comparisonCell(layout,item.row,item.column);if(!cell)return false;
      if(item.kind==="cell"){if(item.count!==1||!same(request.kind==="detail"?cell.detailParameter:cell.parameter,request.from))return false;key=`cell:${item.row}:${item.column}`;}
      else{if(request.kind!=="parameter"||typeof item.language!=="string"||typeof cell.texts[item.language]!=="string"||typeof cell.format!=="number"||layout.formats[cell.format-1]?.fillType!=="Template")return false;let matches=0;for(const hit of cell.texts[item.language]!.matchAll(/\[([^\[\]]+)\]/gu))if(same(hit[1],request.from)&&hit[1]!==request.to)matches++;if(matches!==item.count)return false;key=`template:${item.row}:${item.column}:${item.language}`;}
    }else return false;
    if(seen.has(key))return false;seen.add(key);count+=item.count;
  }
  return count===v.total;
}
