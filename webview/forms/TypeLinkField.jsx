import { For, Show } from 'solid-js';
import { preservedStructuredFields, structuredField } from './editor-structured.mjs';
import { patchTypeLink } from './editor-type-link.mjs';

export function TypeLinkField(props) {
  const extra = () => preservedStructuredFields(props.value, ['DataPath', 'LinkItem']);
  return <div class="form-structured-fields">
    <label>{props.strings.editTypeLinkPath}<input type="text" required list="form-edit-data-paths"
      aria-label={props.strings.editTypeLinkPath} data-structured-field="DataPath" value={structuredField(props.value, 'DataPath')}
      onInput={event => {
        const path = event.currentTarget.value.trim();
        if (!path) props.invalid();
        else props.change(value => patchTypeLink(value, 'DataPath', path));
      }}/></label>
    <label>{props.strings.editTypeLinkItem}<input type="number" min="0" step="1" required
      aria-label={props.strings.editTypeLinkItem} data-structured-field="LinkItem" value={structuredField(props.value, 'LinkItem') || '0'}
      onInput={event => {
        const input = event.currentTarget;
        if (!input.validity.valid || !/^\d+$/u.test(input.value)) props.invalid();
        else props.change(value => patchTypeLink(value, 'LinkItem', input.value));
      }}/></label>
    <Show when={extra().length}><details class="form-property-record"><summary>{props.strings.editAdditionalSettings}</summary>
      <ul><For each={extra()}>{field => <li title={field.key.namespace ?? ''}>{field.key.name}</li>}</For></ul>
    </details></Show>
  </div>;
}
