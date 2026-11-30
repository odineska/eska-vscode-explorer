import { For, createMemo, createSignal } from 'solid-js';
import { dataFieldCandidates, fieldAdditions, tableColumnPlan } from './data-authoring.mjs';
import { indexInspector } from './inspector-model.mjs';
import { elementTarget } from './editor-model.mjs';

export const dataAuthoringStrings = locale => locale.startsWith('ru') ? {
  dataFields: 'Поля из данных', dataColumns: 'Колонки таблицы', dataChoose: 'Выберите поля и их порядок. Изменения применяются одним пакетом.',
  dataRemoval: 'Снятые колонки будут удалены; остальные элементы сохранятся.', dataUp: 'Выше', dataDown: 'Ниже', dataApply: 'Применить', dataMissing: 'Нет загруженных полей. Раскройте реквизит в панели «Данные».',
  validatingLinks: 'Проверка обработчиков…', relationships: 'Связи', brokenLink: 'Связь не разрешена', allLinks: 'Все связи', brokenLinks: 'Проблемные связи',
} : {
  dataFields: 'Fields from data', dataColumns: 'Table columns', dataChoose: 'Choose fields and their order. Changes are applied in one batch.',
  dataRemoval: 'Unchecked columns will be removed; other elements stay in place.', dataUp: 'Move up', dataDown: 'Move down', dataApply: 'Apply', dataMissing: 'No loaded fields. Expand the attribute in the Data pane.',
  validatingLinks: 'Checking handlers…', relationships: 'Relationships', brokenLink: 'Unresolved relationship', allLinks: 'All relationships', brokenLinks: 'Problematic relationships',
};

export function DataAuthoring(props) {
  const c = props.controller, s = dataAuthoringStrings(c.state.locale);
  const index = indexInspector(c.state.model, c.state.locale, c.state.strings);
  const table = props.intent === 'tableColumns' ? [...index.nodes.values()].find(row => elementTarget(row.node, c.state.model.root)?.id === props.target.id) : undefined;
  const source = table ? index.byData.get('attributes:' + table.binding) : props.source;
  const candidates = dataFieldCandidates(index, source);
  const existing = table ? table.children.map(key => index.nodes.get(key)).filter(row => row?.binding) : [];
  const [order, setOrder] = createSignal(candidates.map(row => row.path));
  const [selected, setSelected] = createSignal(new Set(table ? existing.map(row => row.binding) : order()));
  const rows = createMemo(() => order().map(path => candidates.find(row => row.path === path)));
  function move(path, delta) {
    const next = [...order()], at = next.indexOf(path), to = at + delta;
    if (to < 0 || to >= next.length) return;
    [next[at], next[to]] = [next[to], next[at]]; setOrder(next);
  }
  function submit(event) {
    event.preventDefault();
    const paths = order().filter(path => selected().has(path));
    const operations = table ? tableColumnPlan(c.state.editSchema, props.target, candidates, paths, existing)
      : fieldAdditions(c.state.editSchema, candidates.filter(row => paths.includes(row.path)).sort((a, b) => paths.indexOf(a.path) - paths.indexOf(b.path)), props.placement?.parent ?? props.target, props.placement?.before);
    props.submit(operations);
  }
  return <form id="form-edit-draft" class="form-edit-form" onSubmit={submit}>
    <p>{s.dataChoose} {table ? s.dataRemoval : ''}</p>
    <For each={rows()} fallback={<p>{s.dataMissing}</p>}>{(row, at) => <div class="form-data-field-choice">
      <label><input type="checkbox" checked={selected().has(row.path)} onChange={event => setSelected(current => {
        const next = new Set(current); if (event.currentTarget.checked) next.add(row.path); else next.delete(row.path); return next;
      })}/>{row.label} <code>{row.path}</code></label>
      <button type="button" disabled={at() === 0} onClick={() => move(row.path, -1)} aria-label={s.dataUp}>↑</button>
      <button type="button" disabled={at() === rows().length - 1} onClick={() => move(row.path, 1)} aria-label={s.dataDown}>↓</button>
    </div>}</For>
  </form>;
}
