import type { FormNode } from "../../src/form-preview/protocol.js";

type LayoutNode = Pick<FormNode, "kind" | "presentation" | "properties"> & {
  key: string;
  children: LayoutNode[];
  auxiliary: LayoutNode[];
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

// Prepared form data comes from JSON. Compare all nested fields, including
// optional values, qualifiers, localized strings and command menus.
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!record(a) || !record(b)) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i])) return false;
    return true;
  }
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!Object.hasOwn(b, key) || !sameValue(a[key], b[key])) return false;
  return true;
}

function sameChildren(a: LayoutNode[], b: LayoutNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!sameLayoutInputs(a[i], b[i]!)) return false;
  return true;
}

/** Compare plain snapshots before Solid reconciles the keyed nodes in place. */
export function sameLayoutInputs(a: LayoutNode | undefined, b: LayoutNode): boolean {
  return a === b || !!a && a.key === b.key && a.kind === b.kind
    && sameValue(a.presentation, b.presentation) && sameValue(a.properties, b.properties)
    && sameChildren(a.children, b.children) && sameChildren(a.auxiliary, b.auxiliary);
}
