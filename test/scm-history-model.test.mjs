import test from 'node:test';
import assert from 'node:assert/strict';
import { historyGraph, historyDate, historyWindow, HISTORY_ROW_HEIGHT } from '../out/scm-history-model.js';
test('history window retains row identity, visible page edges and offscreen focus without duplicates', () => {
  const rows = Array.from({ length: 10000 }, (_, index) => ({ index })), height = HISTORY_ROW_HEIGHT;
  const at = (index, focused) => historyWindow(rows, index * height + 1, 10 * height, focused);
  const page = at(95, 0);
  assert.equal(page[0], rows[0]);
  assert.ok(page.length <= 24);
  assert.ok(page.includes(rows[99]) && page.includes(rows[100]) && page.includes(rows[105]));
  assert.ok(at(96).includes(rows[100]));
  assert.equal(at(0, 9999).at(-1), rows[9999]);
  assert.deepEqual(at(95, 100), at(95));
  assert.deepEqual(historyWindow([], 0, 1000, 0), []);
});
const commit = (id, ...parents) => ({ id, parents });
test('merge parents retain lanes through continuation pages and converge', () => {
  const first = [commit('merge', 'left', 'right'), commit('left', 'base')];
  const rest = [commit('right', 'base'), commit('base')];
  const graph = historyGraph([...first, ...rest]).rows;
  const firstPage = historyGraph(first);
  const nextPage = historyGraph(rest, firstPage.lanes);
  assert.deepEqual([...firstPage.rows, ...nextPage.rows], graph);
  assert.deepEqual(nextPage.lanes, []);
  assert.equal(graph[0].edges.length, 2);
  assert.deepEqual(graph[0].incoming, []);
  assert.deepEqual(graph.slice(0, 2), historyGraph(first).rows);
  assert.equal(graph[2].column, 1);
  assert.equal(graph[2].edges.find(edge => edge.node).to, 0);
  assert.equal(graph[3].edges.length, 0);
});
test('disconnected tips, octopus merges and out-of-range dates remain stable', () => {
  const commits = [commit('a', 'b', 'c', 'd'), commit('other'), commit('b'), commit('c'), commit('d')];
  assert.equal(historyGraph(commits).rows[0].edges.length, 3);
  assert.equal(historyGraph(commits).rows[1].column, 3);
  assert.equal(historyDate(Number.MAX_SAFE_INTEGER).iso, undefined);
  assert.equal(historyDate(0).iso, '1970-01-01T00:00:00.000Z');
});

test('wide merge lanes use the same positions and report page width', () => {
  const tips = Array.from({ length: 128 }, (_, i) => String(i));
  const result = historyGraph([commit('0', '128'), commit('1', '129')], tips);
  assert.equal(result.width, 128);
  assert.equal(result.rows[0].edges.length, 128);
  assert.deepEqual(result.rows[0].edges[0], { from: 1, to: 1, node: false });
  assert.deepEqual(result.rows[0].edges.at(-1), { from: 0, to: 0, node: true, parent: '128' });
  assert.deepEqual(result.lanes.slice(0, 3), ['128', '129', '2']);
});
