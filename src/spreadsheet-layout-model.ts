/** The IDE owns format interpretation and write admission. This module presents its sparse projection. */
export type Cell = { column: number; format: number | null; texts: Record<string, string>; parameter: string | null; detailParameter?: string | null; value: string | null; editableLanguages: string[]; formatEditable?:boolean };
export type Row = { index: number; format: number | null; columnsId: string | null; cells: Cell[] };
export type ColumnSet = { id: string | null; size: number; defaultFormat: number | null; columns: [number, number][] };
export type Format = { width: number | null; height: number | null; font: number | null; backColor: string | null; textColor: string | null; borderColor: string | null;
  horizontalAlignment: string | null; verticalAlignment: string | null; textPlacement: string | null; fillType: string | null;
  border: number | null; leftBorder: number | null; rightBorder: number | null; topBorder: number | null; bottomBorder: number | null; drawingBorder?: number | null; drawingHaveLeftBorder?: boolean|null; drawingHaveTopBorder?: boolean|null; drawingHaveRightBorder?: boolean|null; drawingHaveBottomBorder?: boolean|null; hidden: boolean | null; indent: number | null };
export type Font = { name: string | null; height: number | null; decorations: ("bold" | "italic" | "underline" | "strikeout")[] };
export type Line = { kind?: "cell"|"drawing"|null; width: number | null; style: string | null };
export type Merge = { row: number; column: number; endRow: number; endColumn: number; columnsId: string | null };
export type Area = { name: string; kind: string; columnsId: string | null; beginRow: number; endRow: number; beginColumn: number; endColumn: number };
export type Drawing = { id:number; names?:string[]; autoSize?:boolean; valueKind?:string; kind:string; format:number|null; beginRow:number; beginRowOffset:number; endRow:number; endRowOffset:number;
  beginColumn:number; beginColumnOffset:number; endColumn:number; endColumnOffset:number; columnsId:string|null; zOrder:number; pictureIndex:number|null; pictureSize:string|null; detailParameter:string|null; parameter?:string|null; value?:string|null; texts:Record<string,string> };
export type EmbeddedPicture = {index:number;available:boolean;reference:boolean;placeholder?:boolean};
export type DrawingRect = {x:number;y:number;endX:number;endY:number;left:number;top:number;width:number;height:number};
export type Layout = { rowCount: number; columnCount: number; documentHeight?:number|null; virtualRows?:number|null; defaultFormat: number | null; defaultLanguage: string | null; columnSets: ColumnSet[]; formats: Format[]; fonts: Font[]; lines: Line[]; rows: Row[];
  merges: Merge[]; areas: Area[]; languages: string[]; drawingCount: number; pictureCount: number; drawings?: Drawing[]; pictures?: EmbeddedPicture[] };
export type FormatPatch = { backColor?: string; textColor?: string; horizontalAlignment?: "Left"|"Center"|"Right" };
export const formatFields=["backColor","textColor","horizontalAlignment"] as const;
export type FormatField=typeof formatFields[number];
export function isFormatPatch(value:unknown):value is FormatPatch {
  if(!obj(value)||!Object.keys(value).length||!Object.keys(value).every(k=>formatFields.includes(k as FormatField)))return false;
  return Object.entries(value).every(([key,v])=>typeof v==="string"&&(key==="horizontalAlignment"?["Left","Center","Right"].includes(v):/^#[a-f0-9]{6}$/i.test(v)));
}
export type CellAddress = { row: number; column: number; language: string };
const obj = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const idx = (value: unknown, maximum = 0xffffffff): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= maximum;
const nullableIndex = (value: unknown) => value === null || idx(value);
const nullableString = (value: unknown) => value === null || typeof value === "string";
const nullableNumber = (value: unknown) => value === null || typeof value === "number" && Number.isFinite(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === "string");
const uuid = (value: unknown) => value === null || typeof value === "string" && /^[a-f0-9-]{36}$/.test(value);
const lang = (s: string) => /^[A-Za-z0-9_-]{2,32}$/.test(s);
const bounded = (value: unknown, limit: number): value is unknown[] => Array.isArray(value) && value.length <= limit;
const formatNumbers = ["width", "height", "indent"] as const;
const formatRefs = ["font", "border", "leftBorder", "rightBorder", "topBorder", "bottomBorder"] as const;
const formatStrings = ["backColor", "textColor", "borderColor", "horizontalAlignment", "verticalAlignment", "textPlacement", "fillType"] as const;
function format(value: unknown): boolean {
  return obj(value) && formatNumbers.every(k => nullableNumber(value[k])) && formatRefs.every(k => nullableIndex(value[k]))
    && (value.drawingBorder===undefined||nullableIndex(value.drawingBorder)) && ["drawingHaveLeftBorder","drawingHaveTopBorder","drawingHaveRightBorder","drawingHaveBottomBorder"].every(k=>value[k]===undefined||value[k]===null||typeof value[k]==="boolean") && formatStrings.every(k => nullableString(value[k])) && (value.hidden === null || typeof value.hidden === "boolean");
}
export function isLayout(value: unknown, allowInvalidColumnScopes = false): value is Layout {
  if (!obj(value) || !idx(value.rowCount, 100_000) || !idx(value.columnCount, 4096)
    || value.documentHeight!==undefined&&!nullableIndex(value.documentHeight)
    || value.virtualRows!==undefined&&!nullableIndex(value.virtualRows)
    || !nullableIndex(value.defaultFormat) || !nullableString(value.defaultLanguage) || !strings(value.languages) || !value.languages.every(lang)
    || !bounded(value.columnSets, 4096) || !bounded(value.rows, 100_000) || !bounded(value.formats, 50_000) || !value.formats.every(format)
    || !bounded(value.fonts, 20_000) || !bounded(value.lines, 20_000) || !bounded(value.merges, 50_000) || !bounded(value.areas, 50_000)
    || !idx(value.drawingCount) || !idx(value.pictureCount)) return false;
  const { rowCount, columnCount } = value;
  const sets = new Set<string | null>();
  for (const set of value.columnSets) {
    if (!obj(set) || !uuid(set.id) || !idx(set.size, 4096) || !nullableIndex(set.defaultFormat) || !bounded(set.columns, 4096)) return false;
    const id = set.id as string | null;
    if (!allowInvalidColumnScopes && sets.has(id)) return false; sets.add(id);
    if (!set.columns.every(pair => Array.isArray(pair) && pair.length === 2 && idx(pair[0], 0xffffffff) && idx(pair[1]))) return false;
  }
  let previous = -1, total = 0;
  for (const row of value.rows) {
    if (!obj(row) || !idx(row.index, rowCount - 1) || row.index <= previous || !nullableIndex(row.format)
      || !uuid(row.columnsId) || !allowInvalidColumnScopes && row.columnsId !== null && !sets.has(row.columnsId as string) || !bounded(row.cells, 4096)) return false;
    previous = row.index; total += row.cells.length;
    if (total > 50_000) return false;
    let col = -1;
    for (const cell of row.cells) {
      if (!obj(cell) || !idx(cell.column, columnCount - 1) || cell.column <= col || !nullableIndex(cell.format)
        || !obj(cell.texts) || !Object.entries(cell.texts).every(([k,v]) => lang(k) && typeof v === "string")
        || !nullableString(cell.parameter) || cell.detailParameter!==undefined&&!nullableString(cell.detailParameter) || !nullableString(cell.value) || !strings(cell.editableLanguages) || cell.formatEditable!==undefined&&typeof cell.formatEditable!=="boolean"
        || !cell.editableLanguages.every(k => lang(k) && typeof (cell.texts as Record<string, unknown>)[k] === "string")) return false;
      col = cell.column;
    }
  }
  return value.fonts.every(f => obj(f) && nullableString(f.name) && nullableNumber(f.height) && strings(f.decorations) && f.decorations.every(s => ["bold","italic","underline","strikeout"].includes(s)))
    && value.lines.every(l => obj(l) && nullableIndex(l.width) && nullableString(l.style))
    && value.merges.every(m => obj(m) && idx(m.row,rowCount-1) && idx(m.endRow,rowCount-1) && m.endRow >= m.row && idx(m.column,columnCount-1) && idx(m.endColumn,columnCount-1) && m.endColumn >= m.column && uuid(m.columnsId))
    && value.areas.every(a => obj(a) && typeof a.name === "string" && typeof a.kind === "string" && uuid(a.columnsId)
      && [a.beginRow,a.endRow,a.beginColumn,a.endColumn].every(x => typeof x === "number" && Number.isInteger(x) && x >= -1 && x <= 0xffffffff))
    && (value.drawings===undefined || bounded(value.drawings,20000) && value.drawings.every(d=>obj(d)&&idx(d.id)&&(d.names===undefined||strings(d.names))&&(d.autoSize===undefined||typeof d.autoSize==="boolean")&&(d.valueKind===undefined||typeof d.valueKind==="string")&&typeof d.kind==="string"&&nullableIndex(d.format)&&idx(d.beginRow,rowCount-1)&&idx(d.endRow,rowCount-1)&&idx(d.beginColumn,columnCount-1)&&idx(d.endColumn,columnCount-1)&&[d.beginRowOffset,d.endRowOffset,d.beginColumnOffset,d.endColumnOffset].every(n=>typeof n==="number"&&Number.isInteger(n)&&Math.abs(n)<=1_000_000)&&uuid(d.columnsId)&&idx(d.zOrder)&&nullableIndex(d.pictureIndex)&&nullableString(d.pictureSize)&&nullableString(d.detailParameter)&&(d.parameter===undefined||nullableString(d.parameter))&&(d.value===undefined||nullableString(d.value))&&obj(d.texts)&&Object.values(d.texts).every(t=>typeof t==="string")))
    && (value.pictures===undefined||bounded(value.pictures,20000)&&value.pictures.every(p=>obj(p)&&idx(p.index)&&p.index>0&&typeof p.available==="boolean"&&typeof p.reference==="boolean"&&(p.placeholder===undefined||typeof p.placeholder==="boolean")));
}

/** Sparse per-row geometry; the same logical column can have a different x on a different row. */
export class SheetGeometry {
  readonly rows = new Map<number, Row>();
  readonly sets = new Map<string | null, ColumnSet>();
  readonly rowOffsets: Float64Array;
  private readonly columnOffsets = new Map<string | null, Float64Array>();
  private readonly columnLimits = new Map<string | null, number>();
  private readonly columnFormats = new Map<string | null, Map<number, number>>();
  private readonly cellMaps = new Map<number, Map<number, Cell>>();
  private readonly mergeRows = new Map<number, Merge[]>();
  readonly maxWidth: number;
  constructor(readonly layout: Layout, readonly zoom: number) {
    layout.rows.forEach(row => this.rows.set(row.index, row));
    layout.columnSets.forEach(set => {
      this.sets.set(set.id, set); this.columnFormats.set(set.id, new Map(set.columns));
    });
    this.columnLimits.set(null,this.sets.get(null)?.size||layout.columnCount);
    for(const set of layout.columnSets)this.columnLimits.set(set.id,set.size||layout.columnCount);
    const extend=(id:string|null,limit:number)=>this.columnLimits.set(id,Math.max(this.columnLimits.get(id)??0,limit));
    for(const row of layout.rows)if(row.cells.length)extend(row.columnsId,row.cells.at(-1)!.column+1);
    for(const merge of layout.merges)extend(merge.columnsId??this.rows.get(merge.row)?.columnsId??null,merge.endColumn+1);
    for(const area of layout.areas)if(area.endColumn>=0)extend(area.columnsId,area.endColumn+1);
    for(const drawing of layout.drawings??[]){extend(this.rows.get(drawing.beginRow)?.columnsId??null,drawing.beginColumn+1);extend(this.rows.get(drawing.endRow)?.columnsId??null,drawing.endColumn+1);}

    this.rowOffsets = new Float64Array(layout.rowCount + 1);
    for (let r=0;r<layout.rowCount;r++) {
      const row = this.rows.get(r);
      const style = this.format(row?.format), defaults = this.format(layout.defaultFormat);
      // Designer units are projected at a readable approximation; never used for writes.
      const height = (style?.hidden ?? defaults?.hidden) === true ? 0 : this.extent(style?.height ?? defaults?.height, this.autoHeight(r), 1/3);
      this.rowOffsets[r+1] = this.rowOffsets[r]! + height;
    }
    let maxWidth=0;
    // Only sparse overrides affect width; do not allocate a dense prefix for every
    // layout (large reports can contain hundreds of different column sets).
    for (const key of new Set([null, ...this.sets.keys()])) {
      const main = this.columnFormats.get(null), scoped = this.columnFormats.get(key);
      const fallback=this.width(key,-1);
      const limit=this.limit(key);
      let width=fallback*limit;
      if(main)for(const index of main.keys())if(index<limit)width+=this.width(key,index)-fallback;
      if(scoped!==main&&scoped)for(const index of scoped.keys())if(index<limit&&!main?.has(index))width+=this.width(key,index)-fallback;
      maxWidth=Math.max(maxWidth,width);
    }
    this.maxWidth=maxWidth;
  }
  format(index: number | null | undefined) { return index && index > 0 ? this.layout.formats[index-1] : undefined; }
  private extent(value: number | null | undefined, fallback: number, scale: number) {
    return Math.max(4, Math.min(1000, value && value > 0 ? value*scale : fallback))*this.zoom;
  }
  private width(id: string | null,column: number): number {
    const set=this.sets.get(id),main=this.sets.get(null);
    const selected=this.format(this.columnFormats.get(id)?.get(column)),selectedDefault=this.format(set?.defaultFormat),
      mainColumn=this.format(this.columnFormats.get(null)?.get(column)),mainDefault=this.format(main?.defaultFormat),defaults=this.format(this.layout.defaultFormat);
    const hidden=selected?.hidden??selectedDefault?.hidden??mainColumn?.hidden??mainDefault?.hidden??defaults?.hidden;
    const width=selected?.width??selectedDefault?.width??mainColumn?.width??mainDefault?.width??defaults?.width;
    return hidden===true?0:this.extent(width,56,7/8);
  }
  limit(id: string | null) {return Math.min(this.layout.columnCount,this.columnLimits.get(id)??this.layout.columnCount);}
  private autoHeight(row:number):number{
    let max=15;const r=this.rows.get(row);if(!r)return max;
    for(const cell of r.cells){
      const id=r.columnsId??null, c=cell.column;
      const fontIndex=this.format(cell.format)?.font??this.format(r.format)?.font??this.format(this.columnFormats.get(id)?.get(c))?.font??this.format(this.sets.get(id)?.defaultFormat)?.font??this.format(this.columnFormats.get(null)?.get(c))?.font??this.format(this.sets.get(null)?.defaultFormat)?.font??this.format(this.layout.defaultFormat)?.font;
      const fontPx=(fontIndex===null||fontIndex===undefined?9:this.layout.fonts[fontIndex]?.height??9)*4/3;
      const text=cell.texts[this.layout.defaultLanguage??"ru"]??cell.value??"";
      let lines=1;for(let i=text.indexOf("\n");i>=0;i=text.indexOf("\n",i+1))lines++;
      const placement=this.format(cell.format)?.textPlacement??this.format(r.format)?.textPlacement;
      if(placement==="Wrap"&&text.length&&lines===1){
        const merge=this.merge(row,c);
        if(!merge||merge.endRow===row){
          const right=merge?.endColumn??c;let width=0;
          for(let i=c;i<=right;i++)width+=this.width(id,i)/this.zoom;
          lines=Math.max(1,Math.ceil(text.length*fontPx*.51/Math.max(8,width-4)));
        }
      }
      max=Math.max(max,Math.min(400,lines*(fontPx+1)+2));
    }
    return max;
  }
  drawingRect(d:Drawing):DrawingRect{
    // Native invoice calibration: 8 XML column units per character (7px),
    // offsets and explicit row heights are quarter points at 96dpi.
    const x=this.forRow(d.beginRow)[d.beginColumn]!+d.beginColumnOffset*this.zoom/3;
    const endX=this.forRow(d.endRow)[d.endColumn]!+d.endColumnOffset*this.zoom/3;
    const y=this.rowOffsets[d.beginRow]!+d.beginRowOffset*this.zoom/3;
    const endY=this.rowOffsets[d.endRow]!+d.endRowOffset*this.zoom/3;
    return {x,y,endX,endY,left:Math.min(x,endX),top:Math.min(y,endY),width:Math.abs(endX-x),height:Math.abs(endY-y)};
  }
  offsets(id: string | null): Float64Array {
    const cached=this.columnOffsets.get(id); if(cached)return cached;
    const limit=this.limit(id),out=new Float64Array(limit+1);
    for(let c=0;c<limit;c++)out[c+1]=out[c]!+this.width(id,c);
    this.columnOffsets.set(id,out); return out;
  }
  forRow(row: number) { return this.offsets(this.rows.get(row)?.columnsId ?? null); }
  rowLimit(row:number) { return this.limit(this.rows.get(row)?.columnsId??null); }
  areaStart(area: Area,selectedRow:number) { const row=area.beginRow>=0?area.beginRow:area.columnsId?(this.rows.get(selectedRow)?.columnsId===area.columnsId?selectedRow:this.layout.rows.find(r=>r.columnsId===area.columnsId)?.index??0):selectedRow; return {row,column:Math.max(0,area.beginColumn)}; }
  cell(row: number, col: number) {
    const source=this.rows.get(row);if(!source)return undefined;
    let map=this.cellMaps.get(row);if(!map){map=new Map(source.cells.map(c=>[c.column,c]));this.cellMaps.set(row,map);}
    return map.get(col);
  }
  style(row: number,col: number,cell?: Cell,overrideFormat?:number): Format | undefined {
    const r=this.rows.get(row), id=r?.columnsId ?? null;
    const chain=[this.layout.defaultFormat,this.sets.get(null)?.defaultFormat,this.columnFormats.get(null)?.get(col),this.sets.get(id)?.defaultFormat,this.columnFormats.get(id)?.get(col),r?.format,overrideFormat??cell?.format];
    let style: Partial<Format> | undefined;
    for(const i of chain) { const f=this.format(i); if(f) { style??={}; for(const key of Object.keys(f) as (keyof Format)[]) if(f[key]!==null) (style as Record<string,unknown>)[key]=f[key]; } }
    return style as Format | undefined;
  }
  merge(row: number, col: number): Merge | undefined {
    let matches=this.mergeRows.get(row);
    if(!matches){
      const id=this.rows.get(row)?.columnsId??null;
      matches=this.layout.merges.filter(m=>(!m.columnsId||m.columnsId===id)&&row>=m.row&&row<=m.endRow);
      if(this.mergeRows.size>=64)this.mergeRows.delete(this.mergeRows.keys().next().value!);
      this.mergeRows.set(row,matches);
    }
    return matches.find(m=>col>=m.column&&col<=m.endColumn);
  }
  overflowRight(row:number,column:number,language:string):number {
    const offsets=this.forRow(row),f=this.style(row,column,this.cell(row,column));
    if(this.merge(row,column)||f?.textPlacement==="Wrap"||f?.textPlacement==="Cut"||f?.horizontalAlignment==="Right"||f?.horizontalAlignment==="Center")return offsets[column+1]!-offsets[column]!;
    let end=column+1;
    for(;end<this.rowLimit(row);end++){
      if(this.merge(row,end)||cellText(this.cell(row,end),language)!=="")break;
      const style=this.style(row,end,this.cell(row,end));
      if(style?.border!==null&&style?.border!==undefined||style?.leftBorder!==null&&style?.leftBorder!==undefined)break;
    }
    return offsets[end]!-offsets[column]!;
  }
  anchor(row: number,column: number){ const m=this.merge(row,column); return m?{row:m.row,column:m.column}:{row,column}; }
}
export function offsetIndex(offsets: Float64Array, coordinate: number): number {
  let l=0,r=offsets.length-1;
  while(l<r){const m=(l+r+1)>>>1;if(offsets[m]!<=coordinate)l=m;else r=m-1;}
  return Math.max(0,Math.min(offsets.length-2,l));
}
export function cellText(cell: Cell | undefined, language: string): string {
  return cell?.parameter ? `<${cell.parameter}>` : cell?.texts[language] ?? cell?.value ?? "";
}

/** Search navigation starts at the first/last match in the chosen direction. */
export function nextMatchIndex(current:number, count:number, delta:1|-1):number {
  if(count<=0)return -1;
  if(current<0||current>=count)return delta>0?0:count-1;
  return (current+delta+count)%count;
}
