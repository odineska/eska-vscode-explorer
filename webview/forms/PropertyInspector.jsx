import { For, Show, createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { PropertyPalette } from './PropertyPalette.jsx';
import { PropertyGroups } from './PropertyGroups.jsx';
import { PropertyValue } from './PropertyValue.jsx';
import { FormPropertyChoices, InlineFormProperty, canEditFormProperty, declaredFormProperty, mixedFormProperty, editCategories, formPropertyLabel } from './FormEditorFields.jsx';
import { elementTarget, formCatalogue, formCatalogueKey, commonFormCatalogue, formEditIndex, targetKey } from './editor-model.mjs';
import { DataTypeLabel } from './InspectorLists.jsx';
import { InspectorIcon, InspectorIconButton, dataGlyph, nodeGlyph } from './InspectorIcon.jsx';
import { FORM_NS, key } from './model.mjs';
import { inspectorType, inspectorTypeDetails, technicalType } from './inspector-type.mjs';

const attributes = new Set(['Type', 'DataPath', 'Columns', 'MainAttribute', 'UseAlways', 'CommandName', 'Action', 'ParameterType']);
const behavior = new Set(['Enabled', 'Visible', 'ReadOnly', 'EditMode', 'ChoiceMode', 'AutoFill', 'Use', 'AllowInCustomizableForm']);
const main = new Set(['Name', 'Title', 'Description', 'ToolTip', 'Picture']);

function category(field) {
  const { namespace, name } = field.key;
  if (namespace !== FORM_NS) return 'propertyAdditional';
  if (attributes.has(name)) return 'propertyData';
  if (behavior.has(name)) return 'propertyBehavior';
  if (main.has(name)) return 'propertyMain';
  if (name === 'Events') return 'events';
  if (/^(?:AutoMax|MinWidth|MaxWidth|Width|MinHeight|MaxHeight|Height|Horizontal|Vertical|Group|United|ThroughAlign|TitleLocation)/u.test(name)) return 'propertyLayout';
  return 'propertyAdditional';
}

function DeclaredProperties(props) {
  const groups = createMemo(() => {
    const result = new Map();
    for (const field of props.fields) {
      const group = category(field);
      if (!result.has(group)) result.set(group, []);
      result.get(group).push(field);
    }
    return result;
  });
  const state = props.state;
  const source = field => {
    if (!props.locate || state.phase !== 'ready') return;
    const occurrence = props.fields.slice(0, props.fields.indexOf(field))
      .filter(item => item.key.name === field.key.name && item.key.namespace === field.key.namespace).length;
    props.locate({ kind: 'property', property: field.key, occurrence });
  };
  return <For each={['propertyMain', 'propertyLayout', 'propertyBehavior', 'propertyData', 'events', 'propertyAdditional']}>{group =>
    <Show when={groups().get(group)?.length}>
      <table class="form-properties"><tbody>
      <tr class="form-declared-category"><th colspan="2">{state.strings[group]}</th></tr>
      <For each={groups().get(group)}>{field => <tr tabindex={props.locate ? 0 : undefined}
        data-property-name={field.key.name} data-property-namespace={field.key.namespace ?? ''} data-palette-source="declared"
        title={`{${field.key.namespace ?? ''}}${field.key.name}`}
        onKeyDown={event => {
          if (event.target === event.currentTarget && props.locate && ['F12', 'Enter'].includes(event.key)) { event.preventDefault(); source(field); }
        }}>
        <th>{field.caption?.[state.locale.startsWith('ru') ? 'ru-RU' : 'en-US'] ?? field.key.name}</th>
        <td><PropertyValue field={field} state={state}/></td>
      </tr>}</For>
      </tbody></table>
    </Show>
  }</For>;
}

function TypeDetails(props) {
  const strings = () => props.state.strings;
  const technical = createMemo(() => technicalType(props.field, props.valueType));
  const [open, setOpen] = createSignal(false);
  const members = () => inspectorTypeDetails(props.field, props.valueType, props.state.locale, strings());
  return <Show when={technical()}><details class="form-type-details" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{strings().fullType}</summary>
    <Show when={open()}>
      <ul class="form-type-members" aria-label={strings().fullType}>
        <For each={members()}>{member => <li class="form-type-member">
          <div class="form-type-member-title">
            <InspectorIcon name="data"/>
            <div class="form-truncate" title={[member.category, member.label].filter(Boolean).join('.')}>
              <Show when={member.category}><small>{member.category}.</small></Show><strong>{member.label}</strong>
            </div>
          </div>
          <Show when={member.facts.length}><dl class="form-type-facts">
            <For each={member.facts}>{fact => <div><dt>{fact.label}</dt><dd>{fact.value}</dd></div>}</For>
          </dl></Show>
        </li>}</For>
      </ul>
      <div class="form-type-source">
        <details><summary>{strings().technicalType}</summary><pre tabindex="0">{technical()}</pre></details>
        <InspectorIconButton icon="copy" label={strings().copyType} onClick={() => props.copy(technical())}/>
      </div>
    </Show>
  </details></Show>;
}

export function PropertyInspector(props) {
  const c = props.controller, state = c.state;
  const node = () => props.selected?.node ?? state.model.root;
  const data = () => props.activeData;
  const related = () => props.relatedData;
  const type = createMemo(() => {
    const row = data() ?? related();
    if (row?.type) return row.type;
    if (data() || !props.selected?.binding) return undefined;
    return inspectorType(undefined, node().presentation.valueType, state.locale, state.strings);
  });
  const handlers = createMemo(() => state.handlerNavigation ? props.index.handlers.get(data()?.id ?? node().key) ?? [] : []);
  const palette = createMemo(() => !data() && state.palette?.revision === state.revision && state.palette?.formSessionId === state.formSessionId
    && key({identity: state.palette.identity}) === node().key ? state.palette : null);
  const locate = target => c.post({ type: 'locate', revision: state.revision, formSessionId: state.formSessionId,
    target: { ...target, identity: node().identity } });
  const openHandler = index => c.post({ type: 'handler', index, revision: state.revision, formSessionId: state.formSessionId });

  const paletteHandlers = createMemo(() => {
    const links = new Map();
    for (const row of palette()?.rows ?? []) {
      const value = row.value;
      if (value.kind !== 'declaredEvent') continue;
      const field = node().properties[value.propertyIndex];
      const name = field?.value.fields?.[value.entryIndex]?.value.text.trim();
      if (name === undefined) continue;
      const origin = field.origin;
      const link = handlers().find(({ handler }) => row.id === `platform:${handler.event}`
        && handler.name === name && handler.origin.source === origin.source
        && handler.origin.range.start === origin.range.start && handler.origin.range.end === origin.range.end);
      if (link) links.set(row.id, link);
    }
    return links;
  });
  const extraHandlers = createMemo(() => {
    const linked = new Set([...paletteHandlers().values()].map(entry => entry.index));
    return handlers().filter(entry => !linked.has(entry.index));
  });
  const [usageLimit, setUsageLimit] = createSignal(40);
  createEffect(() => data()?.id, () => { setUsageLimit(40); });
  const usages = createMemo(() => {
    const row = data();
    if (row?.section === 'attributes') return props.index.usages.get(row.path) ?? [];
    if (row?.section === 'commands') return props.index.commandUses.get(row.name) ?? [];
    return [];
  });
  const kind = () => {
    const row = data();
    if (row) return state.strings[row.section === 'commands' ? 'commandKind' : row.section === 'parameters' ? 'parameterKind'
      : row.main ? 'primaryAttribute' : row.depth ? 'dataField' : 'attributeKind'];
    return state.strings[`elementKind.${node().kind}`] ?? node().kind ?? node().xmlName.name;
  };
  const path = () => data()?.path ?? props.selected?.path;
  const label = () => data()?.label ?? props.selected?.label ?? state.strings.form;
  const contextPath = () => {
    const value = data()?.displayPath ?? path();
    return value && value !== label() ? value : '';
  };
  const typeSource = () => data() ?? related();
  const contextFields = createMemo(() => {
    const row = data();
    return row?.definition?.properties.filter(field => field !== row.typeField) ?? [];
  });
  const schema = () => state.editSchema;
  const editIndex = createMemo(() => formEditIndex(schema()));
  const editNode = createMemo(() => editIndex().get(targetKey(props.editTarget)));
  const locale = () => state.locale.startsWith('ru') ? 'ru-RU' : 'en-US';
  const selection = createMemo(() => data() ? [] : c.selectedNodes());
  const multi = () => selection().length > 1;
  const selectedEdits = createMemo(() => multi()
    ? selection().map(node => editIndex().get(targetKey(elementTarget(node, state.model.root)))).filter(Boolean)
    : [editNode()].filter(Boolean));
  const commonFields = createMemo(() => multi() ? commonFormCatalogue(schema(), selectedEdits()) : undefined);
  const [overridden,setOverridden] = createSignal(false);
  const catalog = createMemo(() => formCatalogue(schema(), editNode()));
  function availableForSelection(field) {
    const edit = editNode();
    if (!edit || !canEditFormProperty(edit, field, declaredFormProperty(edit, field))) return false;
    if (!multi()) return true;
    if (field.source !== 'property' || field.name === 'Name') return false;
    const nodes = selectedEdits();
    if (nodes.length !== selection().length || !commonFields().has(formCatalogueKey(field))) return false;
    return nodes.every(node => canEditFormProperty(node, field, declaredFormProperty(node, field)));
  }
  const fields = createMemo(() => {
    if (!state.authoring || !editNode()) return new Map();
    return new Map(catalog().filter(availableForSelection).map(field => [field.id, field]));
  });
  const titleField = createMemo(() => !data() && editNode()?.target.kind === 'element'
    ? [...fields().values()].find(field => field.source === 'property' && field.name === 'Title'
      && ['localized', 'text'].includes(field.editor)) : undefined);
  const editTitle = () => {
    const field = titleField();
    if (!field || !c.writable() || c.edit()) return false;
    c.revealProperty(field.id);
    return true;
  };
  onCleanup(c.registerTitleEditor(editTitle));
  const dataPaths = createMemo(() => [...props.index.byData.values()].filter(row => row.section === 'attributes').map(row => row.path));
  const editField = id => fields().get(id.replace(/^platform:/, ''));
  const preferences = () => ({ node: editNode(), schema: schema(), locale: locale(), strings: state.strings });
  const editableHandler = field => state.handlerAuthoring && handlers().filter(item => item.handler.event === field.name).length <= 1
    && (field.source === 'event'
    || editNode()?.target.kind === 'command' && field.name === 'Action');
  const mixed = field => multi() && mixedFormProperty(selectedEdits(), field);
  const PropertyControl = controlProps => {
    const field = controlProps.field;
    return <div class="form-property-control">
      <Show when={mixed(field)}><span class="form-mixed-value">{state.strings.editMixed}</span></Show>
      <InlineFormProperty controller={c} field={field} schema={schema()} node={editNode()} nodes={selectedEdits()} hasOverrides={selectedEdits().some(node => !!declaredFormProperty(node, field))}
        typeLabel={type()?.label} locale={locale()} model={state.model} strings={state.strings}/>
      <Show when={editableHandler(field)}><InspectorIconButton icon="xml" action="handler"
        label={state.strings.editHandler} disabled={!c.writable()}
        onClick={() => c.editHandler(editNode().target, field.name)}/></Show>
    </div>;
  };
  const control = field => <PropertyControl field={field}/>;
  const paletteFields = createMemo(() => new Set((palette()?.rows ?? [])
    .filter(row => row.available !== false)
    .map(row => row.id.replace(/^platform:/, ''))));
  const frequent = createMemo(() => {
    if (data() || !state.authoring) return [];
    const kind = node().kind;
    const byKind = kind === 'Table' ? ['DataPath', 'ReadOnly', 'CommandBarLocation']
      : kind?.endsWith('Group') ? ['Group', 'ShowTitle']
      : kind?.endsWith('Field') ? ['DataPath', 'ReadOnly'] : [];
    return ['Name', 'Title', ...byKind, 'Visible'].filter(id => fields().has(id));
  });
  const included = id => !overridden() || selectedEdits().some(node => !!declaredFormProperty(node, fields().get(id)));
  const commandSetField = () => !data() ? fields().get('CommandSet') : undefined;
  const additionalField = field => field.name !== 'CommandSet' && !frequent().includes(field.id) && !paletteFields().has(field.id);
  const hasAdditionalFields = () => [...fields().values()].some(additionalField);
  const sidebarForm = (visible = () => true) => <Show when={fields().size}>
    <For each={editCategories}>{category => {
      const items = () => catalog().filter(field => field.name !== 'CommandSet' && field.category === category && !frequent().includes(field.id) && fields().has(field.id) && visible(field) && (!overridden() || selectedEdits().some(node=>!!declaredFormProperty(node,field))));
      return <Show when={items().length}><details class="form-property-section"><summary>{state.strings['edit.category.' + category]}</summary><table class="form-properties"><tbody>
        <For each={items()}>{field => <tr><th>{formPropertyLabel(field, preferences())}</th><td>{control(field)}</td></tr>}</For>
      </tbody></table></details></Show>;
    }}</For>
  </Show>;
  let scroll;
  createEffect(() => {
    const id = c.propertyReveal();
    // Retry after the selected node's asynchronous palette is published.
    const resolvedPalette = palette();
    fields();
    return id && (!state.authoring || data() || resolvedPalette) ? id : undefined;
  }, id => {
    if (!id || !scroll) return;
    let current = true;
    queueMicrotask(() => {
      if (!current) return;
      const escaped = CSS.escape(id);
      const row = scroll.querySelector('[data-edit-field="' + escaped + '"], [data-palette-id="platform:' + escaped
        + '"], [data-property-name="' + escaped + '"]');
      if (!row) return;
      for (let section = row.parentElement; section; section = section.parentElement) {
        if (section.tagName === 'DETAILS') section.open = true;
      }
      const edit = row.matches('[data-edit-field]') ? row : row.querySelector('[data-edit-field]');
      const field = edit?.querySelector('input, select, summary') ?? row;
      field.scrollIntoView({ block: 'nearest' });
      if (!field.hasAttribute('tabindex') && field === row) field.tabIndex = -1;
      field.focus({ preventScroll: true });
      c.revealProperty('');
    });
    return () => { current = false; };
  });
  const canAuthorExtra = entry => state.handlerAuthoring && state.authoring && editNode()
    && handlers().filter(item => item.handler.event === entry.handler.event).length === 1;
  const canShow = () => !data() && node().presentation.displayed !== false;
  const canLocate = () => state.phase === 'ready' && (!data() || props.canLocateData(data()));

  return <section class="form-pane form-pane--properties" aria-label={state.strings.properties}>
    <header class="form-pane-heading"><h2>{state.strings.properties}</h2>
      <Show when={state.authoring}><label class="form-overrides"><input type="checkbox" checked={overridden()} onChange={event=>setOverridden(event.currentTarget.checked)}/>{state.strings.editOverridden}</label></Show>
    </header>
    <div ref={scroll} class="form-table-scroll form-property-scroll">
      <div class="form-property-context">
        <div class="form-context-kind"><InspectorIcon name={data() ? dataGlyph(data(), props.index) : nodeGlyph(node().kind)}/>{kind()}</div>
        <h3 title={path() ?? data()?.name ?? label()}>{label()}</h3>
        <Show when={contextPath()}><div class="form-context-path" title={path()}>{contextPath()}</div></Show>
        <div class="form-tools form-property-actions" role="group" aria-label={state.strings.editActions}>
          <Show when={titleField()}><button type="button" class="form-icon-button" data-edit-action="editTitle" disabled={!c.writable()} aria-keyshortcuts="F2"
            title={`${state.strings.editTitle} (F2)`} aria-label={state.strings.editTitle} onClick={editTitle}><InspectorIcon name="edit"/></button></Show>
          <Show when={canShow()}><InspectorIconButton icon="preview" label={state.strings.showOnForm} onClick={() => props.showOnForm(node())}/></Show>
          <Show when={canLocate()}><InspectorIconButton icon="xml" label={state.strings.source} onClick={() => data() ? props.locateData(data()) : locate({ kind: 'element' })}/></Show>
          <Show when={!data() && !related() && node().presentation.binding}><InspectorIconButton icon="link" label={state.strings.binding} onClick={() => locate({ kind: 'binding' })}/></Show>
        </div>
      </div>
      <Show when={usages().length}><section class="form-usage-list" aria-label={state.strings.usages}>
        <h4>{state.strings.usages} <span>{usages().length}</span></h4>
        <For each={usages().slice(0, usageLimit())}>{row =>
          <button type="button" class="form-link" title={row.path} onClick={() => props.showElement(row)}>
            <InspectorIcon name={nodeGlyph(row.node.kind)}/><span class="form-truncate">{row.label}</span>
          </button>
        }</For>
        <Show when={usages().length > usageLimit()}>
          <button type="button" class="form-link" onClick={() => setUsageLimit(limit => limit + 40)}>{state.strings.moreUses}</button>
        </Show>
      </section></Show>
      <Show when={data()?.id ?? node().key} keyed>{_selection =>
      <PropertyGroups wide={props.detached}>
        <Show when={frequent().some(included)}>
          <section class="form-frequent"><h4>{state.strings.propertyFrequent}</h4>
            <table class="form-properties"><tbody><For each={frequent().filter(included)}>{id =>
              <tr><th>{formPropertyLabel(fields().get(id), preferences())}</th><td><PropertyControl field={fields().get(id)}/></td></tr>
            }</For></tbody></table>
          </section>
        </Show>
        {/* Schema controls stay mounted while the asynchronous native palette is refreshed. */}
        <Show when={commandSetField() && (!overridden() || selectedEdits().some(node => !!declaredFormProperty(node, commandSetField())))}>
          <table class="form-properties"><tbody><tr>
            <th>{formPropertyLabel(commandSetField(), preferences())}</th><td><PropertyControl field={commandSetField()}/></td>
          </tr></tbody></table>
        </Show>
        <Show when={!multi() && !overridden() && !data() && palette()?.rows} fallback={<>
          <Show when={multi() || overridden() || data() || palette() || !state.authoring}>{sidebarForm()}</Show>
          <Show when={!multi() && !overridden()}><DeclaredProperties fields={(data() ? contextFields() : node().properties).filter(field => !fields().has(field.key.name))}
            state={state} locate={data() ? undefined : locate}/></Show>
        </>}>
          <PropertyPalette palette={palette()} node={node()} state={state} locate={locate}
            exclude={row => frequent().includes(row.id.replace(/^platform:/, '')) || !!commandSetField() && row.id === 'platform:CommandSet'}
            field={editField} control={control} handlers={paletteHandlers()} openHandler={openHandler} editableHandler={editableHandler}/>
          <Show when={hasAdditionalFields()}><details class="form-property-record form-extra-properties">
            <summary>{state.strings.editAdditionalSettings}</summary>
            {sidebarForm(additionalField)}
          </details></Show>
        </Show>
        <Show when={extraHandlers().length}><table class="form-properties"><tbody>
          <tr class="form-declared-category"><th colspan="2">{state.strings.events}</th></tr>
          <For each={extraHandlers()}>{entry =>
            <tr class="form-event"><th>{entry.handler.caption?.[locale()] ?? state.editSchema?.propertyCaptions?.[entry.handler.event]?.[locale()] ?? entry.handler.event}</th><td><button class="form-handler" type="button"
              title={state.strings[canAuthorExtra(entry) ? 'editHandler' : 'handler']}
              disabled={canAuthorExtra(entry) && !c.writable()}
              onClick={() => canAuthorExtra(entry) ? c.editHandler(editNode().target, entry.handler.event) : openHandler(entry.index)}>{entry.handler.name}</button></td></tr>
          }</For>
        </tbody></table></Show>
      </PropertyGroups>
      }</Show>
      <div class="form-property-facts">
        <Show when={!data() && props.selected?.binding}><dl class="form-context-facts"><div>
          <dt>{state.strings.dataPath}</dt>
          <dd><Show when={related()} fallback={<code>{props.selected.binding}</code>}>
            <button type="button" class="form-handler" title={`${state.strings.showInData} · ${props.selected.binding}`} onClick={() => props.showData(related())}>{related().displayPath}</button>
          </Show></dd>
        </div></dl></Show>
        <Show when={!data() && props.selected?.command && related()}><button type="button" class="form-handler" onClick={() => props.showData(related())}>{related().name}</button></Show>
        <Show when={data()?.action}><dl class="form-context-facts"><div><dt>{state.strings.action}</dt><dd>{data().action}</dd></div></dl></Show>
        <Show when={type()}><dl class="form-context-facts"><div><dt>{state.strings.type}</dt><dd><DataTypeLabel type={type()} pluralRules={props.pluralRules} strings={state.strings}/></dd></div></dl>
          <TypeDetails state={state} field={typeSource()?.typeField} valueType={typeSource()?.valueType ?? (!data() ? node().presentation.valueType : undefined)} copy={props.copy}/>
        </Show>
      </div>
      <Show when={state.authoring && schema()}><FormPropertyChoices schema={schema()} paths={dataPaths()}/></Show>
    </div>
  </section>;
}
