import {RenamePane} from "./rename-pane";
import type {LayoutRenameRequest,LayoutRenamePlan,RenamedOccurrence} from "../../src/spreadsheet-rename-model";
import {createMemo,For,Show} from "solid-js";
import type {Layout} from "../../src/spreadsheet-layout-model";
import {referenceChoices,referenceKey,type ReferenceQuery,type ReferenceResult} from "../../src/spreadsheet-reference-model";

type Props={layout:Layout;ru:boolean;selected:ReferenceQuery|undefined;result:ReferenceResult|undefined;busy:boolean;error:string;select:(q:ReferenceQuery|undefined)=>void;find:(q:ReferenceQuery,offset:number)=>void;open:(index:number)=>void;renameEnabled:boolean;renameDisabled:boolean;renameRequest:LayoutRenameRequest|undefined;renamePlan:LayoutRenamePlan|undefined;renamePreview:(r:LayoutRenameRequest)=>void;renameReveal:(o:RenamedOccurrence)=>void};
export function ReferencesPane(p:Props){
  const t=(ru:string,en:string)=>p.ru?ru:en;
  const choices=createMemo(()=>referenceChoices(p.layout));
  const label=(q:ReferenceQuery)=>q.kind==="area"?t("Область","Area"):q.kind==="parameter"?t("Параметр","Parameter"):q.kind==="detail"?t("Расшифровка","Detail"):t("Рисунок","Drawing");
  return <div class="reference-pane">
    <label>{t("Имя в макете","Named item")}<select aria-label={t("Имя в макете","Named item")} value={p.selected?referenceKey(p.selected):""} disabled={!!p.renamePlan} onChange={e=>p.select(choices().find(q=>referenceKey(q)===e.currentTarget.value))}>
      <option value="">{t("Выберите…","Choose…")}</option><For each={choices()}>{q=><option value={referenceKey(q)}>{label(q)} · {q.name}</option>}</For>
    </select></label>
    <button class="primary" disabled={!p.selected||p.busy||!!p.renamePlan} onClick={()=>p.selected&&p.find(p.selected,0)}>{t("Найти в BSL","Find in BSL")}</button>
    <Show when={p.busy}><div class="reference-status" role="status"><span class="spinner"/>{t("Поиск в модулях…","Searching modules…")}</div></Show>
    <Show when={p.error}><div class="reference-warning" role="alert">{p.error==="stale"?t("Модуль изменился. Повторите поиск.","Source changed. Search again."):t("Не удалось получить ссылки.","Could not load references.")}</div></Show>
    <Show when={p.renameEnabled&&p.selected?.kind!=="drawing"&&p.selected&&!p.result}><small class="reference-hint">{t("Для переименования сначала найдите ссылки в BSL.","Find BSL references before renaming.")}</small></Show>
    <Show when={p.result}>{result=><>
      <div class="reference-status"><strong>{t("Вхождений: ","Matches: ")}{result().total}</strong><small>{t("Модулей: ","Modules: ")}{result().scannedModules}</small></div>
      <Show when={!result().scanComplete}><div class="reference-warning"><Show when={result().skippedModules}>{t("Недоступных модулей: ","Unavailable modules: ")}{result().skippedModules}. </Show><Show when={result().scanBounded}>{t("Достигнут предел поиска.","Search limit reached.")}</Show></div></Show>
      <small class="reference-hint">{t("Явные вызовы отделены от кандидатов в модулях, где упомянут макет. Динамические обращения могут не обнаруживаться.","Explicit calls are separated from candidates in modules mentioning the template. Dynamic references may be missed.")}</small>
    <Show when={p.renameEnabled&&p.selected?.kind!=="drawing"?p.selected:undefined}>{q=><RenamePane ru={p.ru} selected={q()} impact={p.result} disabled={p.renameDisabled||p.busy} request={p.renameRequest} plan={p.renamePlan} preview={p.renamePreview} reveal={p.renameReveal}/>}</Show>
      <Show when={!result().items.length}><p class="reference-hint">{t("На этой странице вхождений нет.","No matches on this page.")}</p></Show>
      <For each={result().items}>{(hit,i)=><button class="reference-hit" type="button" title={hit.relativePath+":"+String(hit.line+1)} onClick={()=>p.open(i())}>
        <span class={hit.confidence==="explicitTemplate"?"reference-explicit":"reference-candidate"}>{hit.confidence==="explicitTemplate"?t("Явный вызов","Explicit call"):t("Кандидат","Candidate")}</span>
        <small>{hit.relativePath}</small><code>{hit.line+1}:{hit.column+1}</code>
      </button>}</For>
      <div class="reference-pages"><button disabled={!p.selected||result().offset===0||p.busy} onClick={()=>p.selected&&p.find(p.selected,Math.max(0,result().offset-64))}>‹</button><small>{result().items.length?result().offset+1:0}–{result().offset+result().items.length} / {result().total}</small><button disabled={!p.selected||result().nextOffset===null||p.busy} onClick={()=>p.selected&&result().nextOffset!==null&&p.find(p.selected,result().nextOffset!)}>›</button></div>
    </>}</Show>
  </div>;
}
