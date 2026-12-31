import {createSignal,createMemo,createEffect,For,Show} from "solid-js";
import {parseReplaceRange} from "../../src/spreadsheet-replace-model";
import {isPaintFormatRequest,type PaintFormatRequest,type PaintFormatPlan} from "../../src/spreadsheet-paint-model";
type Point={row:number;column:number};
const address=(p:Point)=>`R${p.row+1}C${p.column+1}`;
export function PaintPane(props:{ru:boolean;source:Point;current:Point;disabled:boolean;plan:PaintFormatPlan|undefined;reviewed:PaintFormatRequest|undefined;preview:(request:PaintFormatRequest)=>void;clear:()=>void;reveal:(r:number,c:number)=>void}){
  const t=(r:string,e:string)=>props.ru?r:e;
  const initial=props.reviewed,rr=initial?.range;
  const [source,setSource]=createSignal(initial?address({row:initial.sourceRow,column:initial.sourceColumn}):address(props.source));
  const [target,setTarget]=createSignal(rr?`${address(rr)}:${address({row:rr.endRow,column:rr.endColumn})}`:"");
  const [page,setPage]=createSignal(0);
  createEffect(()=>props.source,(p)=>{if(!props.reviewed){props.clear();setSource(address(p));}});
  const request=createMemo(()=>{const s=parseReplaceRange(source()),range=parseReplaceRange(target());if(!s||!range||s.row!==s.endRow||s.column!==s.endColumn)return;const r={sourceRow:s.row,sourceColumn:s.column,range};return isPaintFormatRequest(r)?r:undefined;});
  const plan=()=>props.plan;
  const submit=()=>{const r=request();if(!props.disabled&&r){setPage(0);props.preview(r);}};
  return <div class="replace-pane paint-pane">
    <strong>{t("Кисть оформления","Format painter")}</strong>
    <Show when={!plan()?.changed} fallback={<div class="replace-summary"><strong>{t("Предпросмотр оформления","Formatting preview")}</strong><small>{source()} → {target()}</small><small class="reference-hint">{t("Проверьте выделенные ячейки и примените либо отмените.","Review the highlighted cells, then apply or cancel.")}</small></div>}>
      <label>{t("Ячейка-образец","Source cell")}<div class="replace-range"><input aria-label={t("Ячейка-образец","Source cell")} value={source()} disabled={props.disabled} onInput={e=>{props.clear();setSource(e.currentTarget.value);}}/><button type="button" aria-label={t("Выбрать образец из текущей ячейки","Use selected cell as source")} title={t("Использовать выбранную ячейку","Use selected cell")} disabled={props.disabled} onClick={()=>{props.clear();setSource(address(props.current));}}>▣</button></div></label>
      <label>{t("Диапазон назначения","Target range")}<div class="replace-range"><input aria-label={t("Диапазон назначения","Target range")} placeholder="R1C1:R3C5" value={target()} disabled={props.disabled} onInput={e=>{props.clear();setTarget(e.currentTarget.value);}} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();submit();}}}/><button type="button" aria-label={t("Выбрать текущую ячейку назначения","Use selected cell as target")} title={t("Использовать выбранную ячейку","Use selected cell")} disabled={props.disabled} onClick={()=>{props.clear();setTarget(address(props.current));}}>▣</button></div></label>
      <small class="reference-hint">{t("Переносит явное оформление. Текст, параметры, размеры и формат чисел сохраняются. До 512 ячеек основного набора колонок.","Copies explicit appearance. Text, parameters, dimensions and number formats are kept. Up to 512 cells in the main column layout.")}</small>
      <button type="button" class="primary" disabled={props.disabled||!request()} onClick={submit}>{t("Предпросмотр оформления","Preview formatting")}</button>
    </Show>
    <Show when={plan()}>{p=><div class="replace-result"><strong>{t("Изменится ячеек","Cells to change")}: {p().cells.length}</strong><small>{t("Без изменения","Unchanged")}: {p().unchangedCells} · {t("Новых форматов","New formats")}: {p().addedFormats}</small><Show when={p().skippedCells||p().missingCells}><small class="reference-warning">{t("Пропущено","Skipped")}: {p().skippedCells} · {t("Без ячейки","Missing cells")}: {p().missingCells}</small></Show><For each={p().cells.slice(page()*24,page()*24+24)}>{c=><button type="button" class="replace-hit" onClick={()=>props.reveal(c.row,c.column)}><strong>{address(c)}</strong><span>{t("Формат","Format")} {c.beforeFormat} → {c.afterFormat}</span></button>}</For><Show when={p().cells.length>24}><div class="driver"><button disabled={page()===0} onClick={()=>setPage(page()-1)}>‹</button><span>{page()+1}/{Math.ceil(p().cells.length/24)}</span><button disabled={(page()+1)*24>=p().cells.length} onClick={()=>setPage(page()+1)}>›</button></div></Show></div>}</Show>
  </div>;
}
