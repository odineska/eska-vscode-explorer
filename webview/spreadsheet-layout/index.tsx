import { createSignal, createMemo, createEffect, For, Show } from "solid-js";
import { render } from "@solidjs/web";
import { colorStyle, rgb } from "./cell-presentation";
import { ComparisonApp } from "./comparison";
import { DrawingShape } from "./drawing-presentation";
import {CopyPane} from "./copy-pane";
import {copyRangePreview,isCopyRangeRequest,isCopyRangePlan,targetRange,type CopyRangeRequest,type CopyRangePlan} from "../../src/spreadsheet-copy-model";
import {contains,parseReplaceRange} from "../../src/spreadsheet-replace-model";
import { PaintPane } from "./paint-pane";
import {isLayoutRenameRequest,isLayoutRenamePlan,type LayoutRenameRequest,type LayoutRenamePlan,type RenamedOccurrence} from "../../src/spreadsheet-rename-model";
import {isPaintFormatRequest,isPaintFormatPlan,type PaintFormatRequest,type PaintFormatPlan} from "../../src/spreadsheet-paint-model";
import { ReplacePane } from "./replace-pane";
import {isReplaceTextRequest,isReplaceTextPlan,type ReplaceTextRequest,type ReplaceTextPlan} from "../../src/spreadsheet-replace-model";
import { type Layout, type Merge, type Drawing, type FormatPatch, type FormatField, SheetGeometry, cellText, offsetIndex, nextMatchIndex } from "../../src/spreadsheet-layout-model";
import { canInsertAt, cellKey, isNewCells, pastedNewCells, styleRange, type NewCell, type NewContent } from "../../src/spreadsheet-insert-model";
import "./style.css";
import { DiagnosticsPane } from "./diagnostics-pane";
import type {DiagnosticPage,DiagnosticLocation} from "../../src/spreadsheet-diagnostics-model";
import { ReferencesPane } from "./references-pane";
import {referenceChoices, type ReferenceQuery, type ReferenceResult} from "../../src/spreadsheet-reference-model";
import { DrawingsPane } from "./drawings-pane";
import {drawingsPreview,type DrawingBookRequest,type DrawingPlan} from "../../src/spreadsheet-drawings-model";
import { RegionsPane } from "./regions-pane";
import { regionsPreview,type RegionsRequest,type RegionsPlan } from "../../src/spreadsheet-regions-model";
import { GeometryPane } from "./geometry-pane";
import { geometryPreview, type GeometryRequest, type GeometryPlan } from "../../src/spreadsheet-geometry-model";
import { StyleBook } from "./style-book";
import { ColorPalette } from "../styles/color-palette";
import { parseHex, rgbToHsv, hsvToRgb, toHex, type Hsv } from "../../src/style-color-model";

declare function acquireVsCodeApi(): {postMessage(message:unknown):void};
const api=acquireVsCodeApi();
type State={snapshot:string;invalidColumnScopes?:boolean;writable:boolean;formatWritable:boolean;insertWritable:boolean;styleWritable:boolean;geometryWritable:boolean;regionsWritable:boolean;drawingsWritable:boolean;replaceWritable:boolean;paintWritable:boolean;renameWritable:boolean;copyWritable:boolean;history?:{undo:boolean;redo:boolean};layout:Layout};
type Point={row:number;column:number};
const [state,setState]=createSignal<State>();
const [name,setName]=createSignal("");
const [language,setLanguage]=createSignal(document.documentElement.lang==="ru-RU"?"ru-RU":"en-US");
const [locale,setLocale]=createSignal("ru");
const [zoom,setZoom]=createSignal(100);
const [busy,setBusy]=createSignal(true);
const [notice,setNotice]=createSignal("loading");
const [point,setPoint]=createSignal<Point>({row:0,column:0});
const [draft,setDraft]=createSignal<string|null>(null);
const [newKind,setNewKind]=createSignal<NewContent["kind"]>("text");
const [detail,setDetail]=createSignal("");
const [batchDraft,setBatchDraft]=createSignal<NewCell[]|null>(null);
const [moveAfter,setMoveAfter]=createSignal<Point>();
const [formatDraft,setFormatDraft]=createSignal<FormatPatch>({});
const [picker,setPicker]=createSignal<"backColor"|"textColor"|null>(null);
const [scroll,setScroll]=createSignal({x:0,y:0,w:900,h:600});
const [search,setSearch]=createSignal("");
const [matchIndex,setMatchIndex]=createSignal(-1);
const [pendingCopy,setPendingCopy]=createSignal<{request:CopyRangeRequest;plan:CopyRangePlan}>();
const [copySource,setCopySource]=createSignal("");
const [copyDestination,setCopyDestination]=createSignal("");
const [copyAnchor,setCopyAnchor]=createSignal<Point>();
const copyMap=createMemo(()=>new Set((pendingCopy()?.plan.cells??[]).map(c=>cellKey(c.row,c.column))));
const [pendingRename,setPendingRename]=createSignal<{request:LayoutRenameRequest;plan:LayoutRenamePlan}>();
const renameMap=createMemo(()=>new Set((pendingRename()?.plan.occurrences??[]).filter(o=>o.kind==="cell"||o.kind==="template").map(o=>cellKey(o.row,o.column))));
const [paintSource,setPaintSource]=createSignal<Point>({row:0,column:0});
const [pendingPaint,setPendingPaint]=createSignal<{request:PaintFormatRequest;plan:PaintFormatPlan}>();
const paintMap=createMemo(()=>new Map((pendingPaint()?.plan.cells??[]).map(c=>[cellKey(c.row,c.column),c])));
const [pendingReplace,setPendingReplace]=createSignal<{request:ReplaceTextRequest;plan:ReplaceTextPlan}>();
const replaceMap=createMemo(()=>new Map((pendingReplace()?.plan.cells??[]).map(c=>[cellKey(c.row,c.column),c])));
const [pendingDrawings,setPendingDrawings]=createSignal<{request:DrawingBookRequest;plan:DrawingPlan}>();
const [pickedPicture,setPickedPicture]=createSignal<{name:string;base64:string}>();
const [pendingRegions,setPendingRegions]=createSignal<{request:RegionsRequest;plan:RegionsPlan}>();
const [pendingGeometry,setPendingGeometry]=createSignal<{request:GeometryRequest;plan:GeometryPlan}>();
const [sidebar,setSidebar]=createSignal<"areas"|"parameters"|"styles"|"geometry"|"drawings"|"references"|"diagnostics"|"replace"|"paint"|"copy">("areas");
const sourceRange=createMemo(()=>sidebar()==="copy"?parseReplaceRange(copySource()):undefined);
const [diagnosticsEnabled,setDiagnosticsEnabled]=createSignal(false);
const [diagResult,setDiagResult]=createSignal<DiagnosticPage>();
const [diagBusy,setDiagBusy]=createSignal(false);
const [diagFailed,setDiagFailed]=createSignal(false);
function validateLayout(offset=0){
  if(!diagnosticsEnabled()||!state())return;
  setSidebar("diagnostics");setDiagBusy(true);setDiagResult(undefined);setDiagFailed(false);
  api.postMessage({type:"diagnostics",snapshot:state()!.snapshot,offset});
}
function revealDiagnostic(location:DiagnosticLocation){select(location.row,location.column,true);}
createEffect(()=>({tab:sidebar(),busy:diagBusy()}),({tab,busy})=>{if(tab!=="diagnostics"&&busy){api.postMessage({type:"cancelDiagnostics"});setDiagBusy(false);}});
const [referencesEnabled,setReferencesEnabled]=createSignal(false);
const [refQuery,setRefQuery]=createSignal<ReferenceQuery>();
const [refResult,setRefResult]=createSignal<ReferenceResult>();
const [refBusy,setRefBusy]=createSignal(false);
const [refError,setRefError]=createSignal("");
function chooseReference(query:ReferenceQuery|undefined){if(pendingRename()?.plan.changed)return;api.postMessage({type:"cancelReferences"});setRefQuery(query);setRefResult(undefined);setRefBusy(false);setRefError("");}
function searchReferences(query:ReferenceQuery,offset=0){
  if(!referencesEnabled()||!state()||pendingRename()?.plan.changed)return;
  setSidebar("references");setRefQuery(query);setRefResult(undefined);setRefBusy(true);setRefError("");
  api.postMessage({type:"references",snapshot:state()!.snapshot,query,offset});
}
function referenceParameter(name:string){
  const layout=sheet();if(!layout)return;
  const q=referenceChoices(layout).find(q=>q.name===name&&(q.kind==="parameter"||q.kind==="detail"));
  if(q)searchReferences(q);
}
createEffect(()=>({tab:sidebar(),busy:refBusy()}),({tab,busy})=>{if(tab!=="references"&&busy){api.postMessage({type:"cancelReferences"});setRefBusy(false);}});

const [chosenStyle,setChosenStyle]=createSignal<number>();
const [rangeInput,setRangeInput]=createSignal("");
const [addressInput,setAddressInput]=createSignal("");
const [expandedParameter,setExpandedParameter]=createSignal<string>();
const [showDrawings,setShowDrawings]=createSignal(true);
const [showGrid,setShowGrid]=createSignal(true);
const [pictureEnabled,setPictureEnabled]=createSignal(false);
type PictureData={index:number;status:string;mimeType?:string;data?:string};
const [pictureData,setPictureData]=createSignal(new Map<number,PictureData>());
const pendingPictures=new Set<number>();
const draftPictures=createMemo(()=>{const review=pendingDrawings();const result=new Map<number,PictureData>();if(review)for(const p of review.request.pictures){const id=review.plan.pictureIds[p.key];if(id!==undefined&&p.spec.kind==="png")result.set(id,{index:id,status:"ready",mimeType:"image/png",data:p.spec.base64});}return result;});

const t=(ru:string,en:string)=>language()==="ru-RU"?ru:en;
const sheet=createMemo(()=>state()?.layout);
const projectedSheet=createMemo(()=>{const m=sheet(),review=pendingGeometry(),regions=pendingRegions(),drawings=pendingDrawings(),copy=pendingCopy();return m&&copy?copyRangePreview(m,copy.plan):m&&drawings?drawingsPreview(m,drawings.request,drawings.plan)??m:m&&regions?regionsPreview(m,regions.request):m&&review?geometryPreview(m,review.request,review.plan.columnSetIds)??m:m;});
const geometry=createMemo(()=>{const m=projectedSheet();return m?new SheetGeometry(m,zoom()/100):undefined;});
const selected=createMemo(()=>geometry()?.cell(point().row,point().column));
const selectedText=createMemo(()=>pendingReplace()?.request.language===locale()?replaceMap().get(cellKey(point().row,point().column))?.after??cellText(selected(),locale()):cellText(selected(),locale()));
const insertable=createMemo(()=>!pendingCopy()?.plan.changed&&!pendingRename()?.plan.changed&&!pendingPaint()?.plan.changed&&!pendingReplace()?.plan.changed&&!pendingDrawings()&&!pendingGeometry()&&!pendingRegions()&&!!state()?.writable&&!!state()?.insertWritable&&locale()==="ru"&&canInsertAt(geometry(),point().row,point().column));
const editable=createMemo(()=>!pendingCopy()?.plan.changed&&!pendingRename()?.plan.changed&&!pendingPaint()?.plan.changed&&!pendingReplace()?.plan.changed&&!pendingDrawings()&&!pendingGeometry()&&!pendingRegions()&&!!state()?.writable&&!batchDraft()&&(!!selected()?.editableLanguages.includes(locale())||insertable()&&newKind()!=="styleOnly"));
const textChanged=createMemo(()=>draft()!==null&&draft()!==selectedText());
const formatChanged=createMemo(()=>Object.keys(formatDraft()).length>0);
const changed=createMemo(()=>!!pendingCopy()?.plan.changed||!!pendingRename()?.plan.changed||!!pendingPaint()?.plan.changed||!!pendingReplace()?.plan.changed||!!pendingDrawings()||!!pendingRegions()||!!pendingGeometry()||textChanged()||formatChanged()||!!batchDraft()||chosenStyle()!==undefined||insertable()&&newKind()==="parameter"&&!!detail());
const formatEditable=createMemo(()=>!pendingCopy()?.plan.changed&&!pendingRename()?.plan.changed&&!pendingPaint()?.plan.changed&&!pendingReplace()?.plan.changed&&!pendingDrawings()&&!pendingGeometry()&&!pendingRegions()&&!!state()?.writable&&!batchDraft()&&(!!state()?.formatWritable&&selected()?.formatEditable===true||insertable()));
const selectedFormat=createMemo(()=>geometry()?.format(chosenStyle()??selected()?.format));
function resetDraft(){setPendingCopy(undefined);setPendingRename(undefined);setPendingPaint(undefined);setPendingReplace(undefined);setPendingDrawings(undefined);setPickedPicture(undefined);setPendingRegions(undefined);setPendingGeometry(undefined);setRangeInput("");setChosenStyle(undefined);setDraft(null);setFormatDraft({});setPicker(null);setNewKind("text");setDetail("");setBatchDraft(null);}
function setFormat<K extends FormatField>(key:K,value:NonNullable<FormatPatch[K]>){
  if(!formatEditable()||busy()||chosenStyle()!==undefined||!insertable()&&textChanged())return;
  const next={...formatDraft()};
  if(value===selectedFormat()?.[key])delete next[key];else next[key]=value;
  setFormatDraft(next);
}
const newCell=createMemo<NewCell|undefined>(()=>{
  if(!insertable()||batchDraft()||!changed())return undefined;
  const value=draft()??"",kind=newKind();
  let content:NewContent;
  if(kind==="parameter"){
    const name=value.trim(),description=detail().trim(),identifier=/^[\p{L}_][\p{L}\p{N}_]*$/u;
    if(!identifier.test(name)||description&&!identifier.test(description))return undefined;
    content={kind:"parameter",name,...(description?{detailParameter:description}:{})};
  }else if(kind==="styleOnly"||(!value&&(formatChanged()||chosenStyle()!==undefined))){
    if(!formatChanged()&&chosenStyle()===undefined)return undefined;content={kind:"styleOnly"};
  }else if(kind==="template"||kind==="text"){content={kind,text:value};}
  else return undefined;
  const cell:NewCell={...point(),content,...(chosenStyle()!==undefined?{formatIndex:chosenStyle()!}:formatChanged()?{patch:formatDraft()}:{})};
  return isNewCells([cell])?cell:undefined;
});
const styleBatch=createMemo(()=>!textChanged()&&chosenStyle()!==undefined&&rangeInput().trim()&&geometry()?styleRange(rangeInput(),geometry()!,chosenStyle()!):undefined);
const batchMap=createMemo(()=>new Map((batchDraft()??styleBatch()??[]).map(cell=>[cellKey(cell.row,cell.column),cell])));
const canApply=createMemo(()=>!!state()?.writable&&changed()&&!busy()&&(!!pendingCopy()?.plan.changed||!!pendingRename()?.plan.changed||!!pendingPaint()?.plan.changed||!!pendingReplace()?.plan.changed||!!pendingDrawings()?.plan.changed||!!pendingRegions()?.plan.changed||!!pendingGeometry()?.plan.changed||(!!batchDraft()||insertable()?!!batchDraft()||!!styleBatch()||!rangeInput()&&!!newCell():formatChanged()?formatEditable():editable())));
const canPaste=()=>!!state()?.insertWritable&&!!state()?.writable&&!busy()&&!changed()&&!!geometry()&&locale()==="ru";
function stagePaste(input:string){
  if(!canPaste())return;
  const result=pastedNewCells(input,geometry()!,point());
  if("reason" in result){setNotice("paste_"+result.reason);return;}
  setBatchDraft(result.cells);setNotice("pasteDraft");
}
function paste(event:ClipboardEvent){
  if(!canPaste())return;
  const input=event.clipboardData?.getData("text/plain");if(input===undefined)return;
  event.preventDefault();stagePaste(input);
}
function pasteClipboard(){
  if(canPaste())api.postMessage({type:"pasteClipboard",snapshot:state()!.snapshot,...point()});
}
function colorRecord(key:"backColor"|"textColor"){return formatDraft()[key]??selectedFormat()?.[key];}
function colorValue(key:"backColor"|"textColor"){return colorRecord(key)??(key==="backColor"?"#FFFFFF":"#222222");}
const LABEL=44,HEADER=28;
const range=(a:number,b:number)=>Array.from({length:Math.max(0,b-a+1)},(_,i)=>a+i);
const px=(n:number)=>n+"px";
let viewport:HTMLDivElement|undefined, formula:HTMLTextAreaElement|undefined, raf=0, resize:ResizeObserver|undefined;
function updateViewport(){if(viewport){const {scrollLeft:x,scrollTop:y,clientWidth:w,clientHeight:h}=viewport;setScroll({x,y,w,h});}}
function scrolled(){if(raf)return;raf=requestAnimationFrame(()=>{raf=0;updateViewport();});}
function attachViewport(el:HTMLDivElement){viewport=el;resize?.disconnect();resize=new ResizeObserver(updateViewport);resize.observe(el);requestAnimationFrame(updateViewport);}
function select(row:number,column:number,ensure=false){
  const g=geometry(),m=sheet();if(!g||!m||m.rowCount===0||m.columnCount===0)return;
  const r=Math.max(0,Math.min(m.rowCount-1,row));const next=g.anchor(r,Math.max(0,Math.min(g.rowLimit(r)-1,column)));
  if(changed()){if(next.row!==point().row||next.column!==point().column)setNotice("draft");return;}
  resetDraft();setPoint(next);if(ensure)reveal(next);
}
function reveal(p:Point){
  const g=geometry(),v=viewport;if(!g||!v)return;
  const x=g.forRow(p.row),y=g.rowOffsets,left=LABEL+x[p.column]!,right=LABEL+x[p.column+1]!,top=HEADER+y[p.row]!,bottom=HEADER+y[p.row+1]!;
  if(left<v.scrollLeft+LABEL)v.scrollLeft=Math.max(0,left-LABEL);else if(right>v.scrollLeft+v.clientWidth)v.scrollLeft=Math.max(0,right-v.clientWidth);
  if(top<v.scrollTop+HEADER)v.scrollTop=Math.max(0,top-HEADER);else if(bottom>v.scrollTop+v.clientHeight)v.scrollTop=Math.max(0,bottom-v.clientHeight);
  updateViewport();
}
const visibleRows=createMemo(()=>{
  const g=geometry(),m=sheet(),s=scroll();if(!g||!m||!m.rowCount)return [];
  return range(Math.max(0,offsetIndex(g.rowOffsets,Math.max(0,s.y-HEADER))-2),Math.min(m.rowCount-1,offsetIndex(g.rowOffsets,s.y+s.h)+2));
});
function visibleCols(row:number){
  const g=geometry(),m=sheet(),s=scroll();if(!g||!m||!m.columnCount)return [];
  const offsets=g.forRow(row);return range(Math.max(0,offsetIndex(offsets,Math.max(0,s.x-LABEL))-1),Math.min(g.rowLimit(row)-1,offsetIndex(offsets,s.x+s.w)+1));
}
const visibleMerges=createMemo(()=>{
  const g=geometry(),s=scroll(),rows=visibleRows();if(!g||!rows.length)return [];
  return g.layout.merges.filter(m=>{
    if(m.columnsId&&g.rows.get(m.row)?.columnsId!==m.columnsId)return false;
    const offsets=g.forRow(m.row);
    return m.endRow>=rows[0]!&&m.row<=rows.at(-1)!&&LABEL+offsets[m.endColumn+1]!>=s.x&&LABEL+offsets[m.column]!<=s.x+s.w;
  });
});
const drawingGeometry=createMemo(()=>{const g=geometry();return g?(g.layout.drawings??[]).map(d=>({d,rect:g.drawingRect(d)})).sort((a,b)=>a.d.zOrder-b.d.zOrder):[];});
const availablePictures=createMemo(()=>new Set((sheet()?.pictures??[]).filter(p=>p.available).map(p=>p.index)));
const visibleDrawings=createMemo(()=>{
  const s=scroll();return showDrawings()?drawingGeometry().filter(({rect:r})=>LABEL+r.left+r.width>=s.x&&HEADER+r.top+r.height>=s.y&&LABEL+r.left<=s.x+s.w&&HEADER+r.top<=s.y+s.h):[];
});
createEffect(()=>({snapshot:state()?.snapshot,visible:visibleDrawings(),allowed:availablePictures(),cache:pictureData(),enabled:pictureEnabled()}),({snapshot,visible,allowed,cache,enabled})=>{
  if(!snapshot||!enabled)return;
  const indices=[...new Set(visible.map(({d})=>d.pictureIndex).filter((i):i is number=>i!==null&&allowed.has(i)&&!cache.has(i)&&!pendingPictures.has(i)))].slice(0,8);
  if(indices.length){indices.forEach(i=>pendingPictures.add(i));api.postMessage({type:"pictures",snapshot,indices});}
});
function drawingElement(d:Drawing){
  const picture=()=>d.pictureIndex!==null?draftPictures().get(d.pictureIndex)??pictureData().get(d.pictureIndex):undefined;
  const source=()=>{const p=picture();return p?.status==="ready"&&p.mimeType==="image/png"&&p.data?"data:image/png;base64,"+p.data:undefined;};
  return <DrawingShape geometry={geometry()!} drawing={d} locale={locale()} translate={t} source={source()}/>;
}
const params=createMemo(()=>{
  const result=new Map<string,Point[]>();
  const add=(label:string|null|undefined,p:Point)=>{if(!label)return;const entries=result.get(label)??[];entries.push(p);result.set(label,entries);};
  for(const row of sheet()?.rows??[])for(const cell of row.cells){
    const p={row:row.index,column:cell.column};add(cell.parameter,p);add(cell.detailParameter,p);
  }
  for(const drawing of sheet()?.drawings??[]){const p={row:drawing.beginRow,column:drawing.beginColumn};add(drawing.parameter,p);add(drawing.detailParameter,p);}
  return [...result].sort(([a],[b])=>a.localeCompare(b));
});
const matches=createMemo(()=>{
  const q=search().trim().toLocaleLowerCase();if(!q)return [];
  const result:Point[]=[];for(const row of sheet()?.rows??[])for(const cell of row.cells)if(cellText(cell,locale()).toLocaleLowerCase().includes(q)||cell.detailParameter?.toLocaleLowerCase().includes(q)){result.push({row:row.index,column:cell.column});if(result.length>=1000)return result;}
  return result;
});
function find(delta:1|-1){const a=matches();if(!a.length||changed())return;const i=nextMatchIndex(matchIndex(),a.length,delta);setMatchIndex(i);const p=a[i]!;select(p.row,p.column,true);}
function title(p:Point){return `R${p.row+1}C${p.column+1}`;}
function editFocus(){if(editable()&&(!formatChanged()||insertable())){formula?.focus();formula?.select();}}
function cellElement(row:number,column:number,merge?:Merge){
  const g=()=>geometry()!,cell=()=>g().cell(row,column),endRow=merge?.endRow??row,endCol=merge?.endColumn??column;
  const active=createMemo(()=>point().row===row&&point().column===column);
  const renamed=()=>renameMap().has(cellKey(row,column));
  const copied=()=>copyMap().has(cellKey(row,column));
  const copySelected=()=>{const r=sourceRange();return r?contains(r,row,column):false;};
  const painted=()=>paintMap().get(cellKey(row,column));
  const pasted=()=>batchMap().get(cellKey(row,column));
  const replaced=()=>pendingReplace()?.request.language===locale()?replaceMap().get(cellKey(row,column)):undefined;
  const label=()=>{const newValue=pasted()?.content;return replaced()?.after??(newValue&&(newValue.kind==="text"||newValue.kind==="template")?newValue.text:active()&&draft()!==null?draft()!:cellText(cell(),locale()));};
  const style=createMemo(()=>{const sheet=g(),offsets=sheet.forRow(row);return {
    left:px(LABEL+offsets[column]!),top:px(HEADER+sheet.rowOffsets[row]!),width:px(offsets[endCol+1]!-offsets[column]!),height:px(sheet.rowOffsets[endRow+1]!-sheet.rowOffsets[row]!),...colorStyle(sheet,row,column,cell(),active()?formatDraft():undefined,(painted()?pendingPaint()?.plan.sourceFormat:undefined)??pasted()?.formatIndex??(active()?chosenStyle():undefined))};});
  const overflow=createMemo(()=>!painted()&&!merge&&label()?g().overflowRight(row,column,locale()):0);
  const wide=()=>overflow()>g().forRow(row)[column+1]!-g().forRow(row)[column]!;
  return <button type="button" tabindex={-1} class={"sheet-cell"+(cell()?.parameter||active()&&insertable()&&newKind()==="parameter"?" parameter-cell":"")+(pasted()?" pasted-cell":"")+(replaced()||painted()||renamed()||copied()?" replaced-cell":"")+(copySelected()?" copy-source-cell":"")+(active()?" selected":"")+(merge?" merged":"")+(wide()?" overflow-text":"")}
    data-row={row} data-column={column} title={title({row,column})+" · "+label()} aria-label={title({row,column})+" "+label()}
    style={style()} onClick={e=>{if(e.shiftKey&&state()?.copyWritable&&!changed()&&!busy()){extendCopy(row,column);}else select(row,column);viewport?.focus();}} onDblClick={editFocus}><span style={wide()?{"max-width":px(overflow()-4),width:px(overflow()-4)}:undefined}>{label()}</span></button>;
}
function gridKeys(e:KeyboardEvent){
  const p=point(),keys:Record<string,[number,number]>={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Tab:[0,e.shiftKey?-1:1]};
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="c"&&state()?.copyWritable&&!changed()&&!busy()){e.preventDefault();const selectedRange=sourceRange();if(sidebar()!=="copy"||!selectedRange||!contains(selectedRange,p.row,p.column))openCopy();return;}
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="v"&&sidebar()==="copy"&&state()?.copyWritable&&!changed()&&!busy()){
    const source=sourceRange();const r={source,destination:point()};e.preventDefault();if(isCopyRangeRequest(r))previewCopy(r);else setNotice("copyUnsupported");return;
  }
  if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="v"&&state()?.insertWritable){e.preventDefault();pasteClipboard();return;}
  if(keys[e.key]){e.preventDefault();const [dy,dx]=keys[e.key]!;const m=geometry()?.merge(p.row,p.column);select(dy>0&&m?m.endRow+1:p.row+dy,dx>0&&m?m.endColumn+1:p.column+dx,true);}
  else if(e.key==="Enter"||e.key==="F2"){e.preventDefault();editFocus();}
  else if(e.key==="Escape"){cancel();}
  else if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&editable()&&!busy()&&(!formatChanged()||insertable())){
    e.preventDefault();setRangeInput("");setDraft(e.key);formula?.focus();requestAnimationFrame(()=>formula?.setSelectionRange(e.key.length,e.key.length));
  }
}
function apply(){
  if(!state()||!canApply())return;
  const copy=pendingCopy();if(copy?.plan.changed){setBusy(true);api.postMessage({type:"applyCopyRange",snapshot:state()!.snapshot,outputSnapshot:copy.plan.outputSnapshot});return;}
  const rename=pendingRename();if(rename?.plan.changed){setBusy(true);api.postMessage({type:"applyRenameLayout",snapshot:state()!.snapshot,outputSnapshot:rename.plan.outputSnapshot});return;}
  const paint=pendingPaint();if(paint?.plan.changed){setBusy(true);api.postMessage({type:"applyPaintFormat",snapshot:state()!.snapshot,outputSnapshot:paint.plan.outputSnapshot});return;}
  const replace=pendingReplace();if(replace?.plan.changed){setBusy(true);api.postMessage({type:"applyReplaceText",snapshot:state()!.snapshot,outputSnapshot:replace.plan.outputSnapshot});return;}
  const drawing=pendingDrawings();if(drawing){setBusy(true);api.postMessage({type:"applyDrawings",snapshot:state()!.snapshot,outputSnapshot:drawing.plan.outputSnapshot});return;}
  const region=pendingRegions();if(region){setBusy(true);api.postMessage({type:"applyRegions",snapshot:state()!.snapshot,outputSnapshot:region.plan.outputSnapshot});return;}
  const review=pendingGeometry();
  if(review){setBusy(true);api.postMessage({type:"applyGeometry",snapshot:state()!.snapshot,outputSnapshot:review.plan.outputSnapshot});return;}
  const pending=batchDraft()??styleBatch()??(newCell()?[newCell()!]:null);
  if(pending)api.postMessage({type:"insertCells",snapshot:state()!.snapshot,cells:pending});
  else if(formatChanged()&&formatEditable())api.postMessage({type:"applyFormat",snapshot:state()!.snapshot,address:point(),patch:formatDraft()});
  else if(textChanged()&&editable())api.postMessage({type:"apply",snapshot:state()!.snapshot,address:{...point(),language:locale()},text:draft()});
  else return;
  setBusy(true);setPicker(null);
}
function cancel(){if(pendingCopy()?.plan.changed)api.postMessage({type:"cancelCopyRange"});if(pendingRename()?.plan.changed)api.postMessage({type:"cancelRenameLayout"});if(pendingPaint()?.plan.changed)api.postMessage({type:"cancelPaintFormat"});if(pendingReplace()?.plan.changed)api.postMessage({type:"cancelReplaceText"});if(pendingDrawings())api.postMessage({type:"cancelDrawings"});if(pendingRegions())api.postMessage({type:"cancelRegions"});if(pendingGeometry())api.postMessage({type:"cancelGeometry"});resetDraft();setMoveAfter(undefined);setNotice(state()?.invalidColumnScopes?"invalidColumnScopes":"ready");viewport?.focus();}
const notices:Record<string,[string,string]>={copyUnsupported:["Выберите свободный диапазон основного набора колонок; объединения должны входить целиком","Choose an empty target in the main column layout; merges must be fully contained"],copyDraft:["Проверьте скопированные ячейки и объединения","Review copied cells and merges"],renameUnsupported:["Невозможно безопасно переименовать: имя занято или структура не поддерживается","Cannot safely rename: name conflicts or the structure is unsupported"],renameDraft:["Проверьте переименование. BSL не изменится","Review rename. BSL stays unchanged"],paintUnsupported:["Выберите существующую ячейку с поддерживаемым явным оформлением основного набора колонок","Choose an existing cell with supported explicit formatting in the main column layout"],paintDraft:["Проверьте оформление перед применением","Review formatting before applying"],replaceDraft:["Проверьте замену перед применением","Review replacement before applying"],replaceTooLarge:["Слишком много изменений. Уточните диапазон.","Too many changes. Narrow the range."],invalidColumnScopes:["Нарушена структура наборов колонок. Приблизительный просмотр; проверьте макет.","Invalid column layout references. Approximate read-only view; validate the template."],geometryDraft:["Проверьте новую геометрию","Review the new geometry"],regionsDraft:["Проверьте области и объединения","Review areas and merges"],drawingsDraft:["Проверьте рисунок","Review drawing"],pictureInvalid:["Нужен корректный PNG до 512 КиБ","Choose a valid PNG up to 512 KiB"],loading:["Загрузка макета…","Loading template…"],ready:["",""],saved:["Изменение сохранено","Change saved"],savedRefresh:["Изменение сохранено. Обновите макет перед следующей правкой","Change saved. Refresh before the next edit"],writeUnconfirmed:["Запись не подтверждена. Обновите и проверьте макет","Write not confirmed. Refresh and check the template"],draft:["Примените или отмените изменение ячейки","Apply or discard the cell change"],large:["Макет превышает поддерживаемый предел просмотра или содержит неподдерживаемую структуру","Template exceeds the supported view limit or has an unsupported structure"],dirty:["Сохраните открытые исходники макета перед изменением","Save open source files before editing"],readOnly:["Ячейка или исходник доступны только для чтения","Cell or source is read-only"],stale:["Макет изменился. Обновите просмотр перед редактированием","Template changed. Refresh before editing"],failed:["Не удалось прочитать макет","Could not read template"],writeFailed:["Запись не подтверждена. Проверьте макет после обновления","Write not confirmed. Refresh and check template"],paste_invalid:["Слишком большой или неверный диапазон вставки","Paste range is too large or invalid"],paste_occupied:["Вставка возможна только в свободные ячейки внутри листа","Paste requires empty cells inside the sheet"],paste_band:["Вставляйте по одному набору колонок","Paste within one column layout at a time"],paste_empty:["В буфере нет текста","No text to paste"],pasteDraft:["Проверьте диапазон перед применением","Review the pasted range before applying"]};
window.addEventListener("message",event=>{
  const msg=event.data;if(!msg||typeof msg!=="object")return;
  if(typeof msg.name==="string")setName(msg.name);if(msg.language)setLanguage(msg.language);
  if(msg.type==="layout"){const newState=msg.state as State;pendingPictures.clear();setPictureData(new Map());setPictureEnabled(msg.pictureEnabled===true);setReferencesEnabled(msg.referencesEnabled===true);setDiagnosticsEnabled(msg.diagnosticsEnabled===true);setDiagResult(undefined);setDiagBusy(false);setDiagFailed(false);if(!msg.diagnosticsEnabled&&sidebar()==="diagnostics")setSidebar("areas");setRefQuery(undefined);setRefResult(undefined);setRefBusy(false);setRefError("");if(!msg.referencesEnabled&&sidebar()==="references")setSidebar("areas");setState(newState);resetDraft();setMatchIndex(-1);if(newState.layout.rowCount&&newState.layout.columnCount)select(point().row,point().column);else setPoint({row:0,column:0});setNotice(newState.invalidColumnScopes?"invalidColumnScopes":"ready");if(!newState.layout.languages.includes(locale()))setLocale(newState.layout.defaultLanguage??newState.layout.languages[0]??"ru");requestAnimationFrame(updateViewport);}
  else if(msg.type==="diagnostics"&&msg.snapshot===state()?.snapshot){setDiagResult(msg.result);setDiagBusy(false);}
  else if(msg.type==="diagnosticError"&&msg.snapshot===state()?.snapshot){setDiagFailed(true);setDiagBusy(false);}
  else if(msg.type==="references"&&msg.snapshot===state()?.snapshot&&msg.query?.kind===refQuery()?.kind&&msg.query?.name===refQuery()?.name){setRefResult(msg.result);setRefBusy(false);}
  else if(msg.type==="referenceError"&&msg.snapshot===state()?.snapshot&&msg.query?.kind===refQuery()?.kind&&msg.query?.name===refQuery()?.name){setRefError("failed");setRefBusy(false);}
  else if(msg.type==="referenceStale"&&msg.snapshot===state()?.snapshot){setRefError("stale");setRefResult(undefined);}
  else if(msg.type==="pictures"&&msg.snapshot===state()?.snapshot&&Array.isArray(msg.pictures)){
    const next=new Map(pictureData());for(const image of msg.pictures){pendingPictures.delete(image.index);next.set(image.index,image);}setPictureData(next);
  }
  else if(msg.type==="clipboard"&&msg.snapshot===state()?.snapshot&&msg.row===point().row&&msg.column===point().column&&typeof msg.text==="string")stagePaste(msg.text);
  else if(msg.type==="copyReview"&&state()&&sheet()&&isCopyRangeRequest(msg.copy)&&isCopyRangePlan(msg.plan,msg.copy,sheet()!,state()!.snapshot)){setPendingCopy({request:msg.copy,plan:msg.plan});setNotice("copyDraft");const p=msg.plan.cells[0];if(p){setPoint({row:p.row,column:p.column});requestAnimationFrame(()=>{const target=targetRange(msg.copy);reveal({row:target.endRow,column:target.column});reveal(p);});}}
  else if(msg.type==="renameReview"&&state()&&sheet()&&isLayoutRenameRequest(msg.rename)&&isLayoutRenamePlan(msg.plan,msg.rename,sheet()!,state()!.snapshot)){setPendingRename({request:msg.rename,plan:msg.plan});setNotice("renameDraft");}
  else if(msg.type==="paintReview"&&state()&&sheet()&&isPaintFormatRequest(msg.paint)&&isPaintFormatPlan(msg.plan,msg.paint,sheet()!,state()!.snapshot)){setPendingPaint({request:msg.paint,plan:msg.plan});setNotice(msg.plan.changed?"paintDraft":"ready");}
  else if(msg.type==="replaceReview"&&state()&&sheet()&&isReplaceTextRequest(msg.replace)&&isReplaceTextPlan(msg.plan,msg.replace,sheet()!,state()!.snapshot)){setPendingReplace({request:msg.replace,plan:msg.plan});setNotice(msg.plan.changed?"replaceDraft":"ready");}
  else if(msg.type==="drawingsReview"){if(msg.plan?.changed){setPendingDrawings({request:msg.drawings,plan:msg.plan});setNotice("drawingsDraft");}}
  else if(msg.type==="drawingPicture"&&msg.snapshot===state()?.snapshot&&typeof msg.name==="string"&&typeof msg.base64==="string")setPickedPicture({name:msg.name,base64:msg.base64});
  else if(msg.type==="regionsReview"){if(msg.plan?.changed){setPendingRegions({request:msg.regions,plan:msg.plan});setNotice("regionsDraft");}}
  else if(msg.type==="geometryReview"){if(msg.plan?.changed){setPendingGeometry({request:msg.geometry,plan:msg.plan});setNotice("geometryDraft");}else setNotice("saved");}
  else if(msg.type==="styleDefined"){setNotice("saved");}
  else if(msg.type==="busy")setBusy(true);
  else if(msg.type==="idle")setBusy(false);
  else if(msg.type==="submitted"){const old=state();if(old)setState({...old,writable:false});resetDraft();setNotice(msg.notice);}
  else if(msg.type==="saved"){const target=moveAfter();resetDraft();setMoveAfter(undefined);setNotice("saved");if(target){select(target.row,target.column,true);viewport?.focus();}}
  else if(msg.type==="error"){setMoveAfter(undefined);setNotice(msg.notice);}
});
function FormatControls(){
  const blocked=()=>busy()||chosenStyle()!==undefined||!formatEditable()||!insertable()&&textChanged();
  const selectedAlignment=()=>formatDraft().horizontalAlignment??selectedFormat()?.horizontalAlignment;
  const pickerColor=()=>picker()&&parseHex(colorValue(picker()!))||[255,255,255] as [number,number,number];
  const hsv=createMemo(()=>rgbToHsv(pickerColor()));
  function setColor(color:Hsv){const key=picker();if(key)setFormat(key,toHex(hsvToRgb(color)));}
  return <div class="format-controls">
    <div class="format-row"><span>{t("Выравнивание","Alignment")}</span><div class="alignment-buttons">
      <For each={["Left","Center","Right"] as const}>{align=><button type="button" class={"align-icon"+(selectedAlignment()===align?" active":"")} title={align==="Left"?t("По левому краю","Align left"):align==="Center"?t("По центру","Align center"):t("По правому краю","Align right")} aria-label={align==="Left"?t("По левому краю","Align left"):align==="Center"?t("По центру","Align center"):t("По правому краю","Align right")} aria-pressed={selectedAlignment()===align?"true":"false"} disabled={blocked()} onClick={()=>setFormat("horizontalAlignment",align)}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><path d={"M2 3h12M"+(align==="Left"?"2":align==="Center"?"5":"8")+" 6h6M2 9h12M"+(align==="Left"?"2":align==="Center"?"5":"8")+" 12h6"}/></svg>
      </button>}</For>
    </div></div>
    <For each={["backColor","textColor"] as const}>{key=><div class="format-row"><span>{key==="backColor"?t("Цвет фона","Fill color"):t("Цвет текста","Text color")}</span><button type="button" class={"color-swatch"+(picker()===key?" active":"")} aria-label={key==="backColor"?t("Выбрать цвет фона","Choose fill color"):t("Выбрать цвет текста","Choose text color")} disabled={blocked()} onClick={()=>setPicker(picker()===key?null:key)}><span style={{background:rgb(colorValue(key))??"transparent"}}/><code>{rgb(colorRecord(key))??(colorRecord(key)==null?t("Авто","Auto"):t("Стиль","Style"))}</code></button></div>}</For>
    <Show when={picker()}>{key=><div class="sheet-color-picker">
      <ColorPalette color={hsv()} disabled={blocked()} onColor={setColor} labels={{plane:t("Насыщенность и яркость","Saturation and value"),planeValue:(s,v)=>t("Насыщенность "+s+"%, яркость "+v+"%","Saturation "+s+"%, value "+v+"%"),hue:t("Цветовой тон","Hue")}}/>
      <label>HEX <input aria-label="HEX" value={toHex(pickerColor())} disabled={blocked()} onChange={e=>{const value=parseHex(e.currentTarget.value);if(value)setFormat(key(),toHex(value));else e.currentTarget.value=toHex(pickerColor());}}/></label>
      <div class="rgb-inputs"><For each={["R","G","B"]}>{(label,index)=><label>{label}<input aria-label={label} type="number" min="0" max="255" value={pickerColor()[index()]} disabled={blocked()} onChange={e=>{const value=Number(e.currentTarget.value);if(Number.isInteger(value)&&value>=0&&value<=255){const next=[...pickerColor()] as [number,number,number];next[index()]=value;setFormat(key(),toHex(next));}else e.currentTarget.value=String(pickerColor()[index()]);}}/></label>}</For></div>
    </div>}</Show>
  </div>;
}
function chooseStyle(index:number){
  const f=geometry()?.format(index);if(!insertable()||busy()||batchDraft()||!f&&index!==0)return;
  const kind=index===0?"styleOnly":f?.fillType==="Parameter"?"parameter":f?.fillType==="Template"?"template":"text";
  setNewKind(kind);setFormatDraft({});setPicker(null);setChosenStyle(index);if(kind!=="parameter")setDetail("");
}
function defineStyles(styles:unknown){if(!state()?.styleWritable||busy()||changed())return;setBusy(true);api.postMessage({type:"defineStyles",snapshot:state()!.snapshot,styles});}
function previewGeometry(request:GeometryRequest){if(!state()?.geometryWritable||busy()||changed())return;setBusy(true);api.postMessage({type:"previewGeometry",snapshot:state()!.snapshot,geometry:request});}
function previewRename(request:LayoutRenameRequest){if(!state()?.renameWritable||busy()||changed()||!refResult()||refResult()?.kind!==request.kind||refResult()?.name!==request.from)return;setBusy(true);api.postMessage({type:"previewRenameLayout",snapshot:state()!.snapshot,rename:request});}
function revealRename(o:RenamedOccurrence){let p:Point|undefined;if(o.kind==="cell"||o.kind==="template")p={row:o.row,column:o.column};else if(o.kind==="drawing"){const d=sheet()?.drawings?.find(d=>d.id===o.drawingId);if(d)p={row:d.beginRow,column:d.beginColumn};}else{const a=sheet()?.areas.find(a=>a.name===pendingRename()?.request.from);if(a)p=geometry()?.areaStart(a,point().row);}
  if(p){setPoint(p);reveal(p);}}
function copyBounds(a:Point,b:Point){const g=geometry(),am=g?.merge(a.row,a.column),bm=g?.merge(b.row,b.column);const r={row:Math.min(am?.row??a.row,bm?.row??b.row),column:Math.min(am?.column??a.column,bm?.column??b.column),endRow:Math.max(am?.endRow??a.row,bm?.endRow??b.row),endColumn:Math.max(am?.endColumn??a.column,bm?.endColumn??b.column)};setCopySource(`${title(r)}:${title({row:r.endRow,column:r.endColumn})}`);}
function openCopy(){if(!state()?.copyWritable||busy()||changed())return;const p=point();setCopyAnchor(p);setCopyDestination("");copyBounds(p,p);setSidebar("copy");}
function extendCopy(row:number,column:number){const initial=sidebar()==="copy"?(copyAnchor()??point()):point();if(sidebar()!=="copy")setCopyDestination("");setCopyAnchor(initial);copyBounds(initial,{row,column});setSidebar("copy");select(row,column);}
function previewCopy(request:CopyRangeRequest){if(!state()?.writable||!state()?.copyWritable||busy()||changed())return;setCopyDestination(title(request.destination));setBusy(true);api.postMessage({type:"previewCopyRange",snapshot:state()!.snapshot,copy:request});}
function previewPaint(request:PaintFormatRequest){if(!state()?.writable||!state()?.paintWritable||busy()||changed())return;setPendingPaint(undefined);setBusy(true);api.postMessage({type:"previewPaintFormat",snapshot:state()!.snapshot,paint:request});}
function openPaint(){if(!state()?.writable||!state()?.paintWritable||busy()||changed())return;setPaintSource(point());setSidebar("paint");}
function previewReplace(request:ReplaceTextRequest){if(!state()?.writable||!state()?.replaceWritable||busy()||changed())return;setPendingReplace(undefined);setBusy(true);api.postMessage({type:"previewReplaceText",snapshot:state()!.snapshot,replace:request});}
function previewRegions(request:RegionsRequest){if(!state()?.regionsWritable||busy()||changed())return;setBusy(true);api.postMessage({type:"previewRegions",snapshot:state()!.snapshot,regions:request});}
function previewDrawings(request:DrawingBookRequest){if(!state()?.drawingsWritable||busy()||changed())return;setBusy(true);api.postMessage({type:"previewDrawings",snapshot:state()!.snapshot,drawings:request});}
function pickPicture(){if(state()?.drawingsWritable&&!busy()&&!changed())api.postMessage({type:"chooseDrawingPicture",snapshot:state()!.snapshot});}
function openReplace(){if(!state()?.writable||!state()?.replaceWritable)return;setSidebar("replace");requestAnimationFrame(()=>document.querySelector<HTMLInputElement>(".replace-query")?.focus());}
function replayHistory(direction:"undo"|"redo"){const current=state();if(!current?.writable||!current.history?.[direction]||changed()||busy())return;setBusy(true);api.postMessage({type:"replayHistory",snapshot:current.snapshot,direction});}
function historyShortcut(e:KeyboardEvent){
  if(e.defaultPrevented||!(e.ctrlKey||e.metaKey)||e.altKey||changed()||busy()||!state()?.history)return;
  const target=e.target;if(target instanceof HTMLElement&&(target.matches("input,textarea,select,[contenteditable=true]")||target.isContentEditable))return;
  const key=e.key.toLowerCase(),direction=key==="z"?(e.shiftKey?"redo":"undo"):key==="y"?"redo":undefined;
  if(direction&&state()?.history?.[direction]){e.preventDefault();replayHistory(direction);}
}
function App(){return <div class="layout-editor" onKeyDown={e=>{historyShortcut(e);if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="h"&&state()?.replaceWritable){e.preventDefault();openReplace();}}}>
  <header class="toolbar">
    <div class="identity"><strong>{name()||t("Табличный макет","Spreadsheet template")}</strong><small>{t("Макет печатной формы","Print form template")}</small></div>
    <Show when={state()?.history}>
      <button type="button" title={t("Отменить последнее изменение (Ctrl+Z)","Undo last change (Ctrl+Z)")} aria-label={t("Отменить изменение","Undo change")} class="icon-button" disabled={busy()||changed()||!state()?.history?.undo} onClick={()=>replayHistory("undo")}><svg viewBox="0 0 16 16" width="16" height="16" stroke="currentColor" stroke-width="1.4" fill="none"><path d="M6 3 2 7l4 4M2 7h8a4 4 0 0 1 0 8"/></svg></button>
      <button type="button" title={t("Повторить изменение (Ctrl+Shift+Z)","Redo change (Ctrl+Shift+Z)")} aria-label={t("Повторить изменение","Redo change")} class="icon-button" disabled={busy()||changed()||!state()?.history?.redo} onClick={()=>replayHistory("redo")}><svg viewBox="0 0 16 16" width="16" height="16" stroke="currentColor" stroke-width="1.4" fill="none"><path d="m10 3 4 4-4 4M14 7H6a4 4 0 0 0 0 8"/></svg></button>
    </Show>
    <button type="button" title={t("Обновить макет","Refresh template")} aria-label={t("Обновить макет","Refresh template")} class="icon-button" disabled={busy()||changed()} onClick={()=>api.postMessage({type:"refresh"})}>↻</button>
    <Show when={diagnosticsEnabled()}><button type="button" class={"icon-button"+(sidebar()==="diagnostics"?" active":"")} title={t("Проверить макет","Validate template")} aria-label={t("Проверить макет","Validate template")} disabled={busy()||diagBusy()} onClick={()=>validateLayout()}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><circle cx="8" cy="8" r="6"/><path d="m4.5 8 2.5 2.5 4.5-5"/></svg></button></Show>
    <button type="button" class="icon-button fit-width" title={t("По ширине макета","Fit template width")} aria-label={t("По ширине макета","Fit template width")} onClick={()=>{const g=geometry();if(g&&g.maxWidth)setZoom(Math.max(50,Math.min(200,Math.floor((scroll().w-LABEL)/g.maxWidth*zoom()))));}}>↔</button>
    <button type="button" class={"icon-button"+(showGrid()?" pressed":"")} title={t("Линии сетки","Gridlines")} aria-label={t("Линии сетки","Gridlines")} aria-pressed={showGrid()?"true":"false"} onClick={()=>setShowGrid(!showGrid())}>#</button>
    <button type="button" class={"icon-button"+(showDrawings()?" pressed":"")} title={t("Рисунки","Drawings")} aria-label={t("Рисунки","Drawings")} aria-pressed={showDrawings()?"true":"false"} onClick={()=>setShowDrawings(!showDrawings())}>▧</button>
    <Show when={state()?.insertWritable}><button type="button" class="icon-button" title={t("Вставить из буфера","Paste from clipboard")} aria-label={t("Вставить из буфера","Paste from clipboard")} disabled={!canPaste()} onClick={pasteClipboard}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><path d="M5 3H3v12h10V3h-2M5 1h6v4H5zM5 8h6M5 11h6"/></svg></button></Show>
    <label class="driver" title={t("Язык текста","Text language")}><span>{t("Язык","Language")}</span><select value={locale()} disabled={changed()} onChange={e=>{setLocale(e.currentTarget.value);setMatchIndex(-1);if(!pendingReplace()?.plan.changed)setPendingReplace(undefined);}}><For each={sheet()?.languages??[]} >{l=><option value={l}>{l.toUpperCase()}</option>}</For></select></label>
    <label class="driver zoom"><button type="button" title={t("Уменьшить","Zoom out")} disabled={zoom()<=50} onClick={()=>setZoom(Math.max(50,zoom()-10))}>−</button><span>{zoom()}%</span><button type="button" title={t("Увеличить","Zoom in")} disabled={zoom()>=200} onClick={()=>setZoom(Math.min(200,zoom()+10))}>+</button></label>
    <div class="search"><input aria-label={t("Поиск по содержимому","Search content")} placeholder={t("Найти в макете…","Find in template…")} value={search()} onInput={e=>{setSearch(e.currentTarget.value);setMatchIndex(-1);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();find(e.shiftKey?-1:1);}}}/><span>{matches().length?matches().length:""}</span><button type="button" title={t("Следующее совпадение","Next match")} disabled={!matches().length} onClick={()=>find(1)}>↓</button></div>
    <Show when={state()?.copyWritable}><button type="button" class={"icon-button"+(sidebar()==="copy"?" pressed":"")} title={t("Копировать диапазон внутри макета (Ctrl+C)","Copy range in template (Ctrl+C)")} aria-label={t("Копировать диапазон","Copy range")} disabled={busy()||changed()} onClick={openCopy}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2" width="9" height="9" rx="1"/><path d="M5 12v2h9V5h-2M5 5h3v3H5z"/></svg></button></Show>
    <Show when={state()?.paintWritable}><button type="button" class={"icon-button"+(sidebar()==="paint"?" pressed":"")} title={t("Кисть оформления","Format painter")} aria-label={t("Кисть оформления","Format painter")} disabled={busy()||changed()} onClick={openPaint}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 2h10v4H2zM12 4h2v4H8v2M7 10h3v5H7z"/></svg></button></Show>
    <Show when={state()?.replaceWritable}><button type="button" class={"icon-button"+(sidebar()==="replace"?" pressed":"")} title={t("Найти и заменить","Find and replace")} aria-label={t("Найти и заменить","Find and replace")} onClick={openReplace}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.3"><path d="M2 4h11l-3-3M13 4l-3 3M14 12H3l3-3M3 12l3 3"/></svg></button></Show>
  </header>
  <Show when={state()} fallback={<div class="empty" role="status">{notices[notice()]?.[language()==="ru-RU"?0:1]??notices.failed![0]}<button type="button" disabled={busy()} onClick={()=>api.postMessage({type:"refresh"})}>{t("Повторить","Retry")}</button></div>}>
    <div class="formula-bar"><input class="address address-input" aria-label={t("Перейти к ячейке","Go to cell")} disabled={busy()||changed()} value={addressInput()||title(point())} onInput={e=>setAddressInput(e.currentTarget.value)} onFocus={e=>e.currentTarget.select()} onBlur={()=>setAddressInput("")} onKeyDown={e=>{if(e.key==="Enter"){const m=/^R(\d+)C(\d+)$/i.exec(e.currentTarget.value);if(m){select(Number(m[1])-1,Number(m[2])-1,true);setAddressInput("");viewport?.focus();}e.preventDefault();}}}/>
      <Show when={insertable()} fallback={<span class="type-tag">{selected()?.parameter?t("Параметр","Parameter"):editable()?t("Текст","Text"):t("Только чтение","Read-only")}</span>}>
        <select class="type-select" aria-label={t("Заполнение ячейки","Cell fill type")} disabled={busy()||!!batchDraft()||chosenStyle()!==undefined} value={newKind()} onChange={e=>{const kind=e.currentTarget.value as NewContent["kind"];setNewKind(kind);if(kind==="styleOnly")setDraft(null);if(kind!=="parameter")setDetail("");}}>
          <option value="text">{t("Текст","Text")}</option><option value="parameter">{t("Параметр","Parameter")}</option><option value="template">{t("Шаблон","Template")}</option><option value="styleOnly">{t("Без текста","Style only")}</option>
        </select>
      </Show>
      <textarea ref={el=>formula=el} rows="1" aria-label={t("Содержимое ячейки","Cell contents")} disabled={busy()} readonly={!editable()||!insertable()&&formatChanged()} value={draft()??selectedText()} onInput={e=>{setRangeInput("");setDraft(e.currentTarget.value);}}
        onKeyDown={e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey||insertable()&&!e.altKey&&!e.shiftKey)){e.preventDefault();if(insertable()&&canApply())setMoveAfter({row:point().row+1,column:point().column});apply();}else if(e.key==="Tab"&&insertable()&&canApply()){e.preventDefault();setMoveAfter({row:point().row,column:point().column+(e.shiftKey?-1:1)});apply();}else if(e.key==="Escape")cancel();}}/>
    </div>
    <div class={"body"+(sidebar()==="styles"||sidebar()==="geometry"||sidebar()==="drawings"?" styles-open":"")}>
      <div class="viewport" ref={attachViewport} tabindex={0} onScroll={scrolled} onKeyDown={gridKeys} onPaste={paste} role="grid" aria-rowcount={sheet()?.rowCount} aria-colcount={sheet()?.columnCount} aria-label={t("Макет печатной формы","Print template grid")}>
        <Show when={geometry()}>{g=><div class={"sheet"+(showGrid()?"":" no-grid")} style={{width:px(LABEL+g().maxWidth),height:px(HEADER+(g().rowOffsets.at(-1)??0))}}>
          <div class="column-head" style={{top:px(scroll().y),width:px(g().maxWidth+LABEL)}}><For each={visibleCols(point().row)}>{column=><div class={"column-label"+(column===point().column?" active":"")} style={{left:px(LABEL+g().forRow(point().row)[column]!),width:px(g().forRow(point().row)[column+1]!-g().forRow(point().row)[column]!)}}>{column+1}</div>}</For></div>
          <div class="corner" style={{left:px(scroll().x),top:px(scroll().y)}}>R/C</div>
          <For each={visibleRows()}>{row=><><div class={"row-label"+(row===point().row?" active":"")} style={{left:px(scroll().x),top:px(HEADER+g().rowOffsets[row]!),height:px(g().rowOffsets[row+1]!-g().rowOffsets[row]!)}}>{row+1}</div><For each={visibleCols(row)}>{column=><Show when={!g().merge(row,column)}>{cellElement(row,column)}</Show>}</For></>}</For>
          <For each={visibleMerges()}>{merge=>cellElement(merge.row,merge.column,merge)}</For>
          <div class="drawing-layer"><For each={visibleDrawings()}>{item=>drawingElement(item.d)}</For></div>
        </div>}</Show>
      </div>
      <aside class="sidebar">
        <nav><button type="button" class={sidebar()==="areas"?"active":""} onClick={()=>setSidebar("areas")}>{t("Области","Areas")} <span>{projectedSheet()?.areas.length??0}</span></button><button type="button" class={sidebar()==="parameters"?"active":""} onClick={()=>setSidebar("parameters")}>{t("Параметры","Parameters")} <span>{params().length}</span></button><Show when={state()?.styleWritable}><button type="button" class={sidebar()==="styles"?"active":""} onClick={()=>setSidebar("styles")}>{t("Стили","Styles")}</button></Show><Show when={state()?.geometryWritable}><button type="button" class={sidebar()==="geometry"?"active":""} onClick={()=>setSidebar("geometry")}>{t("Размеры","Geometry")}</button></Show><Show when={state()?.drawingsWritable}><button type="button" class={sidebar()==="drawings"?"active":""} onClick={()=>setSidebar("drawings")}>{t("Рисунки","Drawings")} <span>{projectedSheet()?.drawingCount??0}</span></button></Show><Show when={referencesEnabled()}><button type="button" class={sidebar()==="references"?"active":""} onClick={()=>setSidebar("references")}>{t("Связи BSL","BSL links")}</button></Show></nav>
        <div class="side-list"><Show when={sidebar()==="copy"&&sheet()} fallback={<Show when={sidebar()==="paint"&&sheet()} fallback={<Show when={sidebar()==="replace"&&sheet()} fallback={<Show when={sidebar()==="diagnostics"&&sheet()} fallback={<Show when={sidebar()==="references"&&sheet()} fallback={<Show when={sidebar()==="drawings"&&sheet()} fallback={<Show when={sidebar()==="geometry"&&sheet()} fallback={<Show when={sidebar()==="styles"&&sheet()} fallback={<Show when={sidebar()==="areas"} fallback={<For each={params()}>{([label,places])=><><div class="reference-row"><button class="side-row" type="button" title={label} onClick={()=>{const p=places[0];if(p)select(p.row,p.column,true);if(places.length>1)setExpandedParameter(expandedParameter()===label?undefined:label);}}><span class="parameter-dot">{places.length>1?(expandedParameter()===label?"▾":"▸"):"ƒ"}</span><span>{label}</span><small>{places.length>1?places.length:title(places[0]!)}</small></button><Show when={referencesEnabled()}><button class="reference-shortcut" title={t("Найти в BSL","Find in BSL")} aria-label={t("Найти в BSL: ","Find in BSL: ")+label} onClick={()=>referenceParameter(label)}>↗</button></Show></div><Show when={expandedParameter()===label&&places.length>1}><For each={places}>{p=><button class="side-row parameter-location" type="button" onClick={()=>select(p.row,p.column,true)}><span>↳</span><span>{title(p)}</span></button>}</For></Show></>}</For>}><Show when={state()?.regionsWritable&&sheet()}><RegionsPane layout={sheet()!} row={point().row} column={point().column} ru={language()==="ru-RU"} disabled={busy()||changed()||!state()?.regionsWritable} plan={pendingRegions()?.plan} preview={previewRegions}/></Show><For each={projectedSheet()?.areas??[]}>{area=><div class="reference-row"><button class="side-row" type="button" onClick={()=>{const p=geometry()?.areaStart(area,point().row);if(p)select(p.row,p.column,true);}}><span class="area-dot">▦</span><span>{area.name}</span><small>{area.beginRow>=0?`R${area.beginRow+1}–${area.endRow+1}`:`C${area.beginColumn+1}–${area.endColumn+1}`}</small></button><Show when={referencesEnabled()}><button class="reference-shortcut" title={t("Найти в BSL","Find in BSL")} aria-label={t("Найти в BSL: ","Find in BSL: ")+area.name} onClick={()=>searchReferences({kind:"area",name:area.name})}>↗</button></Show></div>}</For></Show>}><StyleBook layout={sheet()!} ru={language()==="ru-RU"} disabled={busy()||changed()||!state()?.styleWritable} canChoose={insertable()} chosen={chosenStyle()} define={defineStyles} choose={chooseStyle}/></Show>}><GeometryPane layout={sheet()!} row={point().row} column={point().column} ru={language()==="ru-RU"} disabled={busy()||changed()||!state()?.geometryWritable} plan={pendingGeometry()?.plan} preview={previewGeometry}/></Show>}><DrawingsPane layout={sheet()!} row={point().row} column={point().column} ru={language()==="ru-RU"} disabled={busy()||changed()||!state()?.drawingsWritable} plan={pendingDrawings()?.plan} picture={pickedPicture()} pick={pickPicture} preview={previewDrawings} reveal={(r,c)=>select(r,c,true)}/></Show>}><ReferencesPane layout={sheet()!} ru={language()==="ru-RU"} selected={refQuery()} result={refResult()} busy={refBusy()} error={refError()} select={chooseReference} find={searchReferences} open={index=>api.postMessage({type:"openReference",snapshot:state()?.snapshot,index})} renameEnabled={!!state()?.renameWritable} renameDisabled={busy()||changed()||!state()?.renameWritable} renameRequest={pendingRename()?.request} renamePlan={pendingRename()?.plan} renamePreview={previewRename} renameReveal={revealRename}/></Show>}><DiagnosticsPane ru={language()==="ru-RU"} result={diagResult()} busy={diagBusy()} failed={diagFailed()} find={validateLayout} reveal={revealDiagnostic}/></Show>}><ReplacePane ru={language()==="ru-RU"} language={locale()} initialQuery={search()} disabled={busy()||changed()||!state()?.writable||!state()?.replaceWritable} plan={pendingReplace()?.plan} reviewed={pendingReplace()?.request} clearPreview={()=>{if(!pendingReplace()?.plan.changed)setPendingReplace(undefined);}} preview={previewReplace} current={point()} reveal={(row,column)=>{setPoint({row,column});reveal({row,column});}}/></Show>}><PaintPane ru={language()==="ru-RU"} source={paintSource()} current={point()} disabled={busy()||changed()||!state()?.paintWritable} reviewed={pendingPaint()?.request} plan={pendingPaint()?.plan} clear={()=>{if(!pendingRename()?.plan.changed&&!pendingPaint()?.plan.changed)setPendingPaint(undefined);}} preview={previewPaint} reveal={(row,column)=>{setPoint({row,column});reveal({row,column});}}/></Show>}><CopyPane ru={language()==="ru-RU"} source={copySource()} setSource={setCopySource} destination={copyDestination()} setDestination={setCopyDestination} current={point()} disabled={busy()||changed()||!state()?.copyWritable} plan={pendingCopy()?.plan} reviewed={pendingCopy()?.request} preview={previewCopy} reveal={p=>{setPoint(p);reveal(p);}}/></Show></div>
        <Show when={sidebar()!=="replace"&&sidebar()!=="paint"&&sidebar()!=="references"}><div class="cell-info"><strong>{t("Свойства ячейки","Cell properties")}</strong><dl><dt>{t("Адрес","Address")}</dt><dd>{title(point())}</dd><dt>{t("Формат","Format")}</dt><dd>{chosenStyle()??selected()?.format??"—"}</dd><dt>{t("Набор колонок","Column layout")}</dt><dd>{geometry()?.rows.get(point().row)?.columnsId?t("Отдельный","Separate"):t("Основной","Main")}</dd><Show when={selected()?.detailParameter}><dt>{t("Расшифровка","Detail parameter")}</dt><dd title={selected()?.detailParameter??""}>{selected()?.detailParameter}</dd></Show></dl><Show when={insertable()&&newKind()==="parameter"&&!batchDraft()}><label class="detail-field">{t("Расшифровка","Detail parameter")}<input aria-label={t("Расшифровка","Detail parameter")} disabled={busy()} value={detail()} onInput={e=>setDetail(e.currentTarget.value)}/></label></Show><Show when={chosenStyle()!==undefined&&(newKind()==="text"||newKind()==="styleOnly")&&!textChanged()}><label class="detail-field">{t("Применить к диапазонам","Apply to ranges")}<input placeholder="R1C1:R3C3; R8C2" aria-label={t("Диапазоны ячеек","Cell ranges")} value={rangeInput()} onInput={e=>setRangeInput(e.currentTarget.value)}/><small>{styleBatch()?styleBatch()!.length+" "+t("ячеек","cells"):rangeInput()?t("Проверьте диапазон и свободные ячейки","Check range and empty cells"):""}</small></label></Show><Show when={state()?.formatWritable||insertable()}><FormatControls/></Show><Show when={!!sheet()?.drawingCount}><small>{t("Рисунки:","Drawings:")} {sheet()?.drawings?.length??0}/{sheet()?.drawingCount}. {t("Пустые и ссылочные изображения показаны рамкой.","Empty and referenced pictures are shown as placeholders.")}</small></Show></div></Show>
      </aside>
    </div>
    <footer><div class="status" role="status"><Show when={busy()}><span class="spinner"/></Show>{notices[notice()]?.[language()==="ru-RU"?0:1]??""}<Show when={batchDraft()}><span class="batch-count">{batchDraft()!.length} {t("ячеек","cells")}</span></Show><span>{sheet()?.rowCount??0} × {sheet()?.columnCount??0} · {t("Схема макета, не результат печати","Template, not a generated print result")}</span></div>
      <button class="secondary" disabled={!changed()||busy()} onClick={cancel}>{t("Отмена","Cancel")}</button><button class="primary" disabled={!canApply()} onClick={apply}>{t("Применить","Apply")}</button>
    </footer>
  </Show>
</div>}
const root=document.getElementById("root");if(root)render(()=> document.body.dataset.mode==="comparison"?<ComparisonApp post={message=>api.postMessage(message)}/>:<App/>,root);api.postMessage({type:"ready"});
