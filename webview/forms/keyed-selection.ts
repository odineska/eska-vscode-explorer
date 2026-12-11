import { createStore } from 'solid-js';

/** Subscribe each rendered control to its own key, not to the current selection as a whole. */
export function createKeyedSelection() {
  const [values, setValues] = createStore<Record<string, true>>({});
  let active: string | undefined;
  return {
    has(key: string) { return values[':' + key] === true; },
    set(key: string | undefined) {
      if (key === active) return;
      const previous = active;
      active = key;
      setValues(draft => {
        if (previous !== undefined) delete draft[':' + previous];
        if (key !== undefined) draft[':' + key] = true;
      });
    },
  };
}
