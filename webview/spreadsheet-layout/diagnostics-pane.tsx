import {For,Show} from "solid-js";
import type {Diagnostic,DiagnosticLocation,DiagnosticPage} from "../../src/spreadsheet-diagnostics-model";
type Props={ru:boolean;result:DiagnosticPage|undefined;busy:boolean;failed:boolean;find:(offset:number)=>void;reveal:(location:DiagnosticLocation)=>void};
export function DiagnosticsPane(p:Props){
 const t=(ru:string,en:string)=>p.ru?ru:en;
 const label=(d:Diagnostic)=>{
  const s=d.subject,n=String(s.name??"");
  switch(d.code){
   case "missingFormat":return t("Не найден формат","Missing format")+" #"+s.format;
   case "missingFont":return t("Не найден шрифт","Missing font")+" #"+s.font+" · "+t("формат","format")+" #"+s.format;
   case "missingLine":return t("Не найдена линия","Missing line")+" #"+s.line+" · "+t("формат","format")+" #"+s.format;
   case "unknownColumnSet":return t("Не найден набор колонок","Missing column layout");
   case "duplicateColumnSet":return t("Повторный идентификатор набора колонок","Duplicate column layout ID");
   case "duplicateNamedItem":return t("Повторяющееся имя","Duplicate name")+": "+n;
   case "invalidArea":return t("Неверные координаты области","Invalid area coordinates")+": "+n;
   case "duplicateDrawingId":return t("Повторный идентификатор рисунка","Duplicate drawing ID")+" #"+s.drawingId;
   case "missingPicture":return t("Не найден ресурс картинки","Missing picture resource")+" #"+s.pictureIndex;
   case "invalidParameter":return t("Имя не является идентификатором BSL","Name is not a BSL identifier")+": "+n;
   case "overlappingMerge":return t("Пересекающиеся объединения","Overlapping merges");
   case "coveredCellContent":return t("Данные скрыты объединением","Content hidden by merge");
   case "incompleteProjection":return t("Часть рисунков или картинок не прочитана","Some drawings or pictures cannot be read");
   case "danglingDrawingName":return t("Не найден именованный рисунок","Named drawing not found")+": "+n;
   case "malformedArea":return t("Часть областей не прочитана","Some named areas cannot be read");
  }
 };
 return <section class="diagnostics-pane">
  <div class="diagnostics-title"><strong>{t("Проверка макета","Validate template")}</strong><button title={t("Проверить снова","Validate again")} aria-label={t("Проверить снова","Validate again")} disabled={p.busy} onClick={()=>p.find(0)}>↻</button></div>
  <small>{t("Проверка структуры макета, не выполнение печати 1С.","Template structure check, not execution of 1C printing.")}</small>
  <Show when={p.busy}><div class="diagnostic-status" role="status"><span class="spinner"/>{t("Проверяю…","Checking…")}</div></Show>
  <Show when={p.failed}><div role="alert" class="diagnostic-warning">{t("Не удалось проверить. Обновите макет.","Could not validate. Refresh the template.")}</div></Show>
  <Show when={p.result}>{result=><>
   <div class="diagnostic-status"><span class="diagnostic-error">{t("Ошибок: ","Errors: ")}{result().errors}</span><span class="diagnostic-warning">{t("Предупреждений: ","Warnings: ")}{result().warnings}</span></div>
   <Show when={!result().complete}><div class="diagnostic-warning">{t("Часть структуры недоступна или достигнут предел проверок.","Some structure is unavailable or the check limit was reached.")}</div></Show>
   <Show when={result().total===0&&result().complete}><div class="diagnostic-ok">{t("Структурных проблем не обнаружено.","No structural issues found.")}</div></Show>
   <For each={result().items}>{item=><button class="diagnostic-hit" type="button" disabled={!item.location} onClick={()=>item.location&&p.reveal(item.location)}>
    <span class={item.severity==="error"?"diagnostic-error":"diagnostic-warning"}>{item.severity==="error"?"●":"△"}</span>
    <span>{label(item)}</span><Show when={item.location}>{loc=><code>R{loc().row+1}C{loc().column+1}</code>}</Show>
   </button>}</For>
   <Show when={result().total>64}><div class="reference-pages"><button disabled={result().offset===0||p.busy} onClick={()=>p.find(Math.max(0,result().offset-64))}>‹</button><small>{result().offset+1}–{result().offset+result().items.length} / {result().total}</small><button disabled={result().nextOffset===null||p.busy} onClick={()=>result().nextOffset!==null&&p.find(result().nextOffset!)}>›</button></div></Show>
  </>}</Show>
 </section>;
}
