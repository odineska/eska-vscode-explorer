import type { Layout, Row, ColumnSet } from "./spreadsheet-layout-model.js";
export type ColumnTarget="main"|{existing:string}|{create:string};
export type RowScope="main"|{existing:string}|{key:string};
export type GeometryRequest={defaultFormat?:number;columnSets:{target:ColumnTarget;size?:number;columns:{index:number;formatIndex:number}[]}[];rows:{row:number;formatIndex?:number;scope?:RowScope}[]};
export type GeometryPlan={columnSetIds:Record<string,string>;changedColumnRecords:number;changedRows:number;defaultChanged:boolean;changed:boolean;outputSnapshot:string;resultSnapshot:string};
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const int=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const key=(v:unknown):v is string=>typeof v==="string"&&/^[a-z0-9_-]{1,64}$/i.test(v);
function scope(v:unknown,kind:"create"|"key"){return v==="main"||obj(v)&&Object.keys(v).length===1&&(uuid(v.existing)||key(v[kind]));}
export function isGeometryRequest(v:unknown):v is GeometryRequest{
  if(!obj(v)||Object.keys(v).some(k=>!["defaultFormat","columnSets","rows"].includes(k))||!Array.isArray(v.columnSets)||v.columnSets.length>32||!Array.isArray(v.rows)||v.rows.length>512||
    v.defaultFormat!==undefined&&!int(v.defaultFormat,1,50000)||!v.columnSets.length&&!v.rows.length&&v.defaultFormat===undefined)return false;
  let total=0;
  for(const set of v.columnSets){
    if(!obj(set)||Object.keys(set).some(k=>!["target","size","columns"].includes(k))||!scope(set.target,"create")||set.size!==undefined&&!int(set.size,1,4096)||!Array.isArray(set.columns))return false;
    total+=set.columns.length;if(total>4096)return false;
    if(!set.columns.every(c=>obj(c)&&Object.keys(c).length===2&&int(c.index,-1,4095)&&int(c.formatIndex,0,50000)))return false;
  }
  const rows=new Set<number>();
  for(const row of v.rows){if(!obj(row)||Object.keys(row).some(k=>!["row","formatIndex","scope"].includes(k))||!int(row.row,0,99999)||rows.has(row.row)||row.formatIndex!==undefined&&!int(row.formatIndex,0,50000)||row.scope!==undefined&&!scope(row.scope,"key"))return false;rows.add(row.row);}
  return true;
}
/** Ordinary one-based row or column range input; no matrix allocation. */
export function axisRange(input:string,axis:"R"|"C",max:number,limit:number):number[]|undefined{
  if(input.length>16384)return undefined;
  const values=new Set<number>(),re=new RegExp(`^${axis}(\\d+)(?::${axis}(\\d+))?$`,"i");
  for(const token of input.trim().split(/[,;\s]+/)){
    const m=re.exec(token);if(!m)return undefined;
    const start=Number(m[1])-1,end=m[2]?Number(m[2])-1:start;
    if(!int(start,0,max-1)||!int(end,start,max-1)||end-start+1>limit)return undefined;
    for(let i=start;i<=end;i++){values.add(i);if(values.size>limit)return undefined;}
  }
  return [...values].sort((a,b)=>a-b);
}
/** The preview is view-only and uses only IDs received from a reviewed native plan. */
export function geometryPreview(layout:Layout,req:GeometryRequest,ids:Record<string,string>):Layout|undefined{
  const sets=new Map(layout.columnSets.map(s=>[s.id,s])), rows=new Map(layout.rows.map(r=>[r.index,r]));
  const target=(v:ColumnTarget|RowScope):string|null|undefined=>v==="main"?null:"existing" in v?v.existing:"create" in v?ids[v.create]:ids[v.key];
  for(const draft of req.columnSets){
    const id=target(draft.target);if(id===undefined)return undefined;
    const old=sets.get(id);if(!old&&draft.size===undefined)return undefined;
    const cols=new Map(old?.columns??[]);let defaultFormat=old?.defaultFormat??null;
    for(const p of draft.columns){if(p.index===-1)defaultFormat=p.formatIndex;else cols.set(p.index,p.formatIndex);}
    const set:ColumnSet={id,size:draft.size??old!.size,defaultFormat,columns:[...cols].sort((a,b)=>a[0]-b[0])};sets.set(id,set);
  }
  for(const draft of req.rows){
    const old=rows.get(draft.row),scope=draft.scope===undefined?old?.columnsId??null:target(draft.scope);
    if(scope===undefined||!sets.has(scope))return undefined;
    const row:Row={index:draft.row,format:draft.formatIndex??old?.format??null,columnsId:scope,cells:old?.cells??[]};rows.set(draft.row,row);
  }
  return {...layout,defaultFormat:req.defaultFormat??layout.defaultFormat,columnCount:Math.max(layout.columnCount,...[...sets.values()].map(s=>s.size)),columnSets:[...sets.values()],rows:[...rows.values()].sort((a,b)=>a.index-b.index)};
}
