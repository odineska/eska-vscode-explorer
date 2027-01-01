import { constructorScopeLabel } from '../../out/query/scope-label.js';
import { revealMark } from '../../resources/query/text.mjs';
import { createEffect, createMemo, createSignal, For, onSettled, Show, untrack } from 'solid-js';
import { iconElement } from '../ui/icons.mjs';
import { Button, Toolbar } from '../ui/controls.jsx';

/** Rust supplies every statement, capability and selection; this frame stores presentation only. */
export function ConstructorApp(props) {
  const view = props.view, controller = props.controller;
  const labels = () => view()?.state.labels ?? {};
  const locked = () => !view() || view().state.busy || view().state.paused;
  const child = () => !!view()?.child;
  const label = page => page === 'index' ? labels().indexes : page === 'text' ? labels().text : labels()[page];
  const activate = page => { if (!locked() && !child()) controller.activate(page); };
  const position = () => view()?.pages.indexOf(view().page) ?? 0;
  let preview, text, fullText, lastPaint, mounted, sectionMenu;
  const [previewMode,setPreviewMode]=createSignal('text');
  const [textScope,setTextScope]=createSignal('operator');
  const unified=()=>view()?.page==='workspace';
  const issues=()=>view()?.state.model.issues??[];
  function showDiagnostics(){setPreviewMode('diagnostics');if(preview&&!preview.open)controller.layout.togglePreview();}
  function DiagnosticList(){
    return <div class="workspace-diagnostics" role="list"><Show when={issues().length} fallback={labels().workspaceNoIssues}>
      <For each={issues()}>{issue=>{
        const target=()=>view().state.model.scopes?.[issue.scope]?.branches[0];
        const description=()=>issue.code==='union_field_count'?labels().unionMismatch:`${labels().packageIssue}: ${issue.table}${issue.column?'.'+issue.column:''}`;
        return <div role="listitem" class="workspace-diagnostic-row">
          <Show when={target()!==undefined} fallback={<span>{description()}</span>}>
            <Button quiet class="workspace-diagnostic-link" disabled={locked()||child()} onClick={()=>navigate(target())}>
              <span>{description()}</span><small>{constructorScopeLabel(view().state.model,target(),labels())}</small>
            </Button>
          </Show>
        </div>;
      }}</For>
    </Show></div>;
  }
  function showParameters(){setPreviewMode('parameters');if(!view().state.parameterView)controller.post({type:'queryParameters'});}

  // Existing checked editor widgets are leaf components. A busy publication never destroys their inputs.
  const panes = createMemo(previous => {
    const current = view();
    if (!current || current.state.busy) return previous;
    if (previous?.key === current.bodyKey) return previous;
    if (!previous || mounted === previous.key) controller.layout.capture();
    return { key: current.bodyKey, nodes: untrack(() => controller.panes()) };
  });
  const scope = () => view()?.state.model.scopes?.[view().scope?.scope];
  const statements = () => {
    const state = view()?.state;
    return state?.model.scopes ? state.model.scopes.filter(s => s.parent === null).map(s => state.model.statements[s.branches[0]]) : state?.model.statements ?? [];
  };
  const navigate = value => { if (!locked() && !child()) controller.navigate(Number(value)); };

  function locate(node) {
    const selection = window.getSelection();
    if (!node || !selection?.focusNode || !node.contains(selection.focusNode)) return;
    const range = document.createRange(); range.setStart(node, 0); range.setEnd(selection.focusNode, selection.focusOffset);
    controller.post({type:'locate', target:{kind:'offset',offset:Number(node.dataset.previewOffset??0)+range.cloneContents().textContent.length},navigate:true});
  }

  const linkedModel = createMemo(() => view()?.state.features.linkedText ? view().state.model : undefined);
  const fragments = createMemo(() => linkedModel() ? (linkedModel().statements ?? []).flatMap(owner => owner.clauses.flatMap(clause => clause.items.map(item => ({
    selection:{statement:owner.index,clause:clause.index,item:item.index},range:item.range
  })))).sort((a,b) => a.range.start-b.range.start) : []);

  /** Navigation follows core ranges and identities, without inspecting query tokens. */
  function TextNavigation(props) {
    const move = direction => {
      const items=fragments(), at=items.findIndex(item => item.range.start === view().state.location?.range.start);
      const index=at<0 ? direction<0 ? items.length-1 : 0 : (at+direction+items.length)%items.length;
      controller.post({type:'locate',target:{kind:'item',selection:items[index].selection},navigate:true});
    };
    return <Show when={view().state.features.linkedText}><Toolbar class="text-navigation" label={labels().textTools}>
      <Button quiet class="locate-query-text" disabled={locked() || child()} onMouseDown={event => event.preventDefault()} title={labels().findInModel} aria-label={labels().findInModel} onClick={() => locate(props.target())}>{unified()?iconElement('locate'):labels().findInModel}</Button>
      <Button quiet class="text-fragment" disabled={locked() || child() || !fragments().length} title={labels().previousFragment} aria-label={labels().previousFragment} onClick={() => move(-1)}>{unified()?iconElement('left'):labels().previousFragment}</Button>
      <Button quiet class="text-fragment" disabled={locked() || child() || !fragments().length} title={labels().nextFragment} aria-label={labels().nextFragment} onClick={() => move(1)}>{unified()?iconElement('right'):labels().nextFragment}</Button>
    </Toolbar></Show>;
  }

  function ParameterNavigation(){
    const value=()=>view().state.parameterView;
    const read=(offset=0,name)=>controller.post({type:'queryParameters',offset,...(name===undefined?{}:{name})});
    return <Show when={value()}>
      <section class="query-parameter-panel" aria-label={labels().queryParameters}>
        <Toolbar label={labels().queryParameters}>
          <Show when={value().name!==undefined} fallback={<strong>{labels().queryParameters} ({value().page.total})</strong>}>
            <Button quiet class="parameter-back" disabled={locked()} onClick={()=>read()}>{labels().parameterBack}</Button>
            <strong>&amp;{value().name} · {labels().parameterOccurrences}: {value().page.total}</strong>
          </Show>
          <Button quiet class="parameter-close" disabled={locked()} onClick={()=>controller.post({type:'closeParameters'})}>{labels().parameterClose}</Button>
        </Toolbar>
        <div class="query-parameter-list">
          <For each={value().page.names}>{item=><Button quiet class="parameter-name" disabled={locked()} onClick={()=>read(0,item.name)}>&amp;{item.name} ({item.count})</Button>}</For>
          <For each={value().page.occurrences}>{(hit,index)=><Button quiet class="parameter-occurrence" disabled={locked()||hit.statement===null} onClick={()=>controller.post({type:'locate',target:{kind:'range',range:hit.range},navigate:false})}>{value().offset+index()+1}. {view().state.model.text.slice(hit.utf16.start,hit.utf16.end)} · {labels().statement} {hit.statement===null?'—':hit.statement+1}</Button>}</For>
          <Show when={!value().page.total}><p class="empty">{labels().noQueryParameters}</p></Show>
        </div>
        <Show when={value().offset>0||value().page.nextOffset!==null}><Toolbar label={labels().queryParameters}>
          <Button quiet class="parameter-prev" disabled={locked()||!value().offset} onClick={()=>read(Math.max(0,value().offset-128),value().name)}>{labels().parameterPreviousPage}</Button>
          <Button quiet class="parameter-next" disabled={locked()||value().page.nextOffset===null} onClick={()=>read(value().page.nextOffset,value().name)}>{labels().parameterNextPage}</Button>
        </Toolbar></Show>
      </section>
    </Show>;
  }

  createEffect(() => ({ current: view(), body: panes(), textScope:textScope() }), ({ current, body, textScope:scopeMode }) => {
    if (!current) return;
    const paint = `${current.state.model.revision}:${current.state.location?.serial ?? ''}:${current.page}:${current.selected}:${scopeMode}:${current.highlightSerial??0}`;
    if (paint !== lastPaint) {
      if (text) {controller.paintText(text,{syntax:current.page==='workspace',operator:current.page==='workspace'&&scopeMode==='operator'});if(current.page==='workspace')queueMicrotask(()=>revealMark(text));}
      if (fullText) { controller.paintText(fullText); if(current.page==='text'&&current.state.parameterView&&current.state.location)queueMicrotask(()=>revealMark(fullText)); }
      lastPaint = paint;
    }
    let pending = true;
    queueMicrotask(() => {
      if (!pending || view() !== current) return;
      if (!current.state.busy) controller.overlays();
      else for (const dialog of document.querySelectorAll('#root > :not(.constructor-shell)')) dialog.inert = true;
      if (body && mounted !== body.key) { controller.layout.mount(current.selected, current.page, current.state.labels); mounted = body.key; }
      if (preview && current.page === 'text') preview.hidden = true;
      else if (preview) preview.hidden = false;
    });
    return () => { pending = false; };
  });
  onSettled(() => () => controller.dispose());

  return <div class={unified()?"constructor-shell unified":"constructor-shell"} onKeyDown={event => {
    if (child() || locked()) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault(); if (!view().state.model.issues?.length && view().state.model.writable) controller.post({type:'apply'});
    }
  }}>
    <Show when={view()}>
      <header class="workspace-chrome">
        <Button id="tab-workspace" class="workspace-home" aria-selected={String(unified())} disabled={locked()||child()} onClick={()=>activate('workspace')}>{labels().workspace}</Button>
        <details class="workspace-section-menu" ref={sectionMenu}>
          <summary>{labels().workspaceSections} <span aria-hidden="true">▾</span></summary>
          <nav class="tabs workspace-section-options" role="tablist" aria-label={labels().sections}>
            <For each={view().pages.filter(page=>page!=='workspace')}>{page=><Button role="tab" id={`tab-${page}`} aria-controls="query-page" aria-selected={String(view().page===page)} disabled={locked()||child()} onClick={()=>{activate(page);if(sectionMenu)sectionMenu.open=false;}}>{label(page)}</Button>}</For>
          </nav>
        </details>
        <Show when={!unified()}><span class="workspace-focus-label">{label(view().page)}</span></Show>
        <span class="workspace-grow" />
        <Show when={view().state.features.constructorFormatting}><Button quiet class="workspace-format format-query" title={labels().formatQuery} aria-label={labels().formatQuery} disabled={locked()||child()||!view().state.model.writable} onClick={()=>controller.post({type:"format"})}>{iconElement("format")}</Button></Show><Show when={unified()}><Button quiet class="workspace-detach" title={view().detached?labels().dockPreview:labels().detachPreview} aria-label={view().detached?labels().dockPreview:labels().detachPreview} disabled={locked()||child()} onClick={()=>controller.detachPreview()}>{iconElement(view().detached?'dock':'detach')}</Button><Button quiet class="workspace-library-toggle" disabled={locked()||child()} onClick={()=>controller.layout.toggleLibrary()}>{labels().workspaceData}</Button><Button class="workspace-preview-toggle" disabled={locked()||child()} onClick={()=>controller.layout.togglePreview()}>{labels().text}</Button></Show>
      </header>
      <Show when={!unified()&&statements().length > 1 || scope()?.parent != null || scope()?.branches.length > 1}><div class="constructor-context">
        <Show when={scope()?.parent != null} fallback={<label>{labels().statement}
          <select aria-label={labels().statement} disabled={locked() || child()} value={String(scope()?.branches[0] ?? view().selected)} onChange={event => navigate(event.currentTarget.value)}>
            <For each={statements()}>{statement => <option value={String(statement.index)} selected={statement.index === (scope()?.branches[0] ?? view().selected)}>{`${labels().statement} ${(statement.package?.position ?? statement.index) + 1}`}</option>}</For>
          </select>
        </label>}><Button class="back-parent" disabled={locked() || child()} onClick={() => navigate(scope().parent)}>{labels().backParent}</Button></Show>
        <Show when={scope()?.branches.length > 1}><label>{labels().branch}
          <select aria-label={labels().branch} disabled={locked() || child()} value={String(view().selected)} onChange={event => navigate(event.currentTarget.value)}>
            <For each={scope().branches}>{(id,index) => <option value={String(id)} selected={id === view().selected}>{`${labels().branch} ${index() + 1}`}</option>}</For>
          </select>
        </label></Show>
      <Show when={view().state.features.packageTree && view().scope?.path?.length > 1}><nav class="scope-path" aria-label={labels().scopePath}>
        <For each={view().scope.path}>{id => <Button quiet class="scope-crumb" disabled={locked() || child() || id === view().selected} onClick={() => navigate(id)}>{constructorScopeLabel(view().state.model,id,labels())}</Button>}</For>
      </nav></Show>
      </div></Show>
      <Show when={view().error}><div class="error constructor-error" role="alert">{view().error}<Button quiet onClick={() => controller.clearError()}>{labels().close}</Button></div></Show>
      <Show when={view().state.paused}><p class="error" role="status">{view().state.pausedText}</p></Show>
      <Show when={issues().length}>
        <Show when={unified()} fallback={<details class="workspace-issues-legacy"><summary>{labels().workspaceDiagnostics} · {issues().length}</summary><DiagnosticList/></details>}>
          <div class="workspace-issues-summary" role="status"><span>{labels().workspaceIssues}</span><Button quiet class="workspace-issues-open" disabled={locked()||child()} onClick={showDiagnostics}>{labels().workspaceDiagnostics} · {issues().length}</Button></div>
        </Show>
      </Show>
      <div class="constructor-main">
      <div class={unified()?"sections classic-workspace unified-workspace":"sections classic-workspace"} id="query-page" role="tabpanel" aria-labelledby={`tab-${view().page}`}
        inert={locked() || child() && !view().inlineEditing} data-statement={view().selected} data-page={view().page}>
        <Show when={view().page === 'text'} fallback={panes()?.nodes}>
          <section class="query-pane full-text-pane"><h2>{labels().text}</h2>
            <Toolbar label={labels().textTools}>
              <Button class="edit-query-text" disabled={!view().state.model.writable || !view().state.features.linkedText} onClick={() => controller.editText()}>{labels().editText}</Button>
              <Button class="query-diff" disabled={!view().state.features.linkedText} onClick={() => controller.post({type:'textDiff'})}>{labels().diff}</Button>
              <Show when={view().state.features.parameterNavigation}><Button class="query-parameters" onClick={()=>controller.post({type:'queryParameters'})}>{labels().queryParameters}</Button></Show>
              <Button class="query-comments" disabled={!view().state.features.linkedText} onClick={() => controller.post({type:'comments'})}>{labels().comments}</Button>
            </Toolbar>
            <TextNavigation target={() => fullText} />
            <ParameterNavigation />
            <pre ref={node => { fullText = node; queueMicrotask(() => controller.paintText(node)); }} id="query-full-text" tabIndex="0" onDblClick={event => locate(event.currentTarget)} />
          </section>
        </Show>
      </div>
      <details class="query-preview" ref={preview}><summary>{labels().text}</summary>
        <Show when={unified()}>
          <Toolbar class="workspace-preview-tabs" label={labels().textTools}>
            <Button quiet aria-pressed={String(previewMode()==='text')} onClick={()=>setPreviewMode('text')}>{labels().text}</Button>
            <Show when={view().state.features.parameterNavigation}><Button quiet class="query-parameters" aria-pressed={String(previewMode()==='parameters')} disabled={locked()||child()} onClick={showParameters}>{labels().queryParameters}</Button></Show>
            <Button quiet aria-pressed={String(previewMode()==='diagnostics')} onClick={()=>setPreviewMode('diagnostics')}>{labels().workspaceDiagnostics} {view().state.model.issues?.length??0}</Button>
          </Toolbar>
          <Toolbar class="workspace-preview-tools" label={labels().textTools}>
            <Button quiet class="edit-query-text" title={labels().editText} aria-label={labels().editText} disabled={locked()||child()||!view().state.model.writable||!view().state.features.linkedText} onClick={()=>controller.editText()}>{iconElement('edit')}</Button>
            <Button quiet class="query-diff" title={labels().diff} aria-label={labels().diff} disabled={locked()||child()||!view().state.features.linkedText} onClick={()=>controller.post({type:'textDiff'})}>{iconElement('diff')}</Button>
            <Button quiet class="query-comments" title={labels().comments} aria-label={labels().comments} disabled={locked()||child()||!view().state.features.linkedText} onClick={()=>controller.post({type:'comments'})}>{iconElement('comment')}</Button>
          </Toolbar>
          <Show when={previewMode()==='parameters'}><ParameterNavigation /></Show>
          <Show when={previewMode()==='diagnostics'}><DiagnosticList/></Show>
        </Show>
        <Show when={unified()}><div class="workspace-text-scope"><Button quiet class="workspace-preview-operator" aria-pressed={String(textScope()==='operator')} onClick={()=>setTextScope('operator')}>{constructorScopeLabel(view().state.model,view().selected,labels())}</Button><Button quiet class="workspace-preview-package" aria-pressed={String(textScope()==='package')} onClick={()=>setTextScope('package')}>{labels().packages}</Button></div></Show>
        <TextNavigation target={() => text} />
        <pre id="query-text" ref={text} tabIndex="0" aria-label={labels().text} onDblClick={event => locate(event.currentTarget)} />
      </details>
      </div>
      <footer class="constructor-footer">
        <Show when={!unified()}><Button quiet class="text-page-button" disabled={locked() || child()} aria-label={labels().text} onClick={() => activate('text')}>{labels().query}</Button>
        <Button quiet class="catalog-toggle" aria-label={labels().toggleCatalog} disabled={locked() || child()} onClick={() => { controller.layout.preferences.catalogCollapsed = !controller.layout.collapsed(); controller.layout.grid(); controller.layout.save(); }}>{labels().database}</Button></Show>
        <span class="constructor-status" role="status">{view().state.busy ? labels().working : view().state.paused ? view().state.pausedText : !view().state.model.writable ? view().state.reasons.read_only : labels().opened}</span>
        <div class="header-actions eska-toolbar">
          <Show when={!unified()}><Button class="previous-page" disabled={locked() || child() || position() === 0} onClick={() => activate(view().pages[position()-1])}>{labels().previous}</Button>
          <Button class="next-page" disabled={locked() || child() || position() + 1 === view().pages.length} onClick={() => activate(view().pages[position()+1])}>{labels().next}</Button></Show>
          <Button primary title={labels().apply} class="constructor-apply" disabled={locked() || child() || !view().state.model.writable || !!view().state.model.issues?.length}
            onClick={() => controller.post({type:'apply'})}>{unified()?labels().workspaceApply:labels().ok}</Button>
          <Button class="constructor-cancel" disabled={view().state.busy || child()} title={labels().cancel} onClick={() => controller.post({type:'cancel'})}>{labels().dismiss}</Button>
        </div>
      </footer>
    </Show>
  </div>;
}
