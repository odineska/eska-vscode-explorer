import { For, Show } from 'solid-js';
import { patchStructured, preservedStructuredFields, structuredField } from './editor-structured.mjs';

function OptionalBoolean(props) {
  const value = () => {
    const text = structuredField(props.value, props.name);
    return text === '1' ? 'true' : text === '0' ? 'false' : text;
  };
  return <label>{props.label}<select aria-label={props.label} value={value()} data-structured-field={props.name}
    onChange={event => {
      const next = event.currentTarget.value;
      props.change(value => patchStructured(value, props.name, next));
    }}>
    <option value="">{props.strings.editAutomatic}</option>
    <option value="true">{props.strings.editTrue}</option><option value="false">{props.strings.editFalse}</option>
  </select></label>;
}

function PreservedFields(props) {
  const fields = () => preservedStructuredFields(props.value, props.edited);
  return <Show when={fields().length}><details class="form-property-record"><summary>{props.strings.editAdditionalSettings}</summary>
    <ul><For each={fields()}>{field => <li title={field.key.namespace ?? ''}>{field.key.name}</li>}</For></ul>
  </details></Show>;
}

export function UserVisibilityField(props) {
  return <div class="form-structured-fields">
    <OptionalBoolean {...props} name="Common" label={props.strings.editUserVisibilityCommon}/>
    <PreservedFields {...props} edited={['Common']}/>
  </div>;
}

export function PictureField(props) {
  return <div class="form-structured-fields">
    <label>{props.strings.editPictureReference}<input type="text" aria-label={props.strings.editPictureReference}
      data-structured-field="Ref" placeholder="StdPicture.Change" value={structuredField(props.value, 'Ref')}
      onInput={event => {
        const reference = event.currentTarget.value.trim();
        props.change(value => patchStructured(value, 'Ref', reference));
      }}/></label>
    <OptionalBoolean {...props} name="LoadTransparent" label={props.strings.editPictureTransparent}/>
    <PreservedFields {...props} edited={['Ref', 'LoadTransparent']}/>
  </div>;
}
