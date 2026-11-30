import { createMemo, For, Show } from 'solid-js';

/** Configuration choices supplement manual references and literal editing. */
export function StyleItemChoice(props) {
  const items = createMemo(() => (props.items ?? []).filter(item => item.kind === props.kind));
  const label = () => props.kind === 'color' ? props.strings.editStyleColor : props.strings.editStyleFont;
  return <Show when={items().length}>
    <select class="form-style-item-choice" aria-label={label()}
      value={items().some(item => 'style:' + item.name === props.value) ? props.value : ''}
      onChange={event => { if (event.currentTarget.value) props.change(event.currentTarget.value); }}>
      <option value="" disabled>{label()}</option>
      <For each={items()}>{item => <option value={'style:' + item.name} selected={'style:' + item.name === props.value}>{item.name}</option>}</For>
    </select>
  </Show>;
}
