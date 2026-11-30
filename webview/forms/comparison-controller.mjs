export function comparisonController(controller, profile, theme = () => 'light') {
  const ui = new Proxy(controller.state.ui, { get(target, name) { return name === 'previewTheme' ? theme() : target[name]; } });
  const state = new Proxy(controller.state, { get(target, name) {
    if (name === 'profile') return profile;
    if (name === 'ui') return ui;
    if (name === 'authoring') return false;
    return target[name];
  } });
  return { ...controller, state, writable: () => false, drag: { movable: () => false } };
}
