import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rename, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { watchBranchHeads } from "../out/language/branch-heads.js";

const testRoot = process.env.ESKA_TEST_ROOT ?? fileURLToPath(new URL("../../eska-playground/", import.meta.url));
async function fixture(t) {
  const root = await mkdtemp(join(testRoot, "branch-heads-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function repository(root) {
  await mkdir(join(root, ".git", "refs", "heads"), { recursive: true });
  await writeFile(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  await mkdir(join(root, "src", "nested"), { recursive: true });
  return join(root, ".git", "HEAD");
}
async function replace(path, content) {
  await writeFile(`${path}.replacement`, content);
  await rename(`${path}.replacement`, path);
}
async function waitFor(predicate) {
  for (let attempt = 0; attempt < 60; attempt++) {
    if (predicate()) return;
    await delay(50);
  }
  assert.ok(predicate(), "expected HEAD event");
}

test("branch identity ignores commits and unrelated repositories; atomic HEAD changes and disposal work", async t => {
  const root = await fixture(t), own = join(root, "own"), other = join(root, "other");
  const head = await repository(own), otherHead = await repository(other);
  let changes = 0;
  const watcher = await watchBranchHeads([join(own, "src"), join(own, "src", "nested")], () => changes++);
  t.after(() => watcher.dispose());
  await writeFile(join(own, ".git", "refs", "heads", "main"), "a".repeat(40));
  await replace(otherHead, "ref: refs/heads/unrelated\n");
  await delay(900);
  assert.equal(changes, 0);
  await replace(head, "ref: refs/heads/feature\n");
  await waitFor(() => changes === 1);
  await replace(head, `${"a".repeat(40)}\n`);
  await waitFor(() => changes === 2);
  await replace(head, `${"b".repeat(40)}\n`);
  await waitFor(() => changes === 3);
  watcher.dispose();
  await replace(head, "ref: refs/heads/after-dispose\n");
  await delay(900);
  assert.equal(changes, 3);
});

test("linked worktree gitdir files resolve HEAD outside sources and multiple worktrees coalesce", async t => {
  const root = await fixture(t), main = join(root, "main"), linked = join(root, "linked");
  const mainHead = await repository(main);
  const gitdir = join(main, ".git", "worktrees", "linked");
  await mkdir(gitdir, { recursive: true });
  await mkdir(join(linked, "src"), { recursive: true });
  await writeFile(join(linked, ".git"), `gitdir: ${relative(linked, gitdir)}\n`);
  const linkedHead = join(gitdir, "HEAD");
  await writeFile(linkedHead, "ref: refs/heads/linked\n");
  let changes = 0;
  const watcher = await watchBranchHeads([join(main, "src"), join(linked, "src")], () => changes++);
  t.after(() => watcher.dispose());
  await Promise.all([replace(mainHead, "ref: refs/heads/next-main\n"), replace(linkedHead, "ref: refs/heads/next-linked\n")]);
  await waitFor(() => changes === 1);
  await delay(900);
  assert.equal(changes, 1);
});
