import { For, Show } from 'solid-js';
import { caption } from './model.mjs';

export function FocusOrder(props) {
  const c = props.controller;
  const text = () => c.state.strings;
  return <section class="form-focus-order" aria-label={text().focusOrder}>
    <header><strong>{text().focusOrder}</strong><span>{text().focusOrderHint}</span></header>
    <Show when={props.nodes.length} fallback={<p>{text().focusOrderEmpty}</p>}>
      <ol><For each={props.nodes}>{node => <li>
        <button type="button" class="form-link" aria-current={c.isSelected(node) ? 'true' : undefined}
          onClick={() => c.showOnForm(node.identity)}>{caption(node, c.state) || node.name}</button>
      </li>}</For></ol>
    </Show>
  </section>;
}
