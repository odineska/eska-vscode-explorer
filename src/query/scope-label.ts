import type { ConstructorModel, ConstructorStatement } from "./constructors.js";

interface ScopeLabels { statement: string; branch: string; nested: string }

/** Presentation only: use the backend's scope/branch/destination identities, never query text offsets. */
export function constructorScopeLabel(model: Readonly<ConstructorModel>, id: number, labels: ScopeLabels): string {
  const owner = model.statements[id], scope = owner?.scope === undefined ? undefined : model.scopes?.[owner.scope];
  const parent = scope?.parent == null ? undefined : model.statements[scope.parent];
  const first = model.statements[scope?.branches[0] ?? id];
  const ordinal = first?.package?.position == null ? (first?.index ?? id) + 1 : first.package.position + 1;
  const name = parent ? parent.sources?.find(source => source.nestedScope === scope?.index)?.alias || labels.nested
    : labels.statement + " " + ordinal;
  return scope && scope.branches.length > 1 ? name + " · " + labels.branch + " " + (scope.branches.indexOf(id) + 1) : name;
}

/** Older negotiated models may omit the breadcrumb path, but still describe parent scopes. */
export function constructorRootStatement(model: Readonly<ConstructorModel>, id: number): ConstructorStatement | undefined {
  let owner = model.statements[id];
  if (owner?.path?.length) return model.statements[owner.path[0]!] ?? owner;
  for (let depth = 0; owner?.scope !== undefined && depth < 32; depth++) {
    const parent = model.scopes?.[owner.scope]?.parent;
    if (parent == null) break;
    const next = model.statements[parent];
    if (!next || next === owner) break;
    owner = next;
  }
  return owner;
}
