import {createSignal,createEffect,createMemo,For,Show} from "solid-js";
import type {ReferenceQuery,ReferenceResult} from "../../src/spreadsheet-reference-model";
import {isLayoutRenameRequest,type LayoutRenameRequest,type LayoutRenamePlan,type RenamedOccurrence} from "../../src/spreadsheet-rename-model";
export function RenamePane(p:{ru:boolean;selected:ReferenceQuery;impact:ReferenceResult|undefined;disabled:boolean;request:LayoutRenameRequest|undefined;plan:LayoutRenamePlan|undefined;preview:(r:LayoutRenameRequest)=>void;reveal:(o:RenamedOccurrence)=>void}){
  const t=(r:string,e:string)=>p.ru?r:e;
  const [name,setName]=createSignal(p.request?.to??""),[ack,setAck]=createSignal(!!p.request),[page,setPage]=createSignal(0);
  createEffect(()=>p.selected.kind+":"+p.selected.name,()=>{if(!p.request){setName("");setAck(false);setPage(0);}});
  createEffect(()=>p.plan,()=>{setPage(0);});
  const request=createMemo(()=>{const r={kind:p.selected.kind,from:p.selected.name,to:name(),acknowledgeCodeUnchanged:ack()};return isLayoutRenameRequest(r)?r:undefined;});
  const submit=()=>{const r=request();if(r&&p.impact&&!p.disabled)p.preview(r);};
  return <div class="rename-pane">
    <Show when={!p.plan} fallback={<div class="replace-result"><strong>{t("Переименование только в макете","Layout-only rename")}</strong><span class="rename-summary" title={p.request?.from+" → "+p.request?.to}>{p.request?.from} → {p.request?.to}</span><small>{t("Изменится вхождений","Occurrences to change")}: {p.plan?.total}</small><small class="reference-warning">{t("Код BSL не изменится","BSL stays unchanged")}</small><For each={p.plan?.occurrences.slice(page()*24,page()*24+24)??[]}>{o=><button type="button" class="replace-hit" onClick={()=>p.reveal(o)}><strong>{o.kind==="area"?t("Область","Area"):o.kind==="drawing"?t("Рисунок ","Drawing ")+o.drawingId:`R${o.row+1}C${o.column+1}`}</strong><small>{o.kind==="template"?t("Шаблон","Template")+" · "+o.language.toUpperCase():o.kind==="drawing"?t("Параметр рисунка","Drawing parameter"):p.selected.kind==="detail"?t("Расшифровка","Detail"):p.selected.kind==="area"?t("Имя области","Area name"):t("Параметр","Parameter")} ×{o.count}</small></button>}</For><Show when={(p.plan?.occurrences.length??0)>24}><div class="reference-pages"><button disabled={page()===0} onClick={()=>setPage(page()-1)}>‹</button><small>{page()+1}/{Math.ceil(p.plan!.occurrences.length/24)}</small><button disabled={(page()+1)*24>=p.plan!.occurrences.length} onClick={()=>setPage(page()+1)}>›</button></div></Show></div>}>
      <strong>{t("Переименование в макете","Rename in template")}</strong>
      <Show when={p.impact} fallback={<small class="reference-hint">{t("Сначала найдите вхождения в BSL.","Find BSL references first.")}</small>}>
        <label>{t("Новое имя","New name")}<input aria-label={t("Новое имя в макете","New template name")} value={name()} disabled={p.disabled} onInput={e=>setName(e.currentTarget.value)} onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();submit();}}}/></label>
        <label class="rename-ack"><input type="checkbox" checked={ack()} disabled={p.disabled} onChange={e=>setAck(e.currentTarget.checked)}/>{t("Переименовать только в макете. Код BSL не изменится; динамические ссылки могут остаться.","Rename in the template only. BSL stays unchanged; dynamic references may remain.")}</label>
        <button type="button" class="primary" disabled={p.disabled||!request()} onClick={submit}>{t("Предпросмотр переименования","Preview rename")}</button>
      </Show>
    </Show>
  </div>;
}
