import { isFormatPatch, type FormatPatch, type SheetGeometry } from "./spreadsheet-layout-model.js";

export type NewContent =
  | { kind: "text" | "template"; text: string }
  | { kind: "parameter"; name: string; detailParameter?: string }
  | { kind: "styleOnly" };
export type NewCell = {
  row: number; column: number; content: NewContent; formatIndex?: number; patch?: FormatPatch;
};
export const insertLimit = 512;
const textLimit = 16 * 1024, batchLimit = 256 * 1024;
function utf8Length(value:string):number {let count=0;for(const ch of value){const n=ch.codePointAt(0)!;count+=n<0x80?1:n<0x800?2:n<0x10000?3:4;}return count;}
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const index=(v:unknown,max:number):v is number=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=max;
const text=(v:unknown,max=textLimit):v is string=>typeof v==="string"&&utf8Length(v)<=max;
export const cellKey=(row:number,column:number)=>row*4096+column;

export function isNewCells(value:unknown):value is NewCell[] {
  if(!Array.isArray(value)||!value.length||value.length>insertLimit)return false;
  const seen=new Set<number>();
  let cost=0;
  for(const cell of value){
    if(!record(cell)||!index(cell.row,99_999)||!index(cell.column,4095)||!record(cell.content)
      ||Object.keys(cell).some(k=>!["row","column","content","formatIndex","patch"].includes(k))
      ||cell.formatIndex!==undefined&&(!index(cell.formatIndex,50_000)||cell.formatIndex===0&&cell.content.kind!=="styleOnly")
      ||cell.patch!==undefined&&!isFormatPatch(cell.patch)||cell.formatIndex!==undefined&&cell.patch!==undefined)return false;
    const key=cellKey(cell.row,cell.column);if(seen.has(key))return false;seen.add(key);
    const c=cell.content;
    if(c.kind==="text"||c.kind==="template"){
      if(!text(c.text)||Object.keys(c).some(k=>k!=="kind"&&k!=="text"))return false;
      cost+=utf8Length(c.text);
    }else if(c.kind==="parameter"){
      if(!text(c.name,128)||!c.name||c.detailParameter!==undefined&&(!text(c.detailParameter,128)||!c.detailParameter)
        ||Object.keys(c).some(k=>!["kind","name","detailParameter"].includes(k)))return false;
      cost+=utf8Length(c.name)+(typeof c.detailParameter==="string"?utf8Length(c.detailParameter):0);
    }else if(c.kind==="styleOnly"){
      if(Object.keys(c).length!==1||cell.patch===undefined&&cell.formatIndex===undefined)return false;
    }else return false;
  }
  return cost*6+value.length*256<=batchLimit;
}

/** A UI hint only; ownership, geometry and exact current XML are validated in Rust. */
export function canInsertAt(g:SheetGeometry|undefined,row:number,column:number):boolean {
  if(!g||!index(row,99_999)||!index(column,4095))return false;
  const declared=Math.max(g.layout.documentHeight??0,g.layout.virtualRows??0);
  const set=g.sets.get(g.rows.get(row)?.columnsId??null);
  if(row>=declared||row>=g.layout.rowCount||!set||column>=set.size||g.cell(row,column))return false;
  const anchor=g.anchor(row,column);return anchor.row===row&&anchor.column===column;
}

/** Excel/Calc TSV, including quoted fields with embedded tabs, quotes and newlines. */
export function parseSpreadsheetTsv(input:string):string[][]|undefined {
  if(utf8Length(input)>batchLimit)return undefined;
  const rows:string[][]=[];let row:string[]=[],field="",quoted=false,closed=false,fields=0;
  const endField=()=>{row.push(field);field="";closed=false;fields++;};
  const endRow=()=>{endField();rows.push(row);row=[];};
  let ended=false;
  for(let i=0;i<input.length;i++){
    const ch=input[i]!;
    ended=false;
    if(quoted){
      if(ch==='"'){
        if(input[i+1]==='"'){field+='"';i++;}
        else {quoted=false;closed=true;}
      }else field+=ch;
      continue;
    }
    if(ch==='"'&&!field&&!closed){quoted=true;continue;}
    if(ch==="\t"){endField();if(fields>4096)return undefined;continue;}
    if(ch==="\r"||ch==="\n"){if(ch==="\r"&&input[i+1]==="\n")i++;endRow();if(fields>4096)return undefined;ended=true;continue;}
    if(closed)return undefined;
    field+=ch;
  }
  if(quoted)return undefined;
  if(!ended||row.length||field||closed)endRow();
  return rows;
}
export type PasteResult={cells:NewCell[]}|{reason:"empty"|"invalid"|"occupied"|"band"};
export function pastedNewCells(input:string,g:SheetGeometry,start:{row:number;column:number}):PasteResult{
  const rows=parseSpreadsheetTsv(input);if(!rows)return {reason:"invalid"};
  const cells:NewCell[]=[];const band=g.rows.get(start.row)?.columnsId??null;
  for(let y=0;y<rows.length;y++){
    const line=rows[y]!;
    for(let x=0;x<line.length;x++){
      const value=line[x]!;if(value==="")continue;
      const row=start.row+y,column=start.column+x;
      if((g.rows.get(row)?.columnsId??null)!==band)return {reason:"band"};
      if(!canInsertAt(g,row,column))return {reason:"occupied"};
      cells.push({row,column,content:{kind:"text",text:value}});
      if(cells.length>insertLimit)return {reason:"invalid"};
    }
  }
  if(!cells.length)return {reason:"empty"};
  return isNewCells(cells)?{cells}:{reason:"invalid"};
}

/** A compact human-entered list of one-based R/C cells or rectangular ranges.
 * Never expand beyond the atomic insert limit and never overwrite a cell. */
export function styleRange(input:string,g:SheetGeometry,formatIndex:number):NewCell[]|undefined {
  if(input.length>16384||!Number.isInteger(formatIndex)||formatIndex<0||formatIndex>g.layout.formats.length)return undefined;
  const format=g.layout.formats[formatIndex-1];
  if(format?.fillType!=null&&format.fillType!=="Text")return undefined;
  const cells:NewCell[]=[],seen=new Set<number>();
  for(const token of input.trim().split(/[,;\s]+/)){
    const m=/^R(\d+)C(\d+)(?::R(\d+)C(\d+))?$/i.exec(token);if(!m)return undefined;
    const r=Number(m[1])-1,c=Number(m[2])-1,endR=m[3]?Number(m[3])-1:r,endC=m[4]?Number(m[4])-1:c;
    if(!index(r,99999)||!index(c,4095)||!index(endR,99999)||!index(endC,4095)||endR<r||endC<c||(endR-r+1)*(endC-c+1)>insertLimit)return undefined;
    for(let y=r;y<=endR;y++)for(let x=c;x<=endC;x++){
      const k=cellKey(y,x);if(seen.has(k))continue;
      if(!canInsertAt(g,y,x)||cells.length>=insertLimit)return undefined;
      seen.add(k);cells.push({row:y,column:x,content:{kind:"styleOnly"},formatIndex});
    }
  }
  return isNewCells(cells)?cells:undefined;
}
