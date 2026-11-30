import { flag, scalar } from './model.mjs';
import { displayedInPreview } from './layout-model.mjs';

const inputKinds = new Set(['InputField', 'CheckBoxField', 'RadioButtonField', 'Table']);
const skippedBranches = new Set(['AutoCommandBar', 'CommandBar', 'ButtonGroup', 'Popup', 'ContextMenu']);

/** The static input sequence follows the Designer hierarchy for the current page and group state. */
export function focusOrder(root, { pages = {}, collapsed = {} } = {}) {
  const nodes = [];
  function visit(node) {
    if (!flag(node, 'Enabled') || !flag(node, 'Visible') || !displayedInPreview(node, root)
      || skippedBranches.has(node.kind) || scalar(node, 'Behavior') === 'Collapsible' && collapsed[node.key]) return;
    if (inputKinds.has(node.kind)) {
      if (!['Yes', 'true', '1'].includes(scalar(node, 'SkipOnInput'))) nodes.push(node);
      // A table is one input stop. Its cells are navigated inside the table.
      return;
    }
    if (node.kind === 'Pages') {
      const visible = node.children.filter(page => displayedInPreview(page, root));
      const active = visible.find(page => page.key === pages[node.key]) ?? visible[0];
      if (active) visit(active);
      return;
    }
    node.children.forEach(visit);
  }
  if (root) visit(root);
  return nodes;
}
