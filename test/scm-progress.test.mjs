import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScmProgress } from '../out/scm-progress.js';

const pause = () => new Promise(resolve => setTimeout(resolve, 25));
const flush = () => new Promise(resolve => setImmediate(resolve));
function deferred() { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; }
function setup() {
  const shown = [];
  const progress = new ScmProgress(done => { const state = { finished: false }; shown.push(state); return done.then(() => { state.finished = true; }); }, 5);
  return { progress, shown };
}

test('fast successes and failures never flash a progress bar', async () => {
  const { progress, shown } = setup();
  await progress.run(async () => 42);
  await assert.rejects(progress.run(async () => { throw new Error('failed'); }));
  await pause(); assert.equal(shown.length, 0); progress.dispose();
});

test('overlapping jobs share one indicator until the last one completes', async () => {
  const { progress, shown } = setup(), first = deferred(), second = deferred();
  const a = progress.run(() => first.promise), b = progress.run(() => second.promise);
  await pause(); assert.equal(shown.length, 1);
  first.resolve(); await a; await flush(); assert.equal(shown[0].finished, false);
  second.resolve(); await b; await flush(); assert.equal(shown[0].finished, true); progress.dispose();
});

test('abort closes progress even when the provider has not settled', async () => {
  const { progress, shown } = setup(), work = deferred(), controller = new AbortController();
  const running = progress.run(() => work.promise, controller.signal);
  await pause(); controller.abort(); await flush(); assert.equal(shown[0].finished, true);
  work.resolve(); await running; assert.equal(shown.length, 1); progress.dispose();
});

test('superseding a request keeps one visible indicator without a restart', async () => {
  const { progress, shown } = setup(), first = deferred(), second = deferred(), controller = new AbortController();
  const a = progress.run(() => first.promise, controller.signal);
  await pause(); controller.abort(); const b = progress.run(() => second.promise);
  await pause(); assert.equal(shown.length, 1); assert.equal(shown[0].finished, false);
  second.resolve(); first.resolve(); await Promise.all([a, b]); await flush();
  assert.equal(shown[0].finished, true); progress.dispose();
});

test('hide/dispose closes visible progress and stale jobs cannot close a new batch', async () => {
  const { progress, shown } = setup(), old = deferred(), current = deferred();
  const a = progress.run(() => old.promise); await pause(); progress.cancel(); await flush();
  assert.equal(shown[0].finished, true);
  const b = progress.run(() => current.promise); await pause(); old.resolve(); await a; await flush();
  assert.equal(shown[1].finished, false);
  progress.dispose(); await flush(); assert.equal(shown[1].finished, true);
  current.resolve(); await b;
});
