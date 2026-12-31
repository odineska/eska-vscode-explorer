import {createSignal,createMemo,For,Show} from "solid-js";
import type {Layout} from "../../src/spreadsheet-layout-model";
import {axisRange,isGeometryRequest,type GeometryRequest,type GeometryPlan} from "../../src/spreadsheet-geometry-model";
type Props={layout:Layout;row:number;column:number;ru:boolean;disabled:boolean;plan:GeometryPlan|undefined;preview:(request:GeometryRequest)=>void};
export function GeometryPane(p:Props){
  const t=(ru:string,en:string)=>p.ru?ru:en;
  const [mode,setMode]=createSignal<"columns"|"rows"|"band"|"default">("columns");
  const [set,setSet]=createSignal<string>("current");
  const [bandTarget,setBandTarget]=createSignal<string>("create");
  const [address,setAddress]=createSignal(""),[format,setFormat]=createSignal(""),[size,setSize]=createSignal("8");
  const scopes=createMemo(()=>p.layout.columnSets.map((s,i)=>({value:s.id??"main",label:s.id?t("Набор ","Layout ")+i+` (${s.size})`:t("Основной","Main")+` (${s.size})`})));
  const current=()=>p.layout.rows.find(r=>r.index===p.row)?.columnsId??"main";
  const scope=()=>set()==="current"?current():set();
  const formats=createMemo(()=>p.layout.formats.flatMap((f,i)=>{
    if(f.fillType!=null&&f.fillType!=="Text")return [];
    if(mode()==="columns"&&f.width==null)return [];
    if(mode()==="rows"&&f.height==null&&f.hidden==null)return [];
    return [{value:String(i+1),label:`#${i+1}`+(f.width!=null?` · ↔ ${f.width}`:"")+(f.height!=null?` · ↕ ${f.height}`:"")+(f.hidden?t(" · Скрыт"," · Hidden"):"")}];
  }));
  const selection=createMemo(()=>mode()==="columns"?axisRange(address()||`C${p.column+1}`,"C",4096,4096):axisRange(address()||`R${p.row+1}`,"R",p.layout.rowCount,512));
  const req=createMemo<GeometryRequest|undefined>(()=>{
    const chosen=format()===""||format()==="record"?undefined:Number(format()),target=scope()==="main"?"main" as const:{existing:scope()};
    const indexes=selection();let value:GeometryRequest={columnSets:[],rows:[]};
    if(mode()==="columns"&&chosen!==undefined&&indexes)value.columnSets=[{target,columns:indexes.map(index=>({index,formatIndex:chosen}))}];
    else if(mode()==="rows"&&indexes&&(chosen!==undefined||format()==="record"))value.rows=indexes.map(row=>chosen===undefined?{row}:{row,formatIndex:chosen});
    else if(mode()==="band"&&indexes){
      if(bandTarget()==="create"){
        const n=Number(size());if(!Number.isInteger(n)||n<1||n>4096)return undefined;
        value.columnSets=[{target:{create:"layout"},size:n,columns:[]}];value.rows=indexes.map(row=>({row,scope:{key:"layout"}}));
      }else{
        const scope=bandTarget()==="main"?"main" as const:{existing:bandTarget()};
        value.rows=indexes.map(row=>({row,scope}));
      }
    }else if(mode()==="default"&&chosen!==undefined)value.defaultFormat=chosen;
    else return undefined;
    return isGeometryRequest(value)?value:undefined;
  });
  function open(next:"columns"|"rows"|"band"|"default"){setMode(next);setAddress("");setFormat("");if(next==="band"){setBandTarget("create");setSize(String(p.layout.columnSets.find(s=>(s.id??"main")===current())?.size??8));}}
  return <div class="style-book geometry-pane">
    <div class="style-book-tools"><For each={["columns","rows","band","default"] as const}>{m=><button disabled={p.disabled} class={mode()===m?"active":""} onClick={()=>open(m)}>{m==="columns"?t("Колонки","Columns"):m==="rows"?t("Строки","Rows"):m==="band"?t("+ Набор","+ Layout"):t("Общий формат","Default")}</button>}</For></div>
    <Show when={mode()==="columns"}><label>{t("Набор колонок","Column layout")}<select disabled={p.disabled} value={set()} onChange={e=>setSet(e.currentTarget.value)}><option value="current">{t("Текущий","Current")}</option><For each={scopes()}>{s=><option value={s.value}>{s.label}</option>}</For></select></label></Show>
    <Show when={mode()!=="default"}><label>{mode()==="columns"?t("Колонки","Columns"):t("Строки","Rows")}<input aria-label={mode()==="columns"?t("Диапазоны колонок","Column ranges"):t("Диапазоны строк","Row ranges")} disabled={p.disabled} placeholder={mode()==="columns"?`C${p.column+1}`:`R${p.row+1}`} value={address()} onInput={e=>setAddress(e.currentTarget.value)}/></label><small>{selection()?.length??0} {mode()==="columns"?t("колонок","columns"):t("строк","rows")}</small></Show>
    <Show when={mode()==="band"} fallback={<label>{t("Формат","Format")}<select disabled={p.disabled} value={format()} onChange={e=>setFormat(e.currentTarget.value)}><option value="">{t("Выберите…","Choose…")}</option><Show when={mode()==="rows"}><option value="record">{t("Только создать строку","Create row only")}</option></Show><Show when={mode()==="columns"||mode()==="rows"}><option value="0">{t("Без формата","No format")}</option></Show><For each={formats()}>{f=><option value={f.value}>{f.label}</option>}</For></select></label>}><label>{t("Набор строк","Row layout")}<select disabled={p.disabled} value={bandTarget()} onChange={e=>setBandTarget(e.currentTarget.value)}><option value="create">{t("Новый набор","New layout")}</option><For each={scopes()}>{s=><option value={s.value}>{s.label}</option>}</For></select></label><Show when={bandTarget()==="create"}><label>{t("Число колонок","Column count")}<input type="number" min="1" max="4096" disabled={p.disabled} value={size()} onInput={e=>setSize(e.currentTarget.value)}/></label></Show></Show>
    <small>{mode()==="band"?t("Создайте отдельный набор или привяжите строки к существующему.","Create a separate layout or assign rows to an existing one."):t("Сначала создайте нужную ширину или высоту на вкладке «Стили».","Create the required width or height in Styles first.")}</small>
    <button class="primary" disabled={p.disabled||!req()} onClick={()=>p.preview(req()!)}>{t("Предпросмотр","Preview")}</button>
    <Show when={p.plan}><div class="geometry-summary" role="status">{t("Изменений колонок: ","Column changes: ")}{p.plan!.changedColumnRecords}; {t("строк: ","rows: ")}{p.plan!.changedRows}{p.plan!.defaultChanged?t("; общий формат","; default format"):""}. {t("Примените или отмените справа внизу.","Apply or cancel below.")}</div></Show>
  </div>;
}
