import { For, Show } from 'solid-js';
import { commandSetState, patchCommandSet } from './editor-command-set.mjs';

const groups = [
  ['editCommandCompletion', ['Abort', 'Cancel', 'Close', 'Ignore', 'No', 'Retry', 'Yes']],
  ['editCommandSettings', ['CustomizeForm', 'Help', 'RestoreValues', 'SaveValues']],
  ['editCommandRows', ['Add', 'Change', 'Copy', 'CopyToClipboard', 'Delete', 'EndEdit']],
  ['editCommandSelection', ['CheckAll', 'SelectAll', 'ShowMultipleSelection', 'UncheckAll']],
  ['editCommandOrder', ['MoveDown', 'MoveUp', 'ShowRowRearrangement', 'SortListAsc', 'SortListDesc']],
  ['editCommandOther', []],
];
const known = new Set(groups.flatMap(([, commands]) => commands));

export function CommandSetField(props) {
  const commands = () => [...new Set([...props.field.values, ...(props.value?.Record ?? []).map(field => field.value.Text)])];
  const items = group => commands().filter(command => group[1].includes(command) || group[0] === 'editCommandOther' && !known.has(command));
  const count = () => props.value?.Record?.length ?? 0;
  // Native disclosure and keyed command rows retain focus and expansion while a save publishes new values.
  return <details class="form-property-record form-command-set-editor" data-command-set-editor>
    <summary>{count() ? props.strings.editCommandOverrides.replace('{0}', String(count())) : props.strings.editCommandDefault}</summary>
    <div class="form-command-set-groups"><For each={groups}>{group => <Show when={items(group).length}>
      <fieldset><legend>{props.strings[group[0]]}</legend>
        <div class="form-command-set-options"><For each={items(group)}>{command =>
          <label class="form-command-set-option"><span>{props.strings['command.' + command] ?? command}</span>
            <select data-command-set={command}
              aria-label={props.strings['command.' + command] ?? command} value={commandSetState(props.value, command)}
              onChange={event => { const next = event.currentTarget.value; props.change(value => patchCommandSet(value, command, next)); }}>
              <option value="">{props.strings.editAutomatic}</option>
              <option value="IncludedCommand">{props.strings.editCommandIncluded}</option>
              <option value="ExcludedCommand">{props.strings.editCommandExcluded}</option>
            </select>
          </label>
        }</For></div>
      </fieldset>
    </Show>}</For></div>
  </details>;
}
