import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { readStagedPatch, StagedPatchError } from '../out/scm-staged-patch.js';

const testRoot = process.env.ESKA_TEST_ROOT;
const fixtureTest = testRoot && isAbsolute(testRoot) ? test : test.skip;
const git = (root, ...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'pipe' });
async function fixture(t) {
  const root = await mkdtemp(join(testRoot, 'eska-staged-patch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  git(root, 'init');
  git(root, 'config', 'user.name', 'Test');
  git(root, 'config', 'user.email', 'test@example.invalid');
  return root;
}
const read = root => readStagedPatch(root, new AbortController().signal);

fixtureTest('empty and unborn repositories, additions, binary summaries', async t => {
  const root = await fixture(t);
  assert.equal(await read(root), '');
  await writeFile(join(root, 'new.txt'), 'staged addition\n');
  await writeFile(join(root, 'binary'), Buffer.from([0, 1, 2]));
  git(root, 'add', '.');
  const patch = await read(root);
  assert.match(patch, /new file mode/);
  assert.match(patch, /\+staged addition/);
  assert.match(patch, /Binary files/);
  assert.doesNotMatch(patch, /GIT binary patch/);
});

fixtureTest('reads every project in the root, staged changes only, including deletions', async t => {
  const root = await fixture(t);
  await mkdir(join(root, 'first'));
  await mkdir(join(root, 'second'));
  await writeFile(join(root, 'first', 'a'), 'base\n');
  await writeFile(join(root, 'second', 'b'), 'delete me\n');
  await writeFile(join(root, 'unrelated'), 'original\n');
  git(root, 'add', '.'); git(root, 'commit', '-m', 'base');
  await writeFile(join(root, 'first', 'a'), 'staged\n');
  git(root, 'add', 'first/a'); git(root, 'rm', 'second/b');
  await writeFile(join(root, 'first', 'a'), 'unstaged replacement\n');
  await writeFile(join(root, 'unrelated'), 'unrelated working change\n');
  const patch = await read(root);
  assert.match(patch, /\+staged/);
  assert.match(patch, /deleted file mode/);
  assert.match(patch, /second\/b/);
  assert.doesNotMatch(patch, /unstaged replacement|unrelated/);
});

fixtureTest('does not inherit repository and index redirects', async t => {
  const root = await fixture(t);
  const previous = process.env.GIT_INDEX_FILE;
  process.env.GIT_INDEX_FILE = join(root, 'nonexistent-index');
  t.after(() => { if (previous === undefined) delete process.env.GIT_INDEX_FILE; else process.env.GIT_INDEX_FILE = previous; });
  await writeFile(join(root, 'file'), 'in real index\n');
  const env = { ...process.env }; delete env.GIT_INDEX_FILE;
  execFileSync('git', ['-C', root, 'add', '.'], { env });
  assert.match(await read(root), /in real index/);
});

fixtureTest('reads exactly 512 KiB of UTF-8 diff and rejects one extra byte', async t => {
  const root = await fixture(t);
  const fields = '  <Field>Поле формы</Field>\n'.repeat(10_000);
  async function stageForm(padding) {
    await writeFile(join(root, 'Form.xml'), `<Form>\n${fields}  <!-- ${'x'.repeat(padding)} -->\n</Form>\n`);
    git(root, 'add', '--', 'Form.xml');
  }
  await stageForm(0);
  const limit = 512 * 1024;
  const padding = limit - Buffer.byteLength(await read(root));
  await stageForm(padding);
  assert.equal(Buffer.byteLength(await read(root)), limit);
  await stageForm(padding + 1);
  await assert.rejects(read(root), error => error instanceof StagedPatchError && error.code === 'tooLarge');
});

fixtureTest('reports unavailable Git and preserves cancellation', async t => {
  const root = await fixture(t);
  await assert.rejects(readStagedPatch(root, new AbortController().signal, join(root, 'missing-git')),
    error => error instanceof StagedPatchError && error.code === 'unavailable');
  const controller = new AbortController();
  const reason = new Error('cancelled'); controller.abort(reason);
  assert.throws(() => readStagedPatch(root, controller.signal), error => error === reason);
  const running = new AbortController();
  const result = readStagedPatch(root, running.signal);
  running.abort(reason);
  await assert.rejects(result, error => error === reason);
});
