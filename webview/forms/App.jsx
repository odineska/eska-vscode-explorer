import { openStructuralMenu } from './structural-menu.mjs';
import { Show, createSignal, createMemo, createEffect, onSettled, untrack } from 'solid-js';
import { PreviewSurface } from './PreviewSurface.jsx';
import { Splitter } from './Splitter.jsx';
import { FormEditor } from './FormEditor.jsx';
import { Inspector } from './Inspector.jsx';
import { inspectorLayout } from './inspector-layout.mjs';
import { indexInspector } from './inspector-model.mjs';
import { elementTarget } from './editor-model.mjs';
import { createFormDrag, formAddPlacement } from './form-drag.mjs';
import { FormMenu, createFormMenu } from './FormMenu.jsx';
import { FormToolbar } from './FormToolbar.jsx';

export function App(props) {
  const c = props.controller, state = c.state;
  let shell, toolbar, status;
  // The same revision-scoped index serves the inspector and both drag surfaces.
  const index = createMemo(() => {
    state.revision;
    const model = state.model, locale = state.locale;
    return untrack(() => indexInspector(model, locale, state.strings));
  });
  c.structureMenu = (event) => {
    const clicked = event.type === 'contextmenu' && event.target.closest?.('[data-element], [data-form-drop-root]');
    const element = clicked || event.currentTarget.querySelector(`[data-element="${CSS.escape(state.selected ?? '')}"]`)
      || event.currentTarget.querySelector('[data-form-drop-root]');
    const row = element && index().nodes.get(element.dataset.element ?? element.dataset.formDropRoot);
    if (!row) return;
    event.preventDefault(); event.stopPropagation();
    openStructuralMenu(c, index(), row, element, clicked ? { x: event.clientX, y: event.clientY } : undefined);
  };
  const drag = c.drag = createFormDrag(c, index);
  Object.assign(c.dragMessages, {remoteGesture:drag.remoteGesture, placeAttribute:drag.placeAttribute});
  createEffect(() => [state.revision, state.formSessionId, state.model, state.detached, c.writable(), c.edit()],
    drag.clear, { defer: true });
  c.menu = createFormMenu();
  c.registerClipboard(action => {
    const targets = c.selectedNodes(true).map(node=>elementTarget(node,state.model.root)).filter(target=>target?.kind==='element');
    if (!c.writable() || c.edit()) return false;
    const row = index().nodes.get(state.selected);
    const place = row && formAddPlacement(index().nodes,state.model.root,state.formLayout,row);
    if (action==='paste' ? !place : !targets.length) return false;
    c.post({type:'formClipboard',action,...(action==='paste'?{parent:place.parent,before:place.before}:{targets})});
    return true;
  });
  const [size, setSize] = createSignal({ width: 0, height: 0, toolbar: 34, status: 23 });
  const [previewToolbarHeight, setPreviewToolbarHeight] = createSignal(29);
  const inspectors = createMemo(() => inspectorLayout({ ...size(), previewToolbar: previewToolbarHeight() }, state.ui,
    state.role === 'main' && state.detached));
  createEffect(c.previewReveal, request => {
    if (!request) return;
    const frame = requestAnimationFrame(() => {
      const viewport = shell.querySelector('.preview-scroll');
      if (!viewport) return;
      const target = request.endsWith(':root') ? viewport.querySelector('.taxi-form-frame')
        : viewport.querySelector(`[data-element="${CSS.escape(request)}"], [data-column="${CSS.escape(request)}"]`);
      if (target?.getClientRects().length) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  });
  onSettled(() => {
    const measure = () => {
      const next = { width: shell.clientWidth, height: shell.clientHeight,
        toolbar: toolbar.getBoundingClientRect().height, status: status.getBoundingClientRect().height };
      setSize(previous => Object.keys(next).every(key => previous[key] === next[key]) ? previous : next);
    };
    const observer = new ResizeObserver(measure);
    for (const element of [shell, toolbar, status]) observer.observe(element);
    measure();
    return () => { observer.disconnect(); drag.clear(); };
  });
  const statusText = () => {
    const primary = state.notice || state.strings[c.editStatus()];
    const warning = state.phase !== 'loading' && c.nativeText?.failed() ? state.strings.nativeTextApproximate : '';
    // A draft/save notice must not conceal a known difference from native rendering.
    return primary ? (warning ? `${primary} · ${warning}` : primary)
      : (state.phase === 'loading' ? state.strings.loading : warning || (state.authoring ? state.strings.editClean : state.strings.readOnly));
  };
  return <main class="form-shell eska-progress-surface" ref={shell} data-preview-profile={state.profile ?? "taxi-8.3.27"} data-preview-theme={state.ui.previewTheme} data-view-role={state.role} data-form-title={state.title} aria-busy={String(c.busy())}
    onDragStart={drag.start} onDragEnd={drag.clear} onDragOver={drag.over} onDragLeave={drag.leave} onDrop={drag.drop} onKeyDown={c.historyKey}>
    <div class="form-toolbar" ref={toolbar} hidden={state.role !== 'main'}>
      <FormToolbar controller={c} index={index()}/>
    </div>
    <Show when={state.model} fallback={<div class="form-empty" role="status">{state.notice || state.strings.loading}</div>}>
      <Show when={state.role === 'main'}><Inspector controller={c} layout={inspectors()} index={index()}/>
        <Show when={!state.detached}><Splitter label={state.strings.resizeInspector}
          range={{ minimum: inspectors().minimumHeight, maximum: inspectors().maximumHeight }}
          value={() => inspectors().height} change={value => c.ui('upper', Math.max(inspectors().minimumHeight, Math.min(inspectors().maximumHeight, value)))}/>
        </Show>
      </Show>
      <Show when={state.role === 'preview' || !state.detached}><PreviewSurface controller={c} onToolbarResize={setPreviewToolbarHeight}/></Show>
    </Show>
    <FormMenu controller={c.menu}/>
    <Show when={c.edit()} keyed>{draft => <FormEditor controller={c} draft={draft}/>}</Show>
    <footer ref={status} class={{ 'form-status': true, 'form-status--stale': state.phase === 'stale' || state.phase === 'disconnected' }} role="status">
      <span title={statusText()}>{statusText()}</span>
      <span>{state.strings.beta} · {state.profile === 'version-8.5' ? state.strings.interface85 : `1С 8.3.27 · ${state.strings.taxi}`} · {state.os === 'win32' ? 'Windows' : 'Linux'}</span>
    </footer>
  </main>;
}
