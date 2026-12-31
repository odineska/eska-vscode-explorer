import { createSignal, createMemo, For, Show } from "solid-js";
import { render, type JSX } from "@solidjs/web";
import { type Cell, type Layout, type Merge, SheetGeometry, cellText, offsetIndex } from "../../src/spreadsheet-layout-model";
import "./style.css";

declare function acquireVsCodeApi(): {postMessage(message:unknown):void};
const api=acquireVsCodeApi();
type State={snapshot:string;writable:boolean;layout:Layout};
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
const [scroll,setScroll]=createSignal({x:0,y:0,w:900,h:600});
const [search,setSearch]=createSignal("");
const [matchIndex,setMatchIndex]=createSignal(0);
const [sidebar,setSidebar]=createSignal<"areas"|"parameters">("areas");
const t=(ru:string,en:string)=>language()==="ru-RU"?ru:en;
const sheet=createMemo(()=>state()?.layout);
const geometry=createMemo(()=>{const m=sheet();return m?new SheetGeometry(m,zoom()/100):undefined;});
const selected=createMemo(()=>geometry()?.cell(point().row,point().column));
const selectedText=createMemo(()=>cellText(selected(),locale()));
const editable=createMemo(()=>!!state()?.writable&&!!selected()?.editableLanguages.includes(locale()));
const changed=createMemo(()=>draft()!==null&&draft()!==selectedText());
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
  if(changed()&&(next.row!==point().row||next.column!==point().column)){setNotice("draft");return;}
  setDraft(null);setPoint(next);if(ensure)reveal(next);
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
const params=createMemo(()=>{
  const result=new Map<string,Point>();for(const row of sheet()?.rows??[])for(const cell of row.cells)if(cell.parameter&&!result.has(cell.parameter))result.set(cell.parameter,{row:row.index,column:cell.column});
  return [...result].sort(([a],[b])=>a.localeCompare(b));
});
const matches=createMemo(()=>{
  const q=search().trim().toLocaleLowerCase();if(!q)return [];
  const result:Point[]=[];for(const row of sheet()?.rows??[])for(const cell of row.cells)if(cellText(cell,locale()).toLocaleLowerCase().includes(q)){result.push({row:row.index,column:cell.column});if(result.length>=1000)return result;}
  return result;
});
function find(delta:number){const a=matches();if(!a.length||changed())return;const i=(matchIndex()+delta+a.length)%a.length;setMatchIndex(i);const p=a[i]!;select(p.row,p.column,true);}
function title(p:Point){return `R${p.row+1}C${p.column+1}`;}
const rgb=(v:unknown)=>typeof v==="string"&&/^#[a-f0-9]{6}$/i.test(v)?v:undefined;
function colorStyle(g:SheetGeometry,row:number,column:number,cell:Cell|undefined): JSX.CSSProperties {
  const f=g.style(row,column,cell),font=f?.font!==null&&f?.font!==undefined?g.layout.fonts[f.font]:undefined;
  const line=(value:number|null|undefined)=>{
    if(value===undefined||value===null)return undefined;
    const style=g.layout.lines[value];if(!style||style.style==="None"||style.width===0)return undefined;
    const kind=style.style==="Dotted"?"dotted":style.style==="Dashed"?"dashed":style.style==="Double"?"double":"solid";
    const width=Math.max(1,Math.min(8,(style.width??1)*g.zoom));
    return px(width)+" "+kind+" "+(rgb(f?.borderColor)??"#444");
  };
  const decorations=font?.decorations??[];
  return {"background-color":rgb(f?.backColor)??"white",color:rgb(f?.textColor)??"#222",
    "font-family":font?.name?font.name+", Arial, sans-serif":"Arial, sans-serif",
    "font-size":px((font?.height??9)*4/3*g.zoom),"font-weight":decorations.includes("bold")?"700":"400",
    "font-style":decorations.includes("italic")?"italic":"normal","text-decoration":[decorations.includes("underline")?"underline":"",decorations.includes("strikeout")?"line-through":""].join(" ").trim()||"none",
    "justify-content":f?.horizontalAlignment==="Center"?"center":f?.horizontalAlignment==="Right"?"flex-end":"flex-start",
    "align-items":f?.verticalAlignment==="Top"?"flex-start":f?.verticalAlignment==="Bottom"?"flex-end":"center",
    "text-align":f?.horizontalAlignment==="Center"?"center":f?.horizontalAlignment==="Right"?"right":"left",
    "white-space":f?.textPlacement==="Wrap"?"pre-wrap":"pre","padding-left":px(Math.max(2,(f?.indent??0)*2*g.zoom)),
    "border-left":line(f?.leftBorder??f?.border),"border-right":line(f?.rightBorder??f?.border),
    "border-top":line(f?.topBorder??f?.border),"border-bottom":line(f?.bottomBorder??f?.border)};
}
function editFocus(){if(editable()){formula?.focus();formula?.select();}}
function cellElement(row:number,column:number,merge?:Merge){
  const g=()=>geometry()!,cell=()=>g().cell(row,column),endRow=merge?.endRow??row,endCol=merge?.endColumn??column;
  const label=()=>cellText(cell(),locale());
  const style=createMemo(()=>{const sheet=g(),offsets=sheet.forRow(row);return {
    left:px(LABEL+offsets[column]!),top:px(HEADER+sheet.rowOffsets[row]!),width:px(offsets[endCol+1]!-offsets[column]!),height:px(sheet.rowOffsets[endRow+1]!-sheet.rowOffsets[row]!),...colorStyle(sheet,row,column,cell())};});
  return <button type="button" tabindex={-1} class={"sheet-cell"+(cell()?.parameter?" parameter-cell":"")+(point().row===row&&point().column===column?" selected":"")+(merge?" merged":"")}
    data-row={row} data-column={column} title={title({row,column})+" · "+label()} aria-label={title({row,column})+" "+label()}
    style={style()} onClick={()=>{select(row,column);viewport?.focus();}} onDblClick={editFocus}><span>{label()}</span></button>;
}
function gridKeys(e:KeyboardEvent){
  const p=point(),keys:Record<string,[number,number]>={ArrowUp:[-1,0],ArrowDown:[1,0],ArrowLeft:[0,-1],ArrowRight:[0,1],Tab:[0,e.shiftKey?-1:1]};
  if(keys[e.key]){e.preventDefault();const [dy,dx]=keys[e.key]!;const m=geometry()?.merge(p.row,p.column);select(dy>0&&m?m.endRow+1:p.row+dy,dx>0&&m?m.endColumn+1:p.column+dx,true);}
  else if(e.key==="Enter"||e.key==="F2"){e.preventDefault();editFocus();}
  else if(e.key==="Escape"){setDraft(null);setNotice("ready");}
}
function apply(){if(!state()||!editable()||!changed()||busy())return;api.postMessage({type:"apply",snapshot:state()!.snapshot,address:{...point(),language:locale()},text:draft()});setBusy(true);}
function cancel(){setDraft(null);setNotice("ready");viewport?.focus();}
const notices:Record<string,[string,string]>={loading:["Загрузка макета…","Loading template…"],ready:["",""],saved:["Изменение сохранено","Change saved"],draft:["Примените или отмените изменение ячейки","Apply or discard the cell change"],large:["Макет превышает поддерживаемый предел просмотра или содержит неподдерживаемую структуру","Template exceeds the supported view limit or has an unsupported structure"],dirty:["Сохраните открытые исходники макета перед изменением","Save open source files before editing"],readOnly:["Ячейка или исходник доступны только для чтения","Cell or source is read-only"],stale:["Макет изменился. Обновите просмотр перед редактированием","Template changed. Refresh before editing"],failed:["Не удалось прочитать макет","Could not read template"],writeFailed:["Запись не подтверждена. Проверьте макет после обновления","Write not confirmed. Refresh and check template"]};
window.addEventListener("message",event=>{
  const msg=event.data;if(!msg||typeof msg!=="object")return;
  if(typeof msg.name==="string")setName(msg.name);if(msg.language)setLanguage(msg.language);
  if(msg.type==="layout"){const newState=msg.state as State;setState(newState);setDraft(null);setNotice("ready");if(!newState.layout.languages.includes(locale()))setLocale(newState.layout.defaultLanguage??newState.layout.languages[0]??"ru");requestAnimationFrame(updateViewport);}
  else if(msg.type==="busy")setBusy(true);
  else if(msg.type==="idle")setBusy(false);
  else if(msg.type==="saved"){setDraft(null);setNotice("saved");}
  else if(msg.type==="error")setNotice(msg.notice);
});
function App(){return <div class="layout-editor">
  <header class="toolbar">
    <div class="identity"><strong>{name()||t("Табличный макет","Spreadsheet template")}</strong><small>{t("Макет печатной формы","Print form template")}</small></div>
    <button type="button" title={t("Обновить макет","Refresh template")} aria-label={t("Обновить макет","Refresh template")} class="icon-button" disabled={busy()||changed()} onClick={()=>api.postMessage({type:"refresh"})}>↻</button>
    <label class="driver" title={t("Язык текста","Text language")}><span>{t("Язык","Language")}</span><select value={locale()} disabled={changed()} onChange={e=>setLocale(e.currentTarget.value)}><For each={sheet()?.languages??[]} >{l=><option value={l}>{l.toUpperCase()}</option>}</For></select></label>
    <label class="driver zoom"><button type="button" title={t("Уменьшить","Zoom out")} disabled={zoom()<=50} onClick={()=>setZoom(Math.max(50,zoom()-10))}>−</button><span>{zoom()}%</span><button type="button" title={t("Увеличить","Zoom in")} disabled={zoom()>=200} onClick={()=>setZoom(Math.min(200,zoom()+10))}>+</button></label>
    <div class="search"><input aria-label={t("Поиск по содержимому","Search content")} placeholder={t("Найти в макете…","Find in template…")} value={search()} onInput={e=>{setSearch(e.currentTarget.value);setMatchIndex(-1);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();find(e.shiftKey?-1:1);}}}/><span>{matches().length?matches().length:""}</span><button type="button" title={t("Следующее совпадение","Next match")} disabled={!matches().length} onClick={()=>find(1)}>↓</button></div>
  </header>
  <Show when={state()} fallback={<div class="empty" role="status">{notices[notice()]?.[language()==="ru-RU"?0:1]??notices.failed![0]}<button type="button" disabled={busy()} onClick={()=>api.postMessage({type:"refresh"})}>{t("Повторить","Retry")}</button></div>}>
    <div class="formula-bar"><span class="address">{title(point())}</span><span class="type-tag">{selected()?.parameter?t("Параметр","Parameter"):editable()?t("Текст","Text"):t("Только чтение","Read-only")}</span><textarea ref={el=>formula=el} rows="1" aria-label={t("Содержимое ячейки","Cell contents")} disabled={busy()} readonly={!editable()} value={draft()??selectedText()} onInput={e=>setDraft(e.currentTarget.value)} onKeyDown={e=>{if(e.key==="Enter"&&(e.ctrlKey||e.metaKey)){e.preventDefault();apply();}else if(e.key==="Escape")cancel();}}/></div>
    <div class="body">
      <div class="viewport" ref={attachViewport} tabindex={0} onScroll={scrolled} onKeyDown={gridKeys} role="grid" aria-rowcount={sheet()?.rowCount} aria-colcount={sheet()?.columnCount} aria-label={t("Макет печатной формы","Print template grid")}>
        <Show when={geometry()}>{g=><div class="sheet" style={{width:px(LABEL+g().maxWidth),height:px(HEADER+(g().rowOffsets.at(-1)??0))}}>
          <div class="column-head" style={{top:px(scroll().y),width:px(g().maxWidth+LABEL)}}><For each={visibleCols(point().row)}>{column=><div class={"column-label"+(column===point().column?" active":"")} style={{left:px(LABEL+g().forRow(point().row)[column]!),width:px(g().forRow(point().row)[column+1]!-g().forRow(point().row)[column]!)}}>{column+1}</div>}</For></div>
          <div class="corner" style={{left:px(scroll().x),top:px(scroll().y)}}>R/C</div>
          <For each={visibleRows()}>{row=><><div class={"row-label"+(row===point().row?" active":"")} style={{left:px(scroll().x),top:px(HEADER+g().rowOffsets[row]!),height:px(g().rowOffsets[row+1]!-g().rowOffsets[row]!)}}>{row+1}</div><For each={visibleCols(row)}>{column=><Show when={!g().merge(row,column)}>{cellElement(row,column)}</Show>}</For></>}</For>
          <For each={visibleMerges()}>{merge=>cellElement(merge.row,merge.column,merge)}</For>
        </div>}</Show>
      </div>
      <aside class="sidebar">
        <nav><button type="button" class={sidebar()==="areas"?"active":""} onClick={()=>setSidebar("areas")}>{t("Области","Areas")} <span>{sheet()?.areas.length??0}</span></button><button type="button" class={sidebar()==="parameters"?"active":""} onClick={()=>setSidebar("parameters")}>{t("Параметры","Parameters")} <span>{params().length}</span></button></nav>
        <div class="side-list"><Show when={sidebar()==="areas"} fallback={<For each={params()}>{([label,p])=><button class="side-row" type="button" onClick={()=>select(p.row,p.column,true)}><span class="parameter-dot">ƒ</span><span>{label}</span><small>{title(p)}</small></button>}</For>}><For each={sheet()?.areas??[]}>{area=><button class="side-row" type="button" onClick={()=>{const p=geometry()?.areaStart(area,point().row);if(p)select(p.row,p.column,true);}}><span class="area-dot">▦</span><span>{area.name}</span><small>{area.beginRow>=0?`R${area.beginRow+1}–${area.endRow+1}`:`C${area.beginColumn+1}–${area.endColumn+1}`}</small></button>}</For></Show></div>
        <div class="cell-info"><strong>{t("Свойства ячейки","Cell properties")}</strong><dl><dt>{t("Адрес","Address")}</dt><dd>{title(point())}</dd><dt>{t("Формат","Format")}</dt><dd>{selected()?.format??"—"}</dd><dt>{t("Набор колонок","Column layout")}</dt><dd>{geometry()?.rows.get(point().row)?.columnsId?t("Отдельный","Separate"):t("Основной","Main")}</dd></dl><Show when={!!((sheet()?.drawingCount??0)+(sheet()?.pictureCount??0))}><small>{t("Рисунки и изображения пока не отрисовываются.","Drawings and images are not rendered yet.")}</small></Show></div>
      </aside>
    </div>
    <footer><div class="status" role="status"><Show when={busy()}><span class="spinner"/></Show>{notices[notice()]?.[language()==="ru-RU"?0:1]??""}<span>{sheet()?.rowCount??0} × {sheet()?.columnCount??0} · {t("Схема макета, не результат печати","Template, not a generated print result")}</span></div>
      <button class="secondary" disabled={!changed()||busy()} onClick={cancel}>{t("Отмена","Cancel")}</button><button class="primary" disabled={!changed()||!editable()||busy()} onClick={apply}>{t("Применить","Apply")}</button>
    </footer>
  </Show>
</div>}
const root=document.getElementById("root");if(root)render(()=> <App/>,root);api.postMessage({type:"ready"});
