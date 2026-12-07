import { For, Show, createSignal, onCleanup } from 'solid-js';
import { Preview } from './Preview.jsx';
import { controller } from './controller.js';
import { comparisonController } from './comparison-controller.mjs';
import { compareForms } from './scm-form-diff.mjs';
import { key } from './model.mjs';

const fallbackColors = {'+':'#237944','−':'#b5423c','~':'#916509','↗':'#3468a7'};
const colors = {'+':'gitDecoration-addedResourceForeground','−':'gitDecoration-deletedResourceForeground',
  '~':'gitDecoration-modifiedResourceForeground','↗':'gitDecoration-renamedResourceForeground'};

export function ScmFormDiff({payload, xml, nativeText, scheduleInputBorderPaint}) {
  const ru = payload.locale.startsWith('ru');
  const labels = ru ? ['Было', 'Стало', 'Рядом', 'Изменения', 'Свойство'] : ['Before', 'After', 'Side by side', 'Changes', 'Property'];
  const [mode, setMode] = createSignal(payload.after ? 1 : 0);
  const [selected, setSelected] = createSignal();
  const rows = compareForms(payload.before, payload.after);
  const byIdentity = new Map(rows.map(row => [key(row.after ?? row.before), row]));
  const sides = [payload.before, payload.after].map(model => {
    if (!model) return;
    const local = controller({getState:() => undefined, setState:() => {}, postMessage:() => {}}, false);
    local.receive({data:{...payload, model, type:'state', sequence:1, phase:'ready', profile:'taxi-8.3.27'}});
    onCleanup(local.dispose);
    return {...comparisonController(local, 'taxi-8.3.27'), nativeText, scheduleInputBorderPaint,
      select(node) {
        const row = byIdentity.get(key(node));
        if (row) choose(row);
      }};
  });
  let view;
  function choose(row) {
    setSelected(row);
    if (mode() !== 2 && !(mode() === 0 ? row.before : row.after)) setMode(row.after ? 1 : 0);
    [row.before,row.after].forEach((node,i) => {
      if (node) sides[i].revealInPreview(node.identity);
    });
    requestAnimationFrame(() => {
      const target = CSS.escape(key(row.after ?? row.before));
      for (const element of view?.querySelectorAll('[data-element="' + target + '"], [data-row="' + target + '"]') ?? [])
        element.scrollIntoView({block:'nearest',inline:'nearest'});
    });
  }
  const badges = rows.map(row => {
    const selector = '.diff-previews :is([data-element="' + CSS.escape(key(row.after ?? row.before)) + '"],[data-form-drop-root="' + CSS.escape(key(row.after ?? row.before)) + '"])::after';
    return selector + '{content:"' + row.mark + '";color:var(--vscode-' + colors[row.mark] + ',' + fallbackColors[row.mark] + ')}';
  }).join('\n');
  return <main ref={view} class="scm-form-diff">
    <nav>{labels.slice(0,3).map((label,i) =>
      <button class={i===2?'wide-mode':''} aria-pressed={String(mode()===i)} onClick={() => setMode(i)}>{label}</button>)}
      <button onClick={xml}>XML diff</button>
    </nav>
    <aside><h3>{labels[3]}</h3><For each={rows}>{row =>
      <button data-row={key(row.after ?? row.before)} aria-pressed={String(selected()?.key===row.key)} onClick={() => choose(row)}>
        {row.mark} {(row.after ?? row.before).name || (ru ? 'Форма' : 'Form')}
      </button>}</For>
      <Show when={payload.incomplete || !rows.length}>
        <p>{payload.identical ? (ru ? 'Содержимое XML совпадает.' : 'XML contents are identical.') : ru ? 'Есть изменения XML вне визуальной модели.' : 'Some XML changes fall outside the visual model.'}</p>
      </Show>
    </aside>
    <section class="diff-previews"><For each={[0,1]}>{i =>
      <Show when={mode()===i || mode()===2}><article><h3>{labels[i]}</h3>
        <Show when={sides[i]} fallback={<p>∅</p>}>{() => <Preview controller={sides[i]}/>}</Show>
      </article></Show>}</For>
    </section>
    <style>{badges}</style>
    <table><thead><tr>{[labels[4],labels[0],labels[1]].map(label => <th>{label}</th>)}</tr></thead>
      <tbody><For each={selected()?.properties ?? []}>{property =>
        <tr>{property.map(value => <td>{value ?? '∅'}</td>)}</tr>}</For></tbody>
    </table>
  </main>;
}
