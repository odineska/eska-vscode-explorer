import { For, Show, createMemo, createSignal, onSettled } from 'solid-js';
import { InspectorIcon, nodeGlyph } from './InspectorIcon.jsx';

const groups = ['paletteLayout', 'paletteFields', 'paletteCommands', 'paletteDecorations'];

function category(kind) {
  if (['UsualGroup', 'Pages', 'Page', 'ColumnGroup'].includes(kind)) return 'paletteLayout';
  if (['Button', 'ButtonGroup', 'CommandBar', 'Popup'].includes(kind)) return 'paletteCommands';
  return kind.endsWith('Field') || kind === 'Table' ? 'paletteFields' : 'paletteDecorations';
}

export function ElementPalette(props) {
  const c = props.controller, state = c.state, s = state.strings;
  const [query, setQuery] = createSignal('');
  const kinds = createMemo(() => [...new Set(Object.values(state.formLayout ?? {}).flat())].sort().join(' '));
  const entries = createMemo(() => {
    const collator = new Intl.Collator(state.locale);
    return kinds().split(' ').filter(Boolean).map(kind => ({ kind, label: s[`elementKind.${kind}`] ?? kind, category: category(kind) }))
      .sort((a, b) => collator.compare(a.label, b.label));
  });
  const filtered = createMemo(() => {
    const terms = query().trim().toLocaleLowerCase(state.locale).split(/\s+/u);
    return entries().filter(item => {
      const text = `${item.label} ${item.kind} ${s[item.category]}`.toLocaleLowerCase(state.locale);
      return terms.every(term => text.includes(term));
    });
  });
  let search;
  onSettled(() => { search.focus(); });
  return <section id="form-element-palette" class="form-element-palette" data-form-element-palette aria-label={s.elementPalette}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); event.stopPropagation(); props.close(); }
    }}>
    <div class="form-palette-search">
      <InspectorIcon name="search"/>
      <input type="search" ref={search} aria-label={s.paletteSearch} placeholder={s.paletteSearch}
        value={query()} onInput={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
          if (event.key !== 'Enter' || event.isComposing || event.repeat) return;
          const [item, second] = filtered().filter(item => c.drag.selectedInsertion(item.kind));
          if (item && !second) { event.preventDefault(); c.drag.addKind(item.kind); }
        }}/>
    </div>
    <div class="form-palette-scroll">
      <Show when={filtered().length} fallback={<div class="form-list-empty">{s.noMatches}</div>}>
        <For each={groups}>{group => {
          const items = createMemo(() => filtered().filter(item => item.category === group));
          return <Show when={items().length}>
            <h3>{s[group]}</h3>
            <ul><For each={items()}>{item => {
              const place = createMemo(() => c.drag.selectedInsertion(item.kind));
              const hint = () => place() ? s.paletteInsert.replace('{0}', item.label).replace('{1}', place().label)
                : s.paletteDrag.replace('{0}', item.label);
              return <li data-form-palette-kind={item.kind} draggable={String(c.writable() && !c.edit())} title={hint()}>
                <InspectorIcon name={nodeGlyph(item.kind)}/>
                <span class="form-truncate">{item.label}</span>
                <button type="button" class="form-icon-button" data-edit-action="insertElement" aria-label={hint()}
                  disabled={!place()} onClick={() => c.drag.addKind(item.kind)}><InspectorIcon name="add"/></button>
              </li>;
            }}</For></ul>
          </Show>;
        }}</For>
      </Show>
    </div>
  </section>;
}
