import type { Drawing, EmbeddedPicture, Layout } from "./spreadsheet-layout-model.js";
export type PictureSpec={kind:"empty"}|{kind:"png";base64:string};
export type PictureReference={existing:number}|{key:string};
export type DrawingSpec={key:string;kind:"Picture"|"Text";formatIndex:number;beginRow:number;beginRowOffset:number;endRow:number;endRowOffset:number;beginColumn:number;beginColumnOffset:number;endColumn:number;endColumnOffset:number;columnsId?:string;autoSize:false;pictureSize:"Proportionally"|"Stretch";zOrder?:number;picture?:PictureReference;parameter?:string;detailParameter?:string;names:string[]};
export type DrawingBookRequest={pictures:{key:string;spec:PictureSpec}[];drawings:DrawingSpec[]};
export type DrawingPlan={pictureIds:Record<string,number>;drawingIds:Record<string,number>;addedPictures:number;addedDrawings:number;addedNames:number;changed:boolean;outputSnapshot:string;resultSnapshot:string};
export const pictureBytesLimit=512*1024;
const pngBase64Limit=Math.ceil(pictureBytesLimit/3)*4+4;
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=min&&v<=max;
const key=(v:unknown):v is string=>typeof v==="string"&&/^[a-z0-9_-]{1,64}$/i.test(v);
const identifier=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=128&&/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v);
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function isDrawingBookRequest(v:unknown):v is DrawingBookRequest{
 if(!object(v)||Object.keys(v).length!==2||!Array.isArray(v.pictures)||v.pictures.length>32||!Array.isArray(v.drawings)||v.drawings.length>128||!v.pictures.length&&!v.drawings.length)return false;
 const pics=new Set<string>(),draws=new Set<string>();let total=0;
 for(const item of v.pictures){
  if(!object(item)||Object.keys(item).length!==2||!key(item.key)||pics.has(item.key)||!object(item.spec))return false;
  pics.add(item.key);
  if(item.spec.kind==="png"){
   if(Object.keys(item.spec).length!==2||typeof item.spec.base64!=="string"||item.spec.base64.length>pngBase64Limit||!/^iVBORw0KGgo[A-Za-z0-9+/=]*$/.test(item.spec.base64))return false;
   total+=item.spec.base64.length;if(total>pngBase64Limit)return false;
  }else if(item.spec.kind!=="empty"||Object.keys(item.spec).length!==1)return false;
 }
 for(const d of v.drawings){
  if(!object(d)||Object.keys(d).some(k=>!["key","kind","formatIndex","beginRow","beginRowOffset","endRow","endRowOffset","beginColumn","beginColumnOffset","endColumn","endColumnOffset","columnsId","autoSize","pictureSize","zOrder","picture","parameter","detailParameter","names"].includes(k))||!key(d.key)||draws.has(d.key)||!["Picture","Text"].includes(String(d.kind))||!integer(d.formatIndex,1,50000)||
    !integer(d.beginRow,0,99999)||!integer(d.endRow,d.beginRow,99999)||!integer(d.beginColumn,0,4095)||!integer(d.endColumn,d.beginColumn,4095)||
    !integer(d.beginRowOffset,-1000000,1000000)||!integer(d.endRowOffset,-1000000,1000000)||!integer(d.beginColumnOffset,-1000000,1000000)||!integer(d.endColumnOffset,-1000000,1000000)||
    d.beginRow===d.endRow&&d.beginRowOffset>=d.endRowOffset||d.beginColumn===d.endColumn&&d.beginColumnOffset>=d.endColumnOffset||
    d.autoSize!==false||!["Proportionally","Stretch"].includes(String(d.pictureSize))||d.columnsId!==undefined&&!uuid(d.columnsId)||d.zOrder!==undefined&&!integer(d.zOrder,1,0xffffffff)||
    !Array.isArray(d.names)||d.names.length>8||!d.names.every(identifier)||d.detailParameter!==undefined&&(typeof d.detailParameter!=="string"||!d.detailParameter||d.detailParameter.length>4096))return false;
  draws.add(d.key);
  if(d.kind==="Picture"){if(d.parameter!==undefined||!object(d.picture)||Object.keys(d.picture).length!==1||!(integer(d.picture.existing,1,20000)||key(d.picture.key)&&pics.has(d.picture.key)))return false;}
  else if(d.picture!==undefined||!identifier(d.parameter))return false;
 }
 return true;
}
export function drawingsPreview(layout:Layout,request:DrawingBookRequest,plan:DrawingPlan):Layout|undefined{
 const pictures=new Map((layout.pictures??[]).map(p=>[p.index,p])),drawings=[...layout.drawings??[]];let z=Math.max(0,...drawings.map(d=>d.zOrder));
 for(const p of request.pictures){
   const id=plan.pictureIds[p.key];if(id===undefined)return undefined;
   if(!pictures.has(id)){const picture:EmbeddedPicture={index:id,available:p.spec.kind==="png",reference:false,placeholder:p.spec.kind==="empty"};pictures.set(id,picture);}
 }
 for(const d of request.drawings){
   const id=plan.drawingIds[d.key];if(id===undefined)return undefined;
   const picture=d.picture?("existing" in d.picture?d.picture.existing:plan.pictureIds[d.picture.key]):null;if(picture===undefined)return undefined;
   const zOrder=d.zOrder??z+1;z=Math.max(z,zOrder);
   const item:Drawing={id,kind:d.kind,format:d.formatIndex,beginRow:d.beginRow,beginRowOffset:d.beginRowOffset,endRow:d.endRow,endRowOffset:d.endRowOffset,
     beginColumn:d.beginColumn,beginColumnOffset:d.beginColumnOffset,endColumn:d.endColumn,endColumnOffset:d.endColumnOffset,columnsId:d.columnsId??null,
     zOrder,pictureIndex:picture,pictureSize:d.pictureSize,autoSize:d.autoSize,detailParameter:d.detailParameter??null,parameter:d.parameter??null,value:null,
     ...(d.kind==="Text"?{valueKind:"emptyString"}:{}),texts:{},names:d.names};
   drawings.push(item);
 }
 return {...layout,drawings,pictures:[...pictures.values()],drawingCount:drawings.length,pictureCount:pictures.size};
}
