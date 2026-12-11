import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NativeScmHistory } from '../out/scm-native-history.js';

const sha = index => index.toString(16).padStart(40, '0');
const commit = (index, parents = []) => ({ hash: sha(index), parents: parents.map(sha), message: 'Subject\n\nFull message\n',
  authorName: 'Test', authorEmail: 'test@example.invalid', authorDate: new Date(1700000000000) });
const signal = () => new AbortController().signal;
const setup = () => {
  const rows = [commit(110, [109, 3]), ...Array.from({ length: 106 }, (_, i) => commit(109 - i)), commit(3), commit(2), commit(1)];
  const calls = [];
  let head = { commit: sha(110), name: 'main' }, duringLog;
  let refs = [{ type: 0, name: 'main', commit: head.commit }, { type: 1, name: 'origin/off-head', commit: sha(2) },
    { type: 2, name: 'annotated', commit: sha(1), commitDetails: { hash: sha(888) } }];
  const provider = new NativeScmHistory({
    async getRefs(query) { assert.deepEqual(query, { pattern: ['refs/heads', 'refs/remotes', 'refs/tags'] }); return refs; },
    async log(options) { calls.push(options); await duringLog?.(); return rows.slice(options.skip, options.skip + options.maxEntries); },
    async getCommit(hash) { return rows.find(row => row.hash === hash); },
  }, () => head);
  return { provider, calls, rows, setHead: value => { head = value; }, setRefs: value => { refs = value; },
    getRefs: () => refs, duringLog: callback => { duringLog = callback; } };
};

test('pinned tip traversal pages commits exactly once and annotates the target rather than tag object', async () => {
  const h = setup(), first = await h.provider.history(undefined, signal());
  assert.equal(first.commits.length, 100);
  assert.deepEqual(first.commits[0].parents, [sha(109), sha(3)]);
  assert.deepEqual(first.commits[0].refs, [{ kind: 'head', name: 'HEAD' }, { kind: 'local', name: 'main' }]);
  assert.ok(first.next_cursor);
  h.setRefs([...h.getRefs()].reverse()); // A different enumeration order must not lose the cursor.
  const second = await h.provider.history(first.next_cursor, signal());
  assert.deepEqual([...first.commits, ...second.commits].map(row => row.id), h.rows.map(row => row.hash));
  assert.equal(second.next_cursor, null);
  assert.deepEqual(second.commits.at(-1).refs, [{ kind: 'tag', name: 'annotated' }]);
  assert.deepEqual(second.commits.at(-2).refs, [{ kind: 'remote', name: 'origin/off-head' }]);
  assert.deepEqual(h.calls, [0, 100].map(skip => ({ refNames: [sha(1), sha(2), sha(110)], maxEntries: 101, skip })));
  assert.equal(await h.provider.commitMessage(sha(1), signal()), 'Subject\n\nFull message\n');
});

test('moving an off-HEAD ref invalidates a continuation even when HEAD remains unchanged', async () => {
  for (const index of [1, 2]) {
    const h = setup(), first = await h.provider.history(undefined, signal());
    const changed = () => h.setRefs(h.getRefs().map((ref, i) => i === index ? { ...ref, commit: sha(5) } : ref));
    if (index === 1) changed(); else h.duringLog(changed);
    await assert.rejects(h.provider.history(first.next_cursor, signal()), error => error.code === 'stale_cursor');
    const reset = await h.provider.history(undefined, signal());
    assert.equal(reset.commits.length, 100);
    assert.ok(h.calls.at(-1).refNames.includes(sha(5)));
  }
});

test('unborn empty histories do not fall back to HEAD and aborts do not publish a page', async () => {
  const h = setup();
  h.setHead({ name: 'unborn' }); h.setRefs([]);
  assert.deepEqual(await h.provider.history(undefined, signal()), { commits: [], next_cursor: null });
  assert.equal(h.calls.length, 0);
  h.setHead({ commit: sha(110), name: 'main' });
  const control = new AbortController();
  h.duringLog(() => control.abort());
  await assert.rejects(h.provider.history(undefined, control.signal), error => error.name === 'AbortError');
});

test('a tag move restarts paging even when all traversal tips are unchanged', async () => {
  const h = setup(), refs = [...h.getRefs(), { type: 0, name: 'fixed-old', commit: sha(1) }];
  h.setRefs(refs);
  const first = await h.provider.history(undefined, signal());
  h.setRefs(refs.map(ref => ref.name === 'annotated' ? { ...ref, commit: sha(2) } : ref));
  assert.equal(await h.provider.refsChanged(signal()), true);
  await assert.rejects(h.provider.history(first.next_cursor, signal()), error => error.code === 'stale_cursor');
  const restarted = await h.provider.history(undefined, signal()), second = await h.provider.history(restarted.next_cursor, signal());
  assert.deepEqual(h.calls[0].refNames, h.calls.at(-1).refNames);
  assert.ok(second.commits.find(row => row.id === sha(2)).refs.some(ref => ref.name === 'annotated'));
  assert.ok(!second.commits.find(row => row.id === sha(1)).refs.some(ref => ref.name === 'annotated'));
});
