import { For, Show, createMemo, createSignal, createEffect, onSettled } from 'solid-js';
import { relationshipValidation } from './relationship-validation.mjs';
import { dataAuthoringStrings } from './DataAuthoring.jsx';

export function Relationships(props) {
  const c = props.controller, s = dataAuthoringStrings(c.state.locale);
  const [problems, setProblems] = createSignal(false);
  const [validation, setValidation] = createSignal(null);
  const [pending, setPending] = createSignal(false);
  let details;
  function validate() {
    setValidation(null); setPending(true);
    c.post({type:'validateRelationships', revision:c.state.revision, formSessionId:c.state.formSessionId});
  }
  createEffect(() => [c.state.revision, c.state.formSessionId], () => {
    setValidation(null); setPending(false);
    if (details?.open) validate();
  });
  onSettled(() => {
    const receive = event => {
      const value = event.data;
      const validation = relationshipValidation(value, c.state.revision, c.state.formSessionId);
      if (!validation) return;
      setValidation(validation);
      setPending(false);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  });
  const broken = item => item.type === 'handler' ? validation()?.get(item.index) === false : !item.target;
  const rows = createMemo(() => {
    const result = [];
    for (const row of props.index.nodes.values()) {
      if (row.binding) result.push({ row, label: row.binding, target: props.index.byData.get('attributes:' + row.binding), type: 'data' });
      if (row.command) result.push({ row, label: row.command, target: props.index.byData.get('commands:' + row.command), type: 'data' });
    }
    for (const [owner, entries] of props.index.handlers) for (const entry of entries) {
      const row = props.index.nodes.get(owner), target = props.index.byData.get(owner);
      result.push({ row, owner: target?.name ?? owner, label: entry.handler.event + ' → ' + entry.handler.name,
        target: entry.handler.origin, type: 'handler', index: entry.index });
    }
    return result.filter(item => !problems() || broken(item));
  });
  return <details class="form-relationships" ref={details} onToggle={() => { if (details.open) validate(); }}><summary>{s.relationships}</summary>
    <label><input type="checkbox" checked={problems()} onChange={event => setProblems(event.currentTarget.checked)}/>{s.brokenLinks}</label>
    <Show when={pending()}><p role="status">{s.validatingLinks}</p></Show>
    <ul><For each={rows()}>{item => <li>
      <button type="button" class="form-link" onClick={() => item.row && c.select(item.row.node, true)}>{item.row?.label ?? item.owner}</button>
      {' → '}<button type="button" class="form-link" disabled={!item.target} onClick={() => item.type === 'handler'
        ? c.post({ type: 'handler', index: item.index, revision: c.state.revision, formSessionId: c.state.formSessionId }) : c.revealData(item.target)}>{item.label}</button>
      <Show when={broken(item)}><span role="status"> · {s.brokenLink}</span></Show>
    </li>}</For></ul>
  </details>;
}
