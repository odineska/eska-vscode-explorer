import { TypeLinkField } from './TypeLinkField.jsx';
import { editableTypeLink } from './editor-type-link.mjs';
import { For, Show, createMemo, createSignal, onCleanup, onSettled } from 'solid-js';
import { CORE_NS, XS_NS, addType, defaultLanguage, localized, property, scalar, targetKey } from './editor-model.mjs';
import { StyleItemChoice } from './StyleItemChoice.jsx';
import { FormFontEditor } from './FormFontEditor.jsx';
import { editableFont, fontReferences } from './editor-font.mjs';
import { FORM_NS, color as previewColor } from './model.mjs';
import { FormTypeEditor, formTypeId } from './FormTypeEditor.jsx';
import { editableStructured, patchLocalizedEntry } from './editor-structured.mjs';
import { PictureField, UserVisibilityField } from './FormStructuredFields.jsx';
import { CommandSetField } from './CommandSetField.jsx';
import { editableCommandSet } from './editor-command-set.mjs';

const supported = new Set(['text', 'boolean', 'number', 'localized', 'enum', 'binding', 'reference', 'shortcut', 'color', 'event']);
const typeOptions = [
  [XS_NS, 'string', 'editString'], [XS_NS, 'decimal', 'editNumber'], [XS_NS, 'boolean', 'editBoolean'], [XS_NS, 'dateTime', 'editDate'],
  [CORE_NS, 'ValueTable', 'dataType.ValueTable'], [CORE_NS, 'ValueTree', 'dataType.ValueTree'], [CORE_NS, 'ValueList', 'dataType.ValueList'],
];
export const editCategories = ['main', 'usage', 'appearance', 'layout', 'events'];

export function TypeChoice(props) {
  const choices = createMemo(() => {
    const selected = props.value;
    const result = typeOptions.map(([namespace, name, label]) => ({ key: { namespace, name }, label: props.strings[label] ?? name }));
    if (selected && !result.some(item => formTypeId(item.key) === formTypeId(selected))) result.push({ key: selected, label: selected.name });
    return result;
  });
  return <select aria-label={props.strings.editType} value={formTypeId(props.value)} onChange={event => {
    props.change(choices().find(item => formTypeId(item.key) === event.currentTarget.value)?.key);
  }}>
    <option value="">{props.strings.editChoose}</option>
    <For each={choices()}>{item => <option value={formTypeId(item.key)} selected={formTypeId(item.key) === formTypeId(props.value)}>{item.label}</option>}</For>
  </select>;
}



export function LocalizedFields(props) {
  const values = () => props.values.length ? props.values : [{ language: props.language, content: '' }];
  return <div class="form-edit-localized">
    <For each={values()} keyed={false}>{(item, i) =>
      <label class="form-edit-localized-row">
        <Show when={values().length > 1}><span>{item().language}</span></Show>
        <input type="text" aria-label={values().length > 1 ? `${props.label} (${item().language})` : props.label}
          value={item().content} onInput={event => {
            const entry = { ...item(), content: event.currentTarget.value };
            if (props.changeEntry) props.changeEntry(entry);
            else props.change(values().map((value, index) => index === i ? entry : value));
          }}/>
      </label>
    }</For>
  </div>;
}

const hexColor = /^#[a-f\d]{6}$/i;

function themeRoleColor(role) {
  const shell = document.querySelector('.form-shell');
  if (!shell) return '';
  let preview = shell.querySelector('.form-preview-surface > .preview-scroll > .taxi-preview');
  let sample;
  if (!preview) {
    // The attached inspector can still edit properties while its preview is in another window.
    sample = document.createElement('div');
    sample.className = 'preview-scroll';
    sample.hidden = true;
    preview = document.createElement('div');
    preview.className = 'taxi-preview';
    preview.dataset.profile = shell.dataset.previewProfile;
    preview.dataset.previewTheme = shell.dataset.previewTheme ?? 'vscode';
    sample.append(preview);
    shell.append(sample);
  }
  try {
    const style = getComputedStyle(preview);
    return (style.getPropertyValue('--taxi-' + role) || style.getPropertyValue('--taxi-TextColor')).trim();
  } finally { sample?.remove(); }
}

function colorSwatch(color) {
  const css = color?.kind === 'role' && typeof document !== 'undefined'
    ? themeRoleColor(color.value) : previewColor(color);
  if (hexColor.test(css)) return css;
  if (typeof document === 'undefined' || !css) return '#000000';
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return '#000000';
  context.fillStyle = css;
  return hexColor.test(context.fillStyle) ? context.fillStyle : '#000000';
}

export function ColorField(props) {
  const value = () => props.value ?? '';
  const [themeRevision, setThemeRevision] = createSignal(0);
  onSettled(() => {
    // Theme changes do not change the XML reference; invalidate its resolved sample.
    const observer = new MutationObserver(() => setThemeRevision(revision => revision + 1));
    const shell = document.querySelector('.form-shell');
    if (shell) observer.observe(shell, { attributes: true, attributeFilter: ['data-preview-profile', 'data-preview-theme'] });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] });
    return () => observer.disconnect();
  });
  const swatch = createMemo(() => {
    themeRevision();
    const text = value().trim();
    if (hexColor.test(text)) return text;
    if (!text.startsWith('style:')) return '#000000';
    const item = props.styleItems?.find(item => item.kind === 'color' && item.name === text.slice(6));
    return colorSwatch(item?.color);
  });
  return <div class="form-edit-color">
    <input type="color" aria-label={props.strings.editColor} value={swatch()}
      onInput={event => props.change(event.currentTarget.value.toUpperCase())}/>
    <StyleItemChoice kind="color" items={props.styleItems} strings={props.strings} value={value()} change={props.change}/>
    <input type="text" aria-label={props.label} value={value()} placeholder={props.strings.editAutomatic}
      onInput={event => props.change(event.currentTarget.value)}/>
  </div>;
}

export function declaredFormProperty(node, field) {
  if (field.source === 'qualifier') {
    const value = node.qualifiers.find(([key]) => key.name === field.name)?.[1];
    return value === undefined ? undefined : { writable: true, property: property(field.name, { Text: value }) };
  }
  if (field.source === 'event' && field.name !== 'Action') {
    const event = node.properties.find(({ property }) => property.key.namespace === FORM_NS && property.key.name === 'Events');
    const found = event?.property.value.Record?.find(item => item.qualifiers.some(([key, value]) => key.name === 'name' && value === field.name));
    return found ? { writable: true, property: found } : undefined;
  }
  const candidates = node.properties.filter(({ property }) => property.key.namespace === FORM_NS && property.key.name === field.name);
  return candidates.length > 1 ? { writable: false, property: candidates[0].property } : candidates[0];
}

export function mixedFormProperty(nodes, field) {
  function signature(node) {
    const property = declaredFormProperty(node, field)?.property;
    return JSON.stringify(property && [property.value, property.qualifiers]);
  }
  if (nodes.length < 2) return false;
  const first = signature(nodes[0]);
  return nodes.some((node, index) => index > 0 && signature(node) !== first);
}

export function canEditFormProperty(node, field, current) {
  if (!['event', 'property', 'qualifier'].includes(field.source) || current?.writable === false) return false;
  if (field.name === 'ConditionalAppearance') return false;
  if (field.name === 'TypeLink') return node.kind === 'InputField' && editableTypeLink(current?.property.value);
  if (field.name === 'CommandSet' && ['Form', 'Table'].includes(node.kind)) return editableCommandSet(current?.property.value);
  if (field.editor === 'font') return editableFont(current?.property);
  if (field.name === 'UserVisible') return editableStructured(current?.property.value, ['Common']);
  if (field.editor === 'picture' && field.name === 'Picture') return editableStructured(current?.property.value, ['Ref', 'LoadTransparent']);
  const type = field.name === 'Type' && ['Attribute', 'Column', 'Parameter'].includes(node.kind);
  if (type) return true;
  if (!supported.has(field.editor) || field.editor === 'enum' && !field.values.length) return false;
  if (!current) return true;
  if (field.editor === 'localized' && current.property.value.Record) {
    return current.property.value.Record.every(item =>
      item.key.namespace === CORE_NS && item.key.name === 'item' && item.qualifiers.length === 0
      && item.value.Record?.length === 2
      && item.value.Record.every(entry => entry.key.namespace === CORE_NS
        && ['lang', 'content'].includes(entry.key.name) && entry.qualifiers.length === 0
        && typeof entry.value.Text === 'string')
      && item.value.Record.some(entry => entry.key.name === 'lang' && entry.value.Text.trim())
      && item.value.Record.some(entry => entry.key.name === 'content'));
  }
  return current.property.value.Text !== undefined || current.property.value.TypedText !== undefined;
}

export function formPropertyLabel(field, props) {
  if (field.name === 'Type' && ['Attribute', 'Column', 'Parameter'].includes(props.node.kind)) return props.strings.editType;
  return props.schema.propertyCaptions[field.id]?.[props.locale] ?? field.id;
}

function ValueEditor(props) {
  const field = props.field, s = props.strings;
  const value = () => props.value;
  const automatic = ['auto', 'autoStretch'].includes(field.default.kind) && field.values.includes('Auto');
  const fallback = automatic ? 'Auto' : ['boolean', 'number', 'choice'].includes(field.default.kind)
    ? String(field.default.value) : '';
  const text = () => value() ? scalar(value()) : fallback;
  const changeText = text => props.change(current => current?.TypedText ? { TypedText: { ...current.TypedText, text } } : { Text: text });
  const caption = option => props.schema.choiceCaptions[field.id]?.[option]?.[props.locale] ?? (option === 'Auto' ? s.editAutomatic : option);

  if (field.name === 'Type' && ['Attribute', 'Column', 'Parameter'].includes(props.node.kind)) {
    // A single-type selector must never flatten an existing composite type.
    const parts = () => value()?.Record ?? [];
    const type = () => parts().find(item => item.key.namespace === CORE_NS && item.key.name === 'Type');
    const simple = () => <Show when={!parts().some(item => item !== type())} fallback={<span>{s.editUnsupported}</span>}>
      <TypeChoice value={type()?.value.QualifiedText?.key} strings={s}
        change={key => props.change(key ? addType(key).value : undefined)}/>
    </Show>;
    return <Show when={props.schema.typeOptions} fallback={simple()}>{options =>
      <FormTypeEditor strings={s} locale={props.locale} options={options()} value={value()} change={props.change}/>
    }</Show>;
  }
  if (field.name === 'CommandSet') return <CommandSetField field={field} value={value()} strings={s} change={props.change}/>;
  if (field.name === 'TypeLink') return <TypeLinkField value={value()} strings={s} change={props.change} invalid={props.invalid}/>;
  if (field.name === 'UserVisible') return <UserVisibilityField value={value()} strings={s} change={props.change}/>;
  switch (field.editor) {
    case 'picture':
      return <PictureField value={value()} strings={s} change={props.change}/>;
    case 'font':
      return <FormFontEditor strings={s} styleItems={props.schema.styleItems} qualifiers={props.qualifiers} change={props.change} invalid={props.invalid}/>;
    case 'boolean':
      return <input type="checkbox" aria-label={props.label} prop:indeterminate={!!props.mixed} checked={!props.mixed && ['true', '1'].includes(text())}
        onChange={event => changeText(String(event.currentTarget.checked))}/>;
    case 'localized':
      return <LocalizedFields values={localized(value(), defaultLanguage(props.model))} language={defaultLanguage(props.model)}
        label={props.label} changeEntry={entry => props.change(current => patchLocalizedEntry(
          current, defaultLanguage(props.model), entry, ['Format', 'EditFormat'].includes(field.name)))}/>;
    case 'enum':
      return <select aria-label={props.label} value={value() ? text() : ''} onChange={event => {
        const value = event.currentTarget.value;
        if (!value || automatic && value === 'Auto') props.change(undefined);
        else changeText(value);
      }}>
        <option value="" selected={!value()}>{field.defaultCaption?.[props.locale] ?? s.paletteDefault}</option>
        <Show when={value() && !field.values.includes(text())}><option value={text()} selected>{caption(text()) || s.editChoose}</option></Show>
        <For each={field.values}>{option => <option value={option} selected={!!value() && text() === option}>{caption(option)}</option>}</For>
      </select>;
    case 'color':
      return <ColorField label={props.label} strings={s} styleItems={props.schema.styleItems} value={text()} change={changeText}/>;
    default:
      return <input type={field.editor === 'number' ? 'number' : 'text'} step="any" aria-label={props.label} value={text()}
        list={field.editor === 'binding' ? 'form-edit-data-paths' : field.name === 'CommandName' ? 'form-edit-commands' : undefined}
        onInput={event => {
          if (event.currentTarget.validity.badInput) props.invalid();
          else changeText(event.currentTarget.value);
        }}/>;
  }
}

/** A partial edit starts from each target's own property, including pending edits. */
export function fieldDrafts(nodes, field, pending, next, changeQualifiers) {
  const drafts = new Map();
  for (const node of nodes) {
    const key = targetKey(node.target);
    const previous = pending?.get(key) ?? declaredFormProperty(node, field)?.property;
    const value = typeof next === 'function' ? next(previous?.value) : next;
    const qualifiers = previous?.qualifiers ?? [];
    drafts.set(key, { target: { ...node.target }, value, qualifiers: changeQualifiers ? changeQualifiers(qualifiers) : qualifiers });
  }
  return drafts;
}

/** Keep the input node and its pending value while new model revisions arrive. */
export function InlineFormProperty(props) {
  const { controller: c, field } = props;
  const s = c.state.strings;
  const [local, publishLocal] = createSignal(null);
  // Solid may batch notifications for adjacent input events.
  let pending;
  function setLocal(drafts) { pending = drafts; publishLocal(drafts); }
  const [error, setError] = createSignal('');
  const current = () => declaredFormProperty(props.node, field);
  const composite = () => field.name === 'Type' && ['Attribute', 'Column', 'Parameter'].includes(props.node.kind);
  const displayed = () => local()?.get(targetKey(props.node.target)) ?? current()?.property;
  const value = () => displayed()?.value;
  const qualifiers = () => displayed()?.qualifiers ?? [];
  const label = () => formPropertyLabel(field, props);
  const key = Symbol(field.id);
  let session, ticket = 0, sent = 0, focused = false, element;
  function operation({ target, value, qualifiers }) {
    if (field.source === 'event')
      return { kind: 'setEvent', target, event: field.name, handler: scalar(value).trim() || null };
    if (value === undefined)
      return { kind: 'removeProperty', target, key: { namespace: FORM_NS, name: field.name } };
    return { kind: 'setProperty', target, property: property(field.name, value, qualifiers) };
  }
  function send(drafts, version, group) {
    void c.change(Array.from(drafts.values(), operation), group).then(result => {
      if (version !== ticket) return;
      sent = version;
      setError(result.message ?? '');
      if (!focused && !result.message) setLocal(null);
    });
  }
  function update(next, changeQualifiers) {
    if (!c.writable()) {
      setError(c.state.draftStatus?.conflict ? 'editConflict' : 'editLocked');
      return;
    }
    const drafts = fieldDrafts(props.nodes, field, pending, next, changeQualifiers);
    const version = ++ticket;
    session ??= 'field-' + c.nextFieldId();
    const group = session;
    setError('');
    setLocal(drafts);
    const delay = field.editor === 'boolean' || field.editor === 'enum' ? 0 : 150;
    c.scheduleField(key, () => send(drafts, version, group), delay);
  }
  function invalid() {
    ticket++;
    c.discardField(key);
    setError('editInvalid');
  }
  function blur(event) {
    if (element.contains(event.relatedTarget)) return;
    focused = false;
    c.flushField(key);
    session = undefined;
    if (sent === ticket && !error()) setLocal(null);
  }
  onCleanup(() => c.flushField(key));
  return <div ref={element} class="form-inline-property" data-edit-property={field.name} data-edit-field={field.id}
    onFocusIn={() => { focused = true; }} onFocusOut={blur} aria-invalid={String(!!error())}>
    <Show when={composite()} fallback={
      <ValueEditor {...props} field={field} label={label()} value={value()} qualifiers={qualifiers()} change={update} invalid={invalid}/>
    }>
      <details class="form-inline-type">
        <summary>{props.typeLabel || s.editType}</summary>
        <ValueEditor {...props} field={field} label={label()} value={value()} qualifiers={qualifiers()} change={update} invalid={invalid}/>
      </details>
    </Show>
    <Show when={(props.hasOverrides ?? !!current()) && !composite()}><button type="button" class="form-icon-button form-inline-reset"
      title={s.editReset} aria-label={s.editReset} onClick={() => update(undefined)}>↺</button></Show>
    <Show when={error()}><small role="alert" class="form-inline-error">{s[error()]}</small></Show>
  </div>;
}

export function FormPropertyChoices(props) {
  return <>
    <datalist id="form-edit-font-references"><For each={fontReferences}>{reference => <option value={reference}/>}</For></datalist>
    <datalist id="form-edit-data-paths"><For each={props.paths}>{path => <option value={path}/>}</For></datalist>
    <datalist id="form-edit-commands"><For each={props.schema.nodes.filter(node => node.target.kind === 'command')}>
      {node => <option value={'Form.Command.' + node.name}/>}
    </For></datalist>
  </>;
}
