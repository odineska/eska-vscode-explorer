import { flag, scalar } from './model.mjs';
import { displayedInPreview } from './layout-model.mjs';

const focusableKinds = new Set(['InputField', 'CheckBoxField', 'RadioButtonField', 'Button', 'Table']);
const skippedBranches = new Set(['AutoCommandBar', 'CommandBar', 'ButtonGroup', 'Popup', 'ContextMenu']);

/** Tab follows the Designer hierarchy for the current page and group state. */
export function focusOrder(root, { pages = {}, collapsed = {} } = {}) {
  const nodes = [];
  function visit(node) {
    if (!flag(node, 'Enabled') || !flag(node, 'Visible') || !displayedInPreview(node, root)
      || skippedBranches.has(node.kind) || scalar(node, 'Behavior') === 'Collapsible' && collapsed[node.key]) return;
    if (focusableKinds.has(node.kind) || node.kind === 'LabelDecoration' && flag(node, 'Hyperlink', false)) {
      // SkipOnInput applies to Enter. A table is one form-level stop.
      nodes.push(node);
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
