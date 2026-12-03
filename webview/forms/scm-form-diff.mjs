// Compare authored properties only. Source offsets and presentation depend on layout.
function fields(node) {
  const result = new Map([['Name', node.name], ['Element', node.xmlName.name]]);
  function collect(property, prefix) {
    const ns = property.key.namespace;
    const name = !ns || ns === 'http://v8.1c.ru/8.3/xcf/logform' || ns === 'http://v8.1c.ru/8.1/data/core'
      ? property.key.name : '{' + ns + '}' + property.key.name;
    const attributes = (property.qualifiers ?? []).map(q => '[' + (q.key.namespace ?? '') + q.key.name + '=' + JSON.stringify(q.value) + ']').join('');
    const path = prefix + name + attributes;
    if (property.value.kind === 'record' && property.value.fields.length) {
      for (const child of property.value.fields) collect(child, path + '/');
    } else {
      const value = property.value.kind === 'text' ? property.value.text : JSON.stringify(property.value);
      result.set(path, result.has(path) ? result.get(path) + '\n' + value : value);
    }
  }
  for (const property of node.properties) collect(property, '');
  return result;
}
const id = node => node.identity.key.kind === 'root' ? 'root' : node.identity.key.value;
function index(root) {
  const nodes = new Map(), groups = new Map();
  function visit(node, parent, group) {
    const key = id(node);
    nodes.set(key, { node, parent, group });
    for (const section of ['children', 'auxiliary']) {
      const group = JSON.stringify([key, section]);
      groups.set(group, node[section].map(id));
      for (const child of node[section]) visit(child, key, group);
    }
  }
  if (root) visit(root, null, '');
  return { nodes, groups };
}
// Keep a longest increasing subsequence of surviving siblings in their original order.
function reordered(a, b) {
  const positions = new Map(a.map((key, i) => [key, i]));
  const keys = b.filter(key => positions.has(key)), tails = [], previous = [];
  for (let i = 0; i < keys.length; i++) {
    let lo = 0, hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (positions.get(keys[tails[mid]]) < positions.get(keys[i])) lo = mid + 1;
      else hi = mid;
    }
    previous[i] = tails[lo - 1];
    tails[lo] = i;
  }
  const moved = new Set(keys);
  for (let i = tails.at(-1); i !== undefined; i = previous[i]) moved.delete(keys[i]);
  return moved;
}
export function compareForms(before, after) {
  const a = index(before?.root), b = index(after?.root), moved = new Set();
  for (const [group, keys] of b.groups)
    for (const key of reordered(a.groups.get(group) ?? [], keys)) moved.add(key);
  const rows = [];
  for (const key of new Set([...a.nodes.keys(), ...b.nodes.keys()])) {
    const old = a.nodes.get(key), next = b.nodes.get(key);
    const left = old ? fields(old.node) : new Map(), right = next ? fields(next.node) : new Map();
    const properties = [...new Set([...left.keys(), ...right.keys()])]
      .filter(name => left.get(name) !== right.get(name)).map(name => [name, left.get(name), right.get(name)]);
    const move = old && next && (old.group !== next.group || moved.has(key));
    if (move) properties.unshift(['↗', a.nodes.get(old.parent)?.node.name ?? 'Form', b.nodes.get(next.parent)?.node.name ?? 'Form']);
    if (!old || !next || move || properties.length) rows.push({key, before:old?.node, after:next?.node, properties,
      mark:!old ? '+' : !next ? '−' : move ? '↗' : '~'});
  }
  return rows;
}
