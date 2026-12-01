import { For, Show, onSettled } from 'solid-js';
import { FormSearch } from './FormSearch.jsx';
import { comparisonStrings } from './ComparisonPreview.jsx';
import { InspectorIcon, InspectorIconButton } from './InspectorIcon.jsx';

export function FormToolbar(props) {
  const c = props.controller, s = c.state.strings;
  function toggle(event) {
    if (c.menu.menu()?.anchor === event.currentTarget) { c.menu.close(); return; }
    const actions = [
      { id: 'appearance', label: s.editAppearance, icon: 'format', disabled: !c.writable(), run: () => c.openEditor('appearance') },
      { id: 'source', label: s.xml, icon: 'xml', run: () => c.post({ type: 'source' }) },
      { id: 'refresh', label: s.refresh, icon: 'reset', run: () => c.post({ type: 'refresh' }) },
    ];
    if (c.state.detached) actions.push(
      { id: 'revealPreview', label: s.revealPreview, icon: 'preview', run: () => c.post({ type: 'revealPreview' }) },
      { id: 'dock', label: s.dock, icon: 'pip', run: () => c.post({ type: 'dock' }) },
    );
    if (c.state.draftStatus?.dirty) actions.push({
      id: 'discard', label: s.editDiscard, icon: 'clear', disabled: c.handlerBusy(), run: () => c.post({ type: 'confirmDiscard' }),
    });
    c.menu.open({ anchor: event.currentTarget, label: s.form, actions });
  }
  return <>
    <FormSearch controller={c} index={props.index}/>
    <InspectorIconButton icon="undo" label={s.editUndo} action="undo" disabled={!c.history().undo || c.replaying() || c.handlerBusy()} onClick={() => c.replayForm('undo')}/>
    <InspectorIconButton icon="redo" label={s.editRedo} action="redo" disabled={!c.history().redo || c.replaying() || c.handlerBusy()} onClick={() => c.replayForm('redo')}/>
    <button type="button" class="form-menu-toggle" data-edit-action="formMenu" aria-haspopup="menu"
      aria-expanded={String(c.menu.menu()?.anchor.dataset.editAction === 'formMenu')} onClick={toggle}>{s.form}<InspectorIcon name="down"/></button>
    <Show when={c.state.draftStatus?.dirty && !c.state.draftStatus?.saving}><InspectorIconButton icon="save" label={s.editSave} action="save"
      disabled={!c.dirty() || c.replaying() || c.handlerBusy() || c.state.draftStatus?.saving || c.state.draftStatus?.conflict} onClick={c.save}/></Show>
  </>;
}

export function PreviewToolbar(props) {
  const c = props.controller, state = c.state, s = state.strings;
  let toolbar;
  onSettled(() => {
    const measure = () => props.onResize(toolbar.getBoundingClientRect().height);
    const observer = new ResizeObserver(measure);
    observer.observe(toolbar);
    measure();
    return () => observer.disconnect();
  });
  return <div class="form-preview-toolbar" ref={toolbar}>
    <span>{s.preview}</span>
    <label class="form-zoom">{s.zoom}<select aria-label={s.zoom} value={state.ui.zoom}
      onChange={event => c.ui('zoom', Number(event.currentTarget.value))}>
      <For each={[50, 75, 100, 125, 150, 200]}>{value => <option value={value}>{value}%</option>}</For>
    </select></label>
    <Show when={state.profile === 'version-8.5'}><label class="form-zoom">{s.previewTheme}<select aria-label={s.previewTheme}
      value={state.ui.previewTheme} onChange={event => c.ui('previewTheme', event.currentTarget.value)}>
      <option value="vscode">{s.previewVscode}</option><option value="light">{s.previewLight}</option><option value="dark">{s.previewDark}</option>
    </select></label></Show>
    <Show when={!props.comparing}>
      <button type="button" data-edit-action="focusOrder" aria-pressed={String(props.showFocus)} onClick={props.toggleFocus}>{s.focusOrder}</button>
      <button type="button" data-edit-action="compareInterfaces" onClick={props.compare}>{comparisonStrings(state.locale).compare}</button>
    </Show>
    <Show when={state.role === 'preview'}><InspectorIconButton icon="pip" label={s.dock} action="dockPreview"
      onClick={() => c.post({ type: 'dock' })}/></Show>
  </div>;
}
