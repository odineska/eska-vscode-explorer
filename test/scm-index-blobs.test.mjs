import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ScmIndexBlobs } from "../out/scm-index-blobs.js";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const commit = "1".repeat(40);
function blob(path, bytes) {
  const oid = createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");
  return { path, mode: 0o100644, oid, content: bytes.toString("base64") };
}
async function fixture(t, count = 1) {
  const root = await mkdtemp(join(tmpdir(), "eska-index-group-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const git = join(root, ".git"), index = join(git, "index"), keys = Array.from({ length: count }, (_, i) => "f" + i);
  await mkdir(join(git, "refs/heads"), { recursive: true });
  for (const branch of ["main", "other"]) await writeFile(join(git, "refs/heads", branch), commit);
  await writeFile(join(git, "HEAD"), "ref: refs/heads/main\n");
  await writeFile(index, Buffer.from([0, 255, 1]));
  await Promise.all(keys.map(p => writeFile(join(root, p), "untouched")));
  const calls = { batches: [], singles: [] };
  const options = {};
  const reader = new ScmIndexBlobs(new Set(keys), root, async (keys, signal) => {
    calls.batches.push(keys);
    const raw = await readFile(index);
    const reference = (await readFile(join(git, "HEAD"), "utf8")).trim().slice(5);
    const rows = keys.map(k => blob(k, raw));
    await options.intervene?.(signal);
    return { handled: true, version: hash(raw), reference, commit, rows: options.rows?.(rows) ?? rows };
  }, async (path, signal) => { signal.throwIfAborted(); calls.singles.push(path); return readFile(index); });
  t.after(() => reader.dispose());
  return { root, index, git, keys, reader, calls, options };
}
test("Index bytes follow both external writes and an exact ABA replacement before the monitor", async t => {
  const { root, index, reader, calls, options } = await fixture(t);
  const a = await readFile(index), b = Buffer.from([0, 254, 2]);
  const replace = async bytes => { await writeFile(index + ".lock", bytes); await rename(index + ".lock", index); };
  const first = await reader.read("f0"); assert.deepEqual(first, a); first[1] = 42;
  assert.deepEqual(await reader.read("f0"), a);
  assert.equal(calls.batches.length, 1);
  await replace(b);
  options.intervene = () => replace(a);
  assert.deepEqual(await reader.read("f0"), a);
  assert.deepEqual(calls.singles, ["f0"]);
  options.intervene = undefined;
  await replace(b);
  assert.deepEqual(await reader.read("f0"), b);
  await replace(a);
  assert.deepEqual(await reader.read("f0"), a);
  assert.deepEqual(await readFile(index), a);
  assert.equal(await readFile(join(root, "f0"), "utf8"), "untouched");
});
test("Same-commit branch changes, replaced worktrees and renamed paths do not reuse cached rows", async t => {
  const { reader, root, index, git, calls } = await fixture(t);
  await reader.read("f0"); await writeFile(join(git, "HEAD"), "ref: refs/heads/other\n");
  await reader.read("f0"); assert.equal(calls.batches.length, 2);
  await rename(git, git + "-old"); await mkdir(join(git, "refs/heads"), { recursive: true });
  await writeFile(join(git, "HEAD"), "ref: refs/heads/other\n");
  await writeFile(join(git, "refs/heads/other"), commit); await writeFile(index, await readFile(git + "-old/index"));
  await reader.read("f0"); assert.equal(calls.batches.length, 3);
  await rename(join(root,"f0"), join(root,"renamed"));
  await reader.read("f0"); assert.deepEqual(calls.singles, ["f0"]);
  await assert.rejects(reader.read("renamed"));
});
test("HEAD reads use the current explicit commit and retry a change that precedes monitor delivery", async t => {
  const { reader, git } = await fixture(t);
  const other = "2".repeat(40), seen = [];
  const bytes = await reader.readHead("f0", async (id) => {
    seen.push(id);
    if (seen.length === 1) await writeFile(join(git, "refs/heads/main"), other);
    return Buffer.from(id);
  }, () => assert.fail("ordinary layout"));
  assert.deepEqual(seen, [commit, other]); assert.equal(bytes.toString(), other);
});
test("Oversized, corrupt and unsupported rows take the ordinary path", async t => {
  const { reader, calls, index, options } = await fixture(t);
  for (const transform of [() => [null], rows => [{...rows[0], oid: "0".repeat(40)}],
    rows => [{...rows[0], content: "A".repeat(100000)}], rows => [{...rows[0], path:"other"}]]) {
    options.rows = transform;
    assert.deepEqual(await reader.read("f0"), await readFile(index));
  }
  assert.equal(calls.singles.length, 4);
});
test("Batches coalesce duplicate reads, bound simultaneous work, and cancel active and queued reads", async t => {
  const { reader, keys, calls, options } = await fixture(t, 96);
  let ready;
  const started = new Promise(r => { ready = r; });
  options.intervene = signal => new Promise((_, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), {once:true});
    if (calls.batches.length === 2) ready();
  });
  const pending = keys.map(k => reader.read(k));
  assert.equal(pending[0], reader.read(keys[0]));
  const results = Promise.allSettled(pending);
  await started; reader.dispose();
  assert((await results).every(result => result.status === "rejected"));
  assert.deepEqual(calls.batches.map(b => b.length), [32,32]); assert.deepEqual(calls.singles, []);
  await assert.rejects(reader.read(keys[0]));
});

test("An open group evicts or bypasses rows that exceed its 16 MiB budget", async t => {
  const { keys, reader, calls, options } = await fixture(t, 257);
  const data = Buffer.alloc(64 * 1024, 63);
  options.rows = rows => rows.map(row => blob(row.path, data));
  // Read full ordered batches so the final path is the only row beyond the budget.
  for (let i = 0; i < keys.length; i += 32) {
    const responses = await Promise.all(keys.slice(i, i + 32).map(path => reader.read(path)));
    for (const bytes of responses) assert.deepEqual(bytes, data);
  }
  const batches = calls.batches.length;
  await reader.read(keys[0]); assert.equal(calls.batches.length, batches);
  assert.deepEqual(await reader.read(keys.at(-1)), data);
  assert.equal(calls.batches.length, batches + 1);
});

test("A linked worktree or a nested repository falls back to its normal owner", async t => {
  const { root, reader, git, calls } = await fixture(t);
  await rename(git, git + "-linked");
  await writeFile(git, "gitdir: " + git + "-linked\n");
  assert.deepEqual(await reader.readHead("f0", () => assert.fail(), () => Buffer.from("fallback")), Buffer.from("fallback"));
  // Replace the ordinary reader with an error-producing fixture through its missing index:
  // the actual failure must be delivered, never an empty success.
  await assert.rejects(reader.read("f0"));
  assert.equal(calls.batches.length, 0); assert.deepEqual(calls.singles, ["f0"]);
  await rm(git); await rename(git + "-linked", git);
  await mkdir(join(root, "nested", ".git"), { recursive: true });
  await writeFile(join(root, "nested", "inside"), "data");
  const nested = new ScmIndexBlobs(new Set(["nested/inside"]), root,
    async () => ({handled:false}), async () => { throw Error("foreign path"); });
  t.after(() => nested.dispose());
  await assert.rejects(nested.read("nested/inside"), /foreign path/);
});
