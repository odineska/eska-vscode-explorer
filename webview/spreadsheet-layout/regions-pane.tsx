import {createSignal,createMemo,For,Show} from "solid-js";
import type {Layout} from "../../src/spreadsheet-layout-model";
import {isRegionsRequest,rectangleAddress,type RegionsRequest,type RegionsPlan,type RegionArea} from "../../src/spreadsheet-regions-model";
type Props={layout:Layout;row:number;column:number;ru:boolean;disabled:boolean;plan:RegionsPlan|undefined;preview:(request:RegionsRequest)=>void};
export function RegionsPane(p:Props){
 const t=(ru:string,en:string)=>p.ru?ru:en;
 const [mode,setMode]=createSignal<"none"|"area"|"merge"|"unmerge"|"remove">("none");
 const [areaName,setAreaName]=createSignal(""),[kind,setKind]=createSignal<RegionArea["kind"]>("Rows");
 const [range,setRange]=createSignal(""),[scope,setScope]=createSignal("main"),[remove,setRemove]=createSignal(""),[unmerge,setUnmerge]=createSignal("");
 const scopes=createMemo(()=>p.layout.columnSets.flatMap((s,i)=>s.id?[{id:s.id,title:t("Набор ","Layout ")+i}]:[]));
 const mergeChoices=createMemo(()=>p.layout.merges.filter(m=>m.columnsId==null).map((m,i)=>({id:String(i),rect:m,title:`R${m.row+1}C${m.column+1}:R${m.endRow+1}C${m.endColumn+1}`})));
 const current=()=>`R${p.row+1}C${p.column+1}`;
 const defaultRange=()=>mode()==="merge"||kind()==="Rectangle"?current()+`:R${p.row+1}C${p.column+2}`:kind()==="Rows"?`R${p.row+1}`:`C${p.column+1}`;
 const req=createMemo<RegionsRequest|undefined>(()=>{
   let result:RegionsRequest={areas:[],merges:[],removeAreas:[],unmerge:[]};
   if(mode()==="merge"){const r=rectangleAddress(range()||defaultRange());if(!r)return undefined;result.merges=[r];}
   else if(mode()==="unmerge"){const r=mergeChoices().find(m=>m.id===unmerge())?.rect;if(!r)return undefined;const {row,column,endRow,endColumn}=r;result.unmerge=[{row,column,endRow,endColumn}];}
   else if(mode()==="remove"){if(!remove())return undefined;result.removeAreas=[remove()];}
   else if(mode()==="area"){
     let beginRow=-1,endRow=-1,beginColumn=-1,endColumn=-1;
     if(kind()==="Rectangle"){
       const r=rectangleAddress(range()||defaultRange(),true);if(!r)return undefined;
       ({row:beginRow,endRow,column:beginColumn,endColumn}=r);
     }else{
       const axis=kind()==="Rows"?"R":"C",m=new RegExp(`^${axis}(\\d+)(?::${axis}(\\d+))?$`,"i").exec((range()||defaultRange()).trim());
       if(!m)return undefined;const start=Number(m[1])-1,end=m[2]?Number(m[2])-1:start;
       if(!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end>=(axis==="R"?p.layout.rowCount:4096))return undefined;
       if(axis==="R"){beginRow=start;endRow=end;}else{beginColumn=start;endColumn=end;}
     }
     const id=scope()==="current"?p.layout.rows.find(r=>r.index===p.row)?.columnsId:scope()==="main"?null:scope();
     result.areas=[{name:areaName(),kind:kind(),beginRow,endRow,beginColumn,endColumn,...(id?{columnsId:id}:{})}];
   }else return undefined;
   return isRegionsRequest(result)?result:undefined;
 });
 function open(m:"area"|"merge"|"unmerge"|"remove"){
   if(mode()===m){setMode("none");return;}
   setMode(m);setRange("");setAreaName("");setRemove("");setUnmerge("");
   if(m==="area"){setKind("Rows");setScope("main");}
 }
 return <div class="style-book regions-pane">
   <div class="style-book-tools region-actions">
     <button type="button" class={mode()==="area"?"active":""} aria-label={t("Создать область","Add named area")} title={t("Создать область","Add named area")} disabled={p.disabled} onClick={()=>open("area")}>+ {t("Область","Area")}</button>
     <button type="button" class={mode()==="merge"?"active":""} aria-label={t("Объединить ячейки","Merge cells")} title={t("Объединить ячейки","Merge cells")} disabled={p.disabled} onClick={()=>open("merge")}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><rect x="1.5" y="3" width="13" height="10"/><path d="M4 8h8M4 8l2-2M4 8l2 2M12 8l-2-2M12 8l-2 2"/></svg></button>
     <button type="button" class={mode()==="unmerge"?"active":""} aria-label={t("Разъединить ячейки","Unmerge cells")} title={t("Разъединить ячейки","Unmerge cells")} disabled={p.disabled||!mergeChoices().length} onClick={()=>open("unmerge")}><svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor"><rect x="1.5" y="3" width="13" height="10"/><path d="M8 3v10M3 8h4M9 8h4M3 6l-1 2 1 2M13 6l1 2-1 2"/></svg></button>
     <button type="button" class={mode()==="remove"?"active":""} aria-label={t("Удалить область","Remove named area")} title={t("Удалить область","Remove named area")} disabled={p.disabled||!p.layout.areas.length} onClick={()=>open("remove")}>−</button>
   </div>
   <Show when={mode()==="area"}>
     <label>{t("Имя области","Area name")}<input disabled={p.disabled} value={areaName()} onInput={e=>setAreaName(e.currentTarget.value)}/></label>
     <label>{t("Тип","Kind")}<select disabled={p.disabled} value={kind()} onChange={e=>{setKind(e.currentTarget.value as RegionArea["kind"]);setRange("");}}><option value="Rows">{t("Строки","Rows")}</option><option value="Columns">{t("Колонки","Columns")}</option><option value="Rectangle">{t("Прямоугольник","Rectangle")}</option></select></label>
     <label>{t("Набор колонок","Column layout")}<select disabled={p.disabled} value={scope()} onChange={e=>setScope(e.currentTarget.value)}><option value="main">{t("Без привязки","Unscoped")}</option><option value="current">{t("Текущий","Current")}</option><For each={scopes()}>{v=><option value={v.id}>{v.title}</option>}</For></select></label>
   </Show>
   <Show when={mode()==="area"||mode()==="merge"}><label>{t("Диапазон","Range")}<input aria-label={t("Диапазон области","Region range")} placeholder={defaultRange()} value={range()} disabled={p.disabled} onInput={e=>setRange(e.currentTarget.value)}/></label></Show>
   <Show when={mode()==="unmerge"}><label>{t("Объединение","Merge")}<select disabled={p.disabled} value={unmerge()} onChange={e=>setUnmerge(e.currentTarget.value)}><option value="">—</option><For each={mergeChoices()}>{m=><option value={m.id}>{m.title}</option>}</For></select></label></Show>
   <Show when={mode()==="remove"}><label>{t("Область","Area")}<select disabled={p.disabled} value={remove()} onChange={e=>setRemove(e.currentTarget.value)}><option value="">—</option><For each={p.layout.areas}>{a=><option value={a.name}>{a.name}</option>}</For></select></label><small>{t("Удаляется только имя области, содержимое сохраняется.","Only the named area is removed, contents stay intact.")}</small></Show>
   <Show when={mode()!=="none"}><button class="primary" disabled={p.disabled||!req()} onClick={()=>p.preview(req()!)}>{t("Предпросмотр","Preview")}</button></Show>
   <Show when={p.plan}><div class="geometry-summary" role="status">{t("Области: ","Areas: ")}+{p.plan!.addedAreas}/−{p.plan!.removedAreas}; {t("объединения: ","merges: ")}+{p.plan!.merged}/−{p.plan!.unmerged}. {t("Проверьте и примените.","Review and apply.")}</div></Show>
 </div>;
}
