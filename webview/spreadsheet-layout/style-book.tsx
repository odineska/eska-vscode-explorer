import { createMemo, createSignal, For, Show } from "solid-js";
import type { Layout, Format } from "../../src/spreadsheet-layout-model";

type Field = {key:string;ru:string;en:string;options?:readonly string[];type?:"number"|"color"|"check"|"font"|"cell"|"drawing"};
const fields:readonly Field[]=[
  {key:"font",ru:"Шрифт",en:"Font",type:"font"},
  {key:"horizontalAlignment",ru:"По горизонтали",en:"Horizontal",options:["Left","Center","Right"]},
  {key:"verticalAlignment",ru:"По вертикали",en:"Vertical",options:["Top","Center","Bottom"]},
  {key:"textPlacement",ru:"Размещение текста",en:"Text placement",options:["Wrap","Cut"]},
  {key:"fillType",ru:"Заполнение",en:"Fill type",options:["Text","Parameter","Template"]},
  {key:"backColor",ru:"Цвет фона",en:"Fill color",type:"color"},
  {key:"textColor",ru:"Цвет текста",en:"Text color",type:"color"},
  {key:"borderColor",ru:"Цвет границы",en:"Border color",type:"color"},
  {key:"border",ru:"Все границы",en:"All borders",type:"cell"},
  {key:"leftBorder",ru:"Левая",en:"Left border",type:"cell"},
  {key:"topBorder",ru:"Верхняя",en:"Top border",type:"cell"},
  {key:"rightBorder",ru:"Правая",en:"Right border",type:"cell"},
  {key:"bottomBorder",ru:"Нижняя",en:"Bottom border",type:"cell"},
  {key:"drawingBorder",ru:"Линия рисунка",en:"Drawing line",type:"drawing"},
  {key:"width",ru:"Ширина",en:"Width",type:"number"},
  {key:"height",ru:"Высота",en:"Height",type:"number"},
  {key:"indent",ru:"Отступ",en:"Indent",type:"number"},
  {key:"pattern",ru:"Узор",en:"Pattern",options:["WithoutPattern"]},
  {key:"hidden",ru:"Скрыто",en:"Hidden",type:"check"},
  {key:"hyperLink",ru:"Гиперссылка",en:"Hyperlink",type:"check"},
  {key:"drawingHaveLeftBorder",ru:"Рисунок: левая",en:"Drawing: left border",type:"check"},
  {key:"drawingHaveTopBorder",ru:"Рисунок: верхняя",en:"Drawing: top border",type:"check"},
  {key:"drawingHaveRightBorder",ru:"Рисунок: правая",en:"Drawing: right border",type:"check"},
  {key:"drawingHaveBottomBorder",ru:"Рисунок: нижняя",en:"Drawing: bottom border",type:"check"},
];
const translations:Record<string,string>={Left:"Слева",Right:"Справа",Center:"По центру",Top:"Сверху",Bottom:"Снизу",Wrap:"Переносить",Cut:"Обрезать",Text:"Текст",Parameter:"Параметр",Template:"Шаблон",WithoutPattern:"Без узора",None:"Нет",Solid:"Сплошная",Dotted:"Точечная",bold:"Полужирный",italic:"Курсив",underline:"Подчёркнутый",strikeout:"Зачёркнутый"};
type Props={layout:Layout;ru:boolean;disabled:boolean;canChoose:boolean;chosen:number|undefined;define:(styles:unknown)=>void;choose:(formatIndex:number)=>void};
export function StyleBook(props:Props){
  const t=(ru:string,en:string)=>props.ru?ru:en,word=(v:string)=>props.ru?translations[v]??v:v;
  const [mode,setMode]=createSignal<"palette"|"font"|"line"|"format">("palette");
  const [fontName,setFontName]=createSignal("Arial"),[size,setSize]=createSignal("9.8");
  const [decorations,setDecorations]=createSignal<string[]>([]);
  const [lineKind,setLineKind]=createSignal("cell"),[lineStyle,setLineStyle]=createSignal("Solid"),[lineWidth,setLineWidth]=createSignal("1");
  const [spec,setSpec]=createSignal<Record<string,string>>({});
  const [numberMode,setNumberMode]=createSignal("absent"),[numberFormat,setNumberFormat]=createSignal("");
  const [filter,setFilter]=createSignal(""),[page,setPage]=createSignal(0);
  const palette=createMemo(()=>props.layout.formats.map((format,i)=>({format,id:i+1})).filter(({format,id})=>label(format,id).toLowerCase().includes(filter().toLowerCase())));
  function label(format:Format,id:number){const font=format.font==null?undefined:props.layout.fonts[format.font];return [`#${id}`,font?.name,font?.height?.toFixed(1),font?.decorations.map(word).join(" "),format.fillType&&word(format.fillType),format.width!=null&&`↔ ${format.width}`,format.height!=null&&`↕ ${format.height}`].filter(Boolean).join(" · ");}
  function setField(key:string,value:string){setSpec(old=>({...old,[key]:value}));}
  function formatSpec(){
    const result:Record<string,unknown>={};
    for(const field of fields){const val=spec()[field.key];if(val===undefined||val==="")continue;
      result[field.key]=field.type==="font"||field.type==="cell"||field.type==="drawing"?{existing:Number(val)}:field.type==="number"?Number(val):field.type==="check"?val==="true":val;
    }
    if(numberMode()==="empty")result.numberFormat={};if(numberMode()==="custom")result.numberFormat={ru:numberFormat()};
    return result;
  }
  const valid=createMemo(()=>mode()==="font"?fontName().trim().length>0&&fontName().length<=128&&Number(size())>=1&&Number(size())<=200:mode()==="line"?lineWidth()!==""&&Number.isInteger(Number(lineWidth()))&&Number(lineWidth())>=0&&Number(lineWidth())<=20:mode()==="format"?fields.every(f=>{const v=spec()[f.key];return !v||f.type==="color"?(!v||/^#[a-f0-9]{6}$/i.test(v)||f.key==="backColor"&&v==="style:FieldBackColor"):f.type==="number"?Number.isInteger(Number(v))&&Number(v)>=0&&Number(v)<=(f.key==="indent"?1000:100000):true;})&&numberFormat().length<=4096:false);
  function open(kind:"palette"|"font"|"line"|"format"){
    if(kind===mode())return;
    if(kind==="format"){setSpec({});setNumberMode("absent");setNumberFormat("");}
    if(kind==="font"){setFontName("Arial");setSize("9.8");setDecorations([]);}
    if(kind==="line"){setLineKind("cell");setLineStyle("Solid");setLineWidth("1");}
    setMode(kind);
  }
  function submit(){if(!valid()||props.disabled)return;const value={fonts:[],lines:[],formats:[]} as Record<"fonts"|"lines"|"formats",{key:string;spec:unknown}[]>;
    if(mode()==="font")value.fonts.push({key:"font",spec:{name:fontName().trim(),height:Number(size()),decorations:decorations(),kind:"Absolute",scale:100}});
    if(mode()==="line")value.lines.push({key:"line",spec:{kind:lineKind(),style:lineStyle(),width:Number(lineWidth()),gap:false}});
    if(mode()==="format")value.formats.push({key:"style",spec:formatSpec()});
    props.define(value);setMode("palette");
  }
  function options(field:Field):{value:string;label:string}[]{
    if(field.options)return field.options.map(x=>({value:x,label:word(x)}));
    if(field.type==="check")return [{value:"true",label:t("Да","Yes")},{value:"false",label:t("Нет","No")}];
    if(field.type==="font")return props.layout.fonts.map((f,i)=>({value:String(i),label:`${i}: ${f.name??"—"} ${f.height?.toFixed(1)??""} ${f.decorations.map(word).join(", ")}`}));
    return props.layout.lines.flatMap((l,i)=>l.kind!==field.type?[]:[{value:String(i),label:`${i}: ${word(l.style??"—")} · ${l.width??0}`}]);
  }
  return <div class="style-book">
    <div class="style-book-tools"><For each={["palette","font","line","format"] as const}>{kind=><button class={mode()===kind?"active":""} type="button" onClick={()=>open(kind)} disabled={props.disabled&&kind!=="palette"}>{kind==="palette"?t("Стили","Styles"):kind==="font"?t("+ Шрифт","+ Font"):kind==="line"?t("+ Линия","+ Line"):t("+ Формат","+ Format")}</button>}</For></div>
    <Show when={mode()==="palette"}><input aria-label={t("Поиск форматов","Search formats")} placeholder={t("Поиск форматов…","Search formats…")} value={filter()} onInput={e=>{setFilter(e.currentTarget.value);setPage(0);}}/>
      <div class="style-palette"><button type="button" class="style-sample" disabled={!props.canChoose||props.disabled} onClick={()=>props.choose(0)}><span>—</span><small>{t("Без формата","No format")}</small></button><For each={palette().slice(page()*40,page()*40+40)}>{item=><button type="button" class={"style-sample"+(props.chosen===item.id?" active":"")} title={label(item.format,item.id)} disabled={!props.canChoose||props.disabled} onClick={()=>props.choose(item.id)}><span style={{color:item.format.textColor?.startsWith("#")?item.format.textColor:"#222","background-color":item.format.backColor?.startsWith("#")?item.format.backColor:"#fff","font-weight":props.layout.fonts[item.format.font??-1]?.decorations.includes("bold")?"700":"400"}}>Aa</span><small>{label(item.format,item.id)}</small></button>}</For></div>
      <Show when={palette().length>40}><div class="style-book-tools"><button disabled={page()===0} onClick={()=>setPage(page()-1)}>‹</button><span>{page()+1}/{Math.ceil(palette().length/40)}</span><button disabled={(page()+1)*40>=palette().length} onClick={()=>setPage(page()+1)}>›</button></div></Show>
    </Show>
    <Show when={mode()==="font"}><label>{t("Гарнитура","Font family")}<input disabled={props.disabled} value={fontName()} onInput={e=>setFontName(e.currentTarget.value)}/></label><label>{t("Размер, пт","Size, pt")}<input type="number" min="1" max="200" step="0.1" value={size()} onInput={e=>setSize(e.currentTarget.value)}/></label>
      <div class="style-checks"><For each={["bold","italic","underline","strikeout"]}>{d=><label><input type="checkbox" checked={decorations().includes(d)} onChange={e=>setDecorations(old=>e.currentTarget.checked?[...old,d]:old.filter(x=>x!==d))}/>{word(d)}</label>}</For></div>
    </Show>
    <Show when={mode()==="line"}><label>{t("Тип линии","Line kind")}<select value={lineKind()} onChange={e=>{setLineKind(e.currentTarget.value);if(e.currentTarget.value==="cell"&&lineStyle()==="Dotted")setLineStyle("Solid");}}><option value="cell">{t("Ячейка","Cell")}</option><option value="drawing">{t("Рисунок","Drawing")}</option></select></label><label>{t("Линия","Line")}<select value={lineStyle()} onChange={e=>setLineStyle(e.currentTarget.value)}><For each={lineKind()==="cell"?["None","Solid"]:["None","Solid","Dotted"]}>{v=><option value={v}>{word(v)}</option>}</For></select></label><label>{t("Толщина","Thickness")}<input type="number" min="0" max="20" value={lineWidth()} onInput={e=>setLineWidth(e.currentTarget.value)}/></label></Show>
    <Show when={mode()==="format"}>      <label>{t("Формат числа","Number format")}<select value={numberMode()} onChange={e=>setNumberMode(e.currentTarget.value)}><option value="absent">{t("По умолчанию","Default")}</option><option value="empty">{t("Пустой","Explicit empty")}</option><option value="custom">{t("Пользовательский","Custom")}</option></select></label><Show when={numberMode()==="custom"}><input aria-label={t("Строка формата","Format string")} value={numberFormat()} onInput={e=>setNumberFormat(e.currentTarget.value)}/></Show>

<For each={fields}>{field=><label>{t(field.ru,field.en)}<Show when={field.type==="number"||field.type==="color"} fallback={<select value={spec()[field.key]??""} onChange={e=>setField(field.key,e.currentTarget.value)}><option value="">—</option><For each={options(field)}>{option=><option value={option.value}>{option.label}</option>}</For></select>}><input type={field.type==="number"?"number":"text"} min="0" placeholder={field.type==="color"?"#RRGGBB":"—"} value={spec()[field.key]??""} onInput={e=>setField(field.key,e.currentTarget.value)}/></Show></label>}</For>
    </Show>
    <Show when={mode()!=="palette"}><button type="button" class="primary" disabled={!valid()||props.disabled} onClick={submit}>{t("Сохранить в палитре","Save to palette")}</button></Show>
  </div>;
}
