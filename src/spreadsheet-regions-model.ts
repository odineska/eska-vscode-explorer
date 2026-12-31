import type {Area,Layout,Merge} from "./spreadsheet-layout-model.js";
export type Rect={row:number;column:number;endRow:number;endColumn:number};
export type RegionArea={name:string;kind:"Rows"|"Columns"|"Rectangle";beginRow:number;endRow:number;beginColumn:number;endColumn:number;columnsId?:string};
export type RegionsRequest={areas:RegionArea[];merges:Rect[];removeAreas:string[];unmerge:Rect[]};
export type RegionsPlan={addedAreas:number;removedAreas:number;merged:number;unmerged:number;changed:boolean;outputSnapshot:string;resultSnapshot:string};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const int=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
const name=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128&&/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v);
function rect(v:unknown):v is Rect{return obj(v)&&Object.keys(v).length===4&&int(v.row,0,99999)&&int(v.column,0,4095)&&int(v.endRow,v.row,99999)&&int(v.endColumn,v.column,4095)&&(v.row!==v.endRow||v.column!==v.endColumn);}
export function isRegionsRequest(v:unknown):v is RegionsRequest {
  if(!obj(v)||Object.keys(v).length!==4||!Array.isArray(v.areas)||!Array.isArray(v.merges)||!Array.isArray(v.removeAreas)||!Array.isArray(v.unmerge))return false;
  const n=v.areas.length+v.merges.length+v.removeAreas.length+v.unmerge.length;if(n<1||n>512)return false;
  return v.merges.every(rect)&&v.unmerge.every(rect)&&v.removeAreas.every(name)&&v.areas.every(a=>{
    if(!obj(a)||Object.keys(a).some(k=>!["name","kind","beginRow","endRow","beginColumn","endColumn","columnsId"].includes(k))||!name(a.name)||!["Rows","Columns","Rectangle"].includes(String(a.kind))||
      a.columnsId!==undefined&&(typeof a.columnsId!=="string"||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a.columnsId)))return false;
    return (a.kind==="Columns"?a.beginRow===-1&&a.endRow===-1:int(a.beginRow,0,99999)&&int(a.endRow,a.beginRow,99999))&&
      (a.kind==="Rows"?a.beginColumn===-1&&a.endColumn===-1:int(a.beginColumn,0,4095)&&int(a.endColumn,a.beginColumn,4095));
  });
}
export function rectangleAddress(value:string,allowSingle=false):Rect|undefined{
  const m=/^R(\d+)C(\d+):R(\d+)C(\d+)$/i.exec(value.trim());if(!m)return undefined;
  const r={row:Number(m[1])-1,column:Number(m[2])-1,endRow:Number(m[3])-1,endColumn:Number(m[4])-1};
  if(allowSingle&&int(r.row,0,99999)&&int(r.column,0,4095)&&r.endRow===r.row&&r.endColumn===r.column)return r;
  return rect(r)?r:undefined;
}
const key=(m:Rect)=>[m.row,m.column,m.endRow,m.endColumn].join(":");
export function regionsPreview(layout:Layout,req:RegionsRequest):Layout{
  const removed=new Set(req.removeAreas),unmerged=new Set(req.unmerge.map(key));
  const areas:Area[]=[...layout.areas.filter(a=>!removed.has(a.name)),...req.areas.map(a=>({...a,columnsId:a.columnsId??null}))];
  const merges:Merge[]=[...layout.merges.filter(m=>m.columnsId!=null||!unmerged.has(key(m))),...req.merges.map(m=>({...m,columnsId:null}))];
  return {...layout,areas,merges};
}
