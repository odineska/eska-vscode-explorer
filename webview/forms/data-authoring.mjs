import { textProperty, targetKey } from './editor-model.mjs';

export function dataFieldKind(row) {
  return row.valueType?.kind === 'boolean' ? 'CheckBoxField' : row.valueType?.kind === 'table' ? 'Table' : 'InputField';
}

export function dataFieldCandidates(index, row) {
  const children = index.children.get(row?.id) ?? [];
  return children.length ? children : row ? [row] : [];
}

export function fieldAdditions(schema, rows, parent, before = null) {
  const names = new Set(schema.nodes.map(node => node.name?.toLowerCase()).filter(Boolean));
  const allowed = schema.elementKinds.find(item => item.kind === schema.nodes.find(node => targetKey(node.target) === targetKey(parent))?.kind)?.childKinds ?? [];
  return rows.filter(row => allowed.includes(dataFieldKind(row))).map(row => {
    let base = row.path.replace(/[\u{10000}-\u{10FFFF}]|[^\p{L}\p{Nd}_]+/gu, '_');
    if (!/^[\p{L}_]/u.test(base)) base = 'Field_' + base;
    let name = base.slice(0, 80), suffix = 2;
    while (names.has(name.toLowerCase())) {
      const next = String(suffix++);
      name = base.slice(0, 80 - next.length) + next;
    }
    names.add(name.toLowerCase());
    return { kind: 'addElement', parent, before, element: { kind: dataFieldKind(row), name,
      properties: [textProperty('DataPath', row.path)], children: [], auxiliary: [] } };
  });
}

export function tableColumnPlan(schema, table, candidates, selected, existing) {
  const desired = selected.map(path => candidates.find(row => row.path === path)).filter(Boolean);
  const keep = new Set(selected);
  const operations = existing.filter(row => !keep.has(row.binding)).map(row => ({ kind: 'remove', target: { kind: 'element', id: Number(row.node.identity.key.value) }, force: false }));
  const surviving = desired.map(row => existing.find(column => column.binding === row.path)).filter(Boolean);
  // Move existing columns before the first surviving successor; additions remain after them.
  for (let index = surviving.length - 1; index >= 0; index--) operations.push({ kind: 'moveElement',
    target: { kind: 'element', id: Number(surviving[index].node.identity.key.value) }, parent: table,
    before: surviving[index + 1] ? Number(surviving[index + 1].node.identity.key.value) : null });
  for (let index = 0; index < desired.length; index++) {
    const row = desired[index];
    if (existing.some(column => column.binding === row.path)) continue;
    const successor = desired.slice(index + 1).map(item => existing.find(column => column.binding === item.path)).find(Boolean);
    operations.push(...fieldAdditions({ ...schema, nodes: [...schema.nodes, ...operations.filter(operation => operation.kind === 'addElement').map(operation => operation.element)] }, [row], table,
      successor ? Number(successor.node.identity.key.value) : null));
  }
  return operations;
}
