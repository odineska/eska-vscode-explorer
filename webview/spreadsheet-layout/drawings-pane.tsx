import {createSignal,createMemo,For,Show} from "solid-js";
import type {Layout} from "../../src/spreadsheet-layout-model";
import {isDrawingBookRequest,type DrawingBookRequest,type DrawingPlan,type DrawingSpec,type PictureReference} from "../../src/spreadsheet-drawings-model";
type PickedPicture={name:string;base64:string};
type Props={layout:Layout;row:number;column:number;ru:boolean;disabled:boolean;plan:DrawingPlan|undefined;picture:PickedPicture|undefined;pick:()=>void;preview:(r:DrawingBookRequest)=>void;reveal:(row:number,col:number)=>void};
export function DrawingsPane(p:Props){
 const t=(ru:string,en:string)=>p.ru?ru:en;
 const [kind,setKind]=createSignal<"Picture"|"Text"|undefined>();
 const [format,setFormat]=createSignal(""),[beginRow,setBeginRow]=createSignal("1"),[endRow,setEndRow]=createSignal("2"),[beginColumn,setBeginColumn]=createSignal("1"),[endColumn,setEndColumn]=createSignal("2");
 const [offsets,setOffsets]=createSignal(["0","0","0","0"]),[size,setSize]=createSignal<"Proportionally"|"Stretch">("Proportionally"),[source,setSource]=createSignal("empty");
 const [drawingName,setDrawingName]=createSignal(""),[parameter,setParameter]=createSignal(""),[detail,setDetail]=createSignal(""),[zOrder,setZOrder]=createSignal("");
 const formats=createMemo(()=>p.layout.formats.flatMap((f,i)=>kind()==="Text"?f.fillType==="Parameter"?[{id:i+1,label:`#${i+1} · ${t("Параметр","Parameter")}`}]:[]:f.fillType==null||f.fillType==="Text"?[{id:i+1,label:`#${i+1}`+(f.drawingBorder!=null?t(" · Границы"," · Border"):"")}]:[]));
 const req=createMemo<DrawingBookRequest|undefined>(()=>{
   const type=kind();if(!type||!format())return undefined;
   const fields=offsets().map(Number);if(offsets().some(v=>!v.trim()))return undefined;
   const result:DrawingBookRequest={pictures:[],drawings:[]};let picture:PictureReference|undefined;
   if(type==="Picture"){
     if(source()==="empty"){result.pictures=[{key:"picture",spec:{kind:"empty"}}];picture={key:"picture"};}
     else if(source()==="file"){if(!p.picture)return undefined;result.pictures=[{key:"picture",spec:{kind:"png",base64:p.picture.base64}}];picture={key:"picture"};}
     else picture={existing:Number(source())};
   }
   const d:DrawingSpec={key:"drawing",kind:type,formatIndex:Number(format()),beginRow:Number(beginRow())-1,endRow:Number(endRow())-1,beginColumn:Number(beginColumn())-1,endColumn:Number(endColumn())-1,
     beginRowOffset:fields[0]!,endRowOffset:fields[1]!,beginColumnOffset:fields[2]!,endColumnOffset:fields[3]!,autoSize:false,pictureSize:size(),names:drawingName()?[drawingName()]:[],
     ...(zOrder()?{zOrder:Number(zOrder())}:{}),...(picture?{picture}:{}),...(type==="Text"?{parameter:parameter()}:{}),...(detail()?{detailParameter:detail()}:{})};
   result.drawings.push(d);return isDrawingBookRequest(result)?result:undefined;
 });
 function open(type:"Picture"|"Text"){
   if(kind()===type){setKind(undefined);return;}
   setKind(type);setFormat("");setBeginRow(String(p.row+1));setEndRow(String(p.row+2));setBeginColumn(String(p.column+1));setEndColumn(String(p.column+2));setOffsets(["0","0","0","0"]);setSource("empty");setSize(type==="Picture"?"Proportionally":"Stretch");setDrawingName("");setParameter("");setDetail("");setZOrder("");
 }
 const offsetLabels=[["Смещение начала строки","Start row offset"],["Смещение конца строки","End row offset"],["Смещение начала колонки","Start column offset"],["Смещение конца колонки","End column offset"]];
 return <div class="style-book drawings-pane">
   <div class="style-book-tools"><button disabled={p.disabled} class={kind()==="Picture"?"active":""} onClick={()=>open("Picture")}>{t("+ Картинка","+ Picture")}</button><button disabled={p.disabled} class={kind()==="Text"?"active":""} onClick={()=>open("Text")}>{t("+ Текст","+ Text")}</button></div>
   <Show when={kind()}>
     <label>{t("Имя рисунка","Drawing name")}<input disabled={p.disabled} value={drawingName()} onInput={e=>setDrawingName(e.currentTarget.value)}/></label>
     <label>{t("Формат","Format")}<select disabled={p.disabled} value={format()} onChange={e=>setFormat(e.currentTarget.value)}><option value="">{t("Выберите…","Choose…")}</option><For each={formats()}>{f=><option value={f.id}>{f.label}</option>}</For></select></label>
     <Show when={kind()==="Picture"} fallback={<label>{t("Параметр","Parameter")}<input disabled={p.disabled} value={parameter()} onInput={e=>setParameter(e.currentTarget.value)}/></label>}>
       <label>{t("Изображение","Picture source")}<select disabled={p.disabled} value={source()} onChange={e=>setSource(e.currentTarget.value)}><option value="empty">{t("Пустая картинка","Empty placeholder")}</option><option value="file">{t("Из файла PNG","From PNG file")}</option><For each={(p.layout.pictures??[]).filter(v=>v.available||v.placeholder)}>{v=><option value={v.index}>{t("Картинка","Picture")} #{v.index}</option>}</For></select></label>
       <Show when={source()==="file"}><button type="button" disabled={p.disabled} onClick={p.pick}>{p.picture?.name??t("Выбрать PNG…","Choose PNG…")}</button></Show>
     </Show>
     <label>{t("Расшифровка","Detail parameter")}<input disabled={p.disabled} value={detail()} onInput={e=>setDetail(e.currentTarget.value)}/></label>
     <label>{t("Масштабирование","Picture sizing")}<select disabled={p.disabled} value={size()} onChange={e=>setSize(e.currentTarget.value as "Proportionally"|"Stretch")}><option value="Proportionally">{t("Пропорционально","Proportionally")}</option><option value="Stretch">{t("Растянуть","Stretch")}</option></select></label>
     <label>{t("Начальная строка","Start row")}<input type="number" min="1" disabled={p.disabled} value={beginRow()} onInput={e=>setBeginRow(e.currentTarget.value)}/></label>
     <label>{t("Конечная строка","End row")}<input type="number" min="1" disabled={p.disabled} value={endRow()} onInput={e=>setEndRow(e.currentTarget.value)}/></label>
     <label>{t("Начальная колонка","Start column")}<input type="number" min="1" disabled={p.disabled} value={beginColumn()} onInput={e=>setBeginColumn(e.currentTarget.value)}/></label>
     <label>{t("Конечная колонка","End column")}<input type="number" min="1" disabled={p.disabled} value={endColumn()} onInput={e=>setEndColumn(e.currentTarget.value)}/></label>
     <For each={offsetLabels}>{(l,i)=><label>{t(l[0]!,l[1]!)}<input type="number" disabled={p.disabled} value={offsets()[i()]} onInput={e=>setOffsets(old=>old.map((v,n)=>n===i()?e.currentTarget.value:v))}/></label>}</For>
     <label>{t("Порядок наложения","Z-order")}<input type="number" min="1" disabled={p.disabled} placeholder={t("Авто","Auto")} value={zOrder()} onInput={e=>setZOrder(e.currentTarget.value)}/></label>
     <small>{t("Смещения в единицах 1С. Автоматический размер отключён.","Offsets are native 1C units. Auto size is off.")}</small>
     <button class="primary" disabled={p.disabled||!req()} onClick={()=>p.preview(req()!)}>{t("Предпросмотр","Preview")}</button>
   </Show>
   <Show when={p.plan}><div class="geometry-summary" role="status">{t("Рисунков: ","Drawings: ")}{p.plan!.addedDrawings}; {t("картинок: ","pictures: ")}{p.plan!.addedPictures}. {t("Проверьте и примените.","Review and apply.")}</div></Show>
   <div class="drawing-list"><For each={p.layout.drawings??[]}>{d=><button title={d.names?.join(", ")||d.parameter||d.kind} disabled={p.disabled} onClick={()=>p.reveal(d.beginRow,d.beginColumn)}><span>{d.kind==="Picture"?"▧":"T"}</span><small>{d.names?.join(", ")||d.parameter||t("Рисунок ","Drawing ")+d.id}</small><code>R{d.beginRow+1}C{d.beginColumn+1}</code></button>}</For></div>
 </div>;
}
