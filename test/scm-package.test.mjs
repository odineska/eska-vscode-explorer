import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { stat } from 'node:fs/promises';

const { listFiles, PackageManager } = createRequire(import.meta.url)('@vscode/vsce');

test('the installed extension package includes both SCM webview entrypoints and styles', async () => {
  const cwd = fileURLToPath(new URL('..', import.meta.url));
  const files = new Set(await listFiles({ cwd, packageManager: PackageManager.None }));
  for (const asset of ['out/scm-view.js', 'out/scm-view.css', 'out/scm-history.js', 'out/scm-history.css']) {
    assert.ok(files.has(asset), `${asset} must survive the VSIX whitelist`);
    assert.ok((await stat(new URL(`../${asset}`, import.meta.url))).size > 0, `${asset} has compiled content`);
  }
});
