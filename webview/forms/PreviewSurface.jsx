import { Show, createMemo, createSignal, onSettled } from 'solid-js';
import { ComparisonPreview } from './ComparisonPreview.jsx';
import { PreviewToolbar } from './FormToolbar.jsx';
import { Preview } from './Preview.jsx';
import { FocusOrder } from './FocusOrder.jsx';
import { focusOrder } from './focus-order.mjs';
import { InspectorIcon } from './InspectorIcon.jsx';

/** Window controls stay outside the scrolling form and its measured layout. */
export function PreviewSurface(props) {
  const c = props.controller, state = c.state;
  const detached = () => state.role === 'preview';
  const [comparing, setComparing] = createSignal(false);
  const [comparisonTheme, setComparisonTheme] = createSignal('light');
  const [comparisonWidth, setComparisonWidth] = createSignal(760);
  const [showFocus, setShowFocus] = createSignal(false);
  const focusNodes = createMemo(() => showFocus() ? focusOrder(state.model?.root, state.ui) : []);
  const focusIndices = createMemo(() => new Map(focusNodes().map((node, index) => [node.key, index + 1])));
  const preview = { ...c, focusIndices };
  let surface;
  onSettled(() => {
    if (detached()) return;
    const viewport = surface.querySelector('.preview-scroll');
    const measure = () => surface.style.setProperty('--preview-scrollbar', `${viewport.offsetWidth - viewport.clientWidth}px`);
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    measure();
    return () => observer.disconnect();
  });
  return <>
    <PreviewToolbar controller={c} onResize={props.onToolbarResize} comparing={comparing()} showFocus={showFocus()}
      toggleFocus={() => setShowFocus(show => !show)} toggleComparison={() => setComparing(value => !value)}
      theme={comparisonTheme()} setTheme={setComparisonTheme} width={comparisonWidth()} setWidth={setComparisonWidth}/>
    <div class="form-preview-surface" ref={surface} onContextMenu={c.structureMenu}
      onKeyDown={event => {
        if (comparing() || event.isComposing || event.target.closest('input, textarea, select, button')) return;
        if (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10') c.structureMenu(event);
      }}
      tabindex={state.authoring ? 0 : undefined}>
      <Show when={comparing()} fallback={<>
        <Preview controller={preview}/>
        <Show when={showFocus()}><FocusOrder controller={c} nodes={focusNodes()}/></Show>
      </>}>
        <ComparisonPreview controller={c} theme={comparisonTheme()} width={comparisonWidth()}/>
      </Show>
      <Show when={!detached() && !comparing()}><button type="button" class="form-preview-window" title={state.strings.detach}
        aria-label={state.strings.detach} data-edit-action="detachPreview"
        onClick={() => c.post({ type: 'detach' })} onDblClick={event => event.stopPropagation()}>
        <InspectorIcon name="pip"/>
      </button></Show>
    </div>
  </>;
}
