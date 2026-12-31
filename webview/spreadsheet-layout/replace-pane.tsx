import { createMemo, createSignal, For, Show, createEffect } from "solid-js";
import { isReplaceTextRequest,parseReplaceRange,type ReplaceTextRequest,type ReplaceTextPlan } from "../../src/spreadsheet-replace-model";
export function ReplacePane(props:{ru:boolean;language:string;initialQuery:string;disabled:boolean;plan:ReplaceTextPlan|undefined;reviewed:ReplaceTextRequest|undefined;clearPreview:()=>void;preview:(request:ReplaceTextRequest)=>void;reveal:(row:number,column:number)=>void;current:{row:number;column:number}}){
  const t=(ru:string,en:string)=>props.ru?ru:en;
  const reviewed=props.reviewed,r=reviewed?.range;
  const [query,setQuery]=createSignal(reviewed?.query??props.initialQuery),[replacement,setReplacement]=createSignal(reviewed?.replacement??""),[caseSensitive,setCaseSensitive]=createSignal(reviewed?.caseSensitive??false),[wholeCell,setWholeCell]=createSignal(reviewed?.wholeCell??false),[rangeText,setRangeText]=createSignal(r?`R${r.row+1}C${r.column+1}:R${r.endRow+1}C${r.endColumn+1}`:""),[page,setPage]=createSignal(0),[selected,setSelected]=createSignal<number>();
  const range=createMemo(()=>parseReplaceRange(rangeText()));
  const request=createMemo<ReplaceTextRequest|undefined>(()=>{const r=range();if(r===null)return;const input={query:query(),replacement:replacement(),language:props.language,caseSensitive:caseSensitive(),wholeCell:wholeCell(),...(r?{range:r}:{})};return isReplaceTextRequest(input)?input:undefined;});
  const plan=()=>props.plan;
  createEffect(()=>plan(),()=>{setPage(0);setSelected(undefined);});
  const items=createMemo(()=>plan()?.cells.slice(page()*24,(page()+1)*24)??[]);
  const submit=()=>{const r=request();if(r&&!props.disabled)props.preview(r);};
  return <div class="replace-pane">
    <Show when={!plan()?.changed} fallback={<div class="replace-summary"><strong>{t("Предпросмотр замены","Replacement preview")}</strong><div class="replace-summary-pair"><span title={query()}>{query()}</span><span>→</span><span title={replacement()}>{replacement()||t("(пусто)","(empty)")}</span></div><small>{props.language.toUpperCase()} · {rangeText()||t("Весь макет","Entire template")}</small><small class="reference-hint">{t("Проверьте список, затем примените или отмените замену.","Review the changes, then apply or cancel.")}</small></div>}>
    <label>{t("Найти текст","Find text")}<input class="replace-query" aria-label={t("Найти текст для замены","Find text to replace")} value={query()} disabled={props.disabled} onInput={e=>{props.clearPreview();setQuery(e.currentTarget.value);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();submit();}}}/></label>
    <label>{t("Заменить на","Replace with")}<input aria-label={t("Заменить на","Replace with")} value={replacement()} disabled={props.disabled} onInput={e=>{props.clearPreview();setReplacement(e.currentTarget.value);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();submit();}}}/></label>
    <div class="replace-options"><label><input type="checkbox" checked={caseSensitive()} disabled={props.disabled} onChange={e=>{props.clearPreview();setCaseSensitive(e.currentTarget.checked);}}/>{t("Учитывать регистр","Match case")}</label><label><input type="checkbox" checked={wholeCell()} disabled={props.disabled} onChange={e=>{props.clearPreview();setWholeCell(e.currentTarget.checked);}}/>{t("Ячейка целиком","Whole cell")}</label></div>
    <label>{t("Диапазон (пусто — весь макет)","Range (empty — entire template)")}<div class="replace-range"><input aria-label={t("Диапазон замены","Replace range")} placeholder="R1C1:R20C8" value={rangeText()} disabled={props.disabled} onInput={e=>{props.clearPreview();setRangeText(e.currentTarget.value);}}/><button type="button" title={t("Выбранная ячейка","Selected cell")} aria-label={t("Выбранная ячейка","Selected cell")} disabled={props.disabled} onClick={()=>{props.clearPreview();setRangeText(`R${props.current.row+1}C${props.current.column+1}`);}}>▣</button></div></label>
    <Show when={range()===null}><small class="reference-warning">{t("Неверный диапазон","Invalid range")}</small></Show>
    <small class="reference-hint">{t("Только обычный текст","Plain text only")} · {props.language.toUpperCase()}. {t("Параметры и шаблоны не переименовываются.","Parameters and templates are not renamed.")}</small>
    <button type="button" class="primary" disabled={props.disabled||!request()} onClick={submit}>{t("Предпросмотр замены","Preview replacement")}</button>
    </Show>
    <Show when={plan()}>{p=><div class="replace-result">
      <strong>{t("Изменится ячеек","Cells to change")}: {p().cells.length} / {p().matchedCells}</strong>
      <small>{t("Совпадений","Matches")}: {p().occurrences}{p().unchangedCells?` · ${t("Без изменения","Unchanged")}: ${p().unchangedCells}`:""}</small>
      <Show when={p().skippedCells||p().unexaminedCells}><small class="reference-warning">{p().skippedCells? t("Защищённые совпадения пропущены: ","Protected matching cells skipped: ")+p().skippedCells:""}{p().unexaminedCells?" · "+t("Слишком длинные строки не проверены: ","Oversized strings not examined: ")+p().unexaminedCells:""}</small></Show>
      <For each={items()}>{cell=><button type="button" class={"replace-hit"+(selected()===cell.row*4096+cell.column?" replace-hit-selected":"")} onClick={()=>{setSelected(cell.row*4096+cell.column);props.reveal(cell.row,cell.column);}} title={cell.before+" → "+cell.after}><strong>R{cell.row+1}C{cell.column+1} <small>×{cell.occurrences}</small></strong><span class="replace-old">{cell.before}</span><span class="replace-new">{cell.after||t("(пусто)","(empty)")}</span></button>}</For>
      <Show when={p().cells.length>24}><div class="driver"><button disabled={page()===0} onClick={()=>setPage(page()-1)}>‹</button><span>{page()+1}/{Math.ceil(p().cells.length/24)}</span><button disabled={(page()+1)*24>=p().cells.length} onClick={()=>setPage(page()+1)}>›</button></div></Show>
    </div>}</Show>
  </div>;
}
