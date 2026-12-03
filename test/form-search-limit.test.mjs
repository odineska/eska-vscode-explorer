import test from 'node:test';
import assert from 'node:assert/strict';
import { searchForm } from '../webview/forms/form-search.mjs';

test('a full page of element hits stops before scanning data and property catalogues', () => {
  const row = {label: 'Alpha', search: 'alpha'};
  const index = {nodes: new Map([[1, row], [2, row]]),
    get byData() { throw Error('scanned beyond the result limit'); }};
  const state = {locale: 'en-US', editSchema: {get nodes() { throw Error('unused edit catalogue'); }}};
  const result = searchForm(index, state, 'ALPHA', 1);
  assert.deepEqual(result.map(item => item.row), [row]);
});
