import type { HistoryCommit } from './scm-history-page.js';

export const HISTORY_ROW_HEIGHT = 48;

/** Keep the focused button mounted even when the user scrolls away with the mouse. */
export function historyWindow<T>(rows: readonly T[], top: number, height: number, focused?: number): T[] {
  const overscan = 6;
  const first = Math.max(0, Math.floor(top / HISTORY_ROW_HEIGHT) - overscan);
  const end = Math.min(rows.length, Math.ceil((top + height) / HISTORY_ROW_HEIGHT) + overscan);
  const result = rows.slice(first, end);
  if (focused !== undefined && focused >= 0 && focused < rows.length) {
    if (focused < first) result.unshift(rows[focused]!);
    else if (focused >= end) result.push(rows[focused]!);
  }
  return result;
}

export interface HistoryGraphEdge {
  from: number;
  to: number;
  node: boolean;
  parent?: string;
}
export interface HistoryGraphRow<T> {
  commit: T;
  column: number;
  edges: HistoryGraphEdge[];
  incoming: number[];
  width: number;
}

/** Continue a snapshot page using only its unresolved parent lanes. */
export function historyGraph<T extends Pick<HistoryCommit, 'id' | 'parents'>>(
  commits: readonly T[], pending: readonly string[] = [],
): { rows: HistoryGraphRow<T>[]; lanes: string[]; width: number } {
  const lanes = [...pending];
  let width = 1;
  const rows = commits.map(commit => {
    const incoming = lanes.map((_, lane) => lane);
    let column = lanes.indexOf(commit.id);
    if (column < 0) { column = lanes.length; lanes.push(commit.id); }
    const before = [...lanes];
    const parents = [...new Set(commit.parents)];
    lanes.splice(column, 1);
    for (const [offset, parent] of parents.entries()) {
      if (!lanes.includes(parent)) lanes.splice(Math.min(column + offset, lanes.length), 0, parent);
    }
    // Linear lookup is cheaper in short columns; a wide merge graph otherwise
    // scans the entire lane array once per edge in every row.
    const byId = lanes.length >= 64 ? new Map(lanes.map((id, lane) => [id, lane])) : undefined;
    const laneOf = (id: string) => byId ? byId.get(id) ?? -1 : lanes.indexOf(id);
    const edges: HistoryGraphEdge[] = [];
    before.forEach((id, from) => {
      if (id !== commit.id) edges.push({ from, to: laneOf(id), node: false });
    });
    parents.forEach(id => edges.push({ from: column, to: laneOf(id), node: true, parent: id }));
    const rowWidth = Math.max(before.length, lanes.length, 1);
    width = Math.max(width, rowWidth);
    return { commit, column, edges, incoming, width: rowWidth };
  });
  return { rows, lanes, width };
}
/** Git timestamps may exceed the JavaScript Date range. */
export function historyDate(seconds: number) {
  const value = new Date(seconds * 1000);
  return Number.isFinite(value.getTime()) ? { text: value.toLocaleString(), iso: value.toISOString() } : { text: String(seconds), iso: undefined };
}
