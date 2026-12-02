import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generateCodexCommit, CodexCommitError } from "../out/scm-codex.js";

// Executable fixtures exercise the real child-process boundary without model requests.
async function fixture(body, run) {
  const root = await mkdtemp(join(tmpdir(), "eska-codex-test-"));
  try {
    const executable = join(root, "codex");
    // Bun's executable-script loader can consume stdin before this fixture runs.
    // Use Node for the fake CLI under either test runner, as in the extension host.
    await writeFile(executable, `#!/usr/bin/env node\n${body}`, { mode: 0o700 });
    await run(executable, root);
  } finally { await rm(root, { recursive: true, force: true }); }
}
const posix = { skip: process.platform === "win32" };
test("Codex receives stdin in an isolated directory with restrictive permissions", posix, async () => {
  await fixture(`const fs=require("node:fs");let prompt="";process.stdin.on("data",c=>prompt+=c);process.stdin.on("end",()=>{
    fs.writeFileSync(process.argv[1]+".capture",JSON.stringify({args:process.argv.slice(2),cwd:process.cwd(),prompt}));
    console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"feat: Example"}}));
    console.log(JSON.stringify({type:"turn.completed"}));});`, async (executable) => {
    assert.equal(await generateCodexCommit(executable, "synthetic patch", "example-model", new AbortController().signal), "feat: Example");
    const capture = JSON.parse(await readFile(executable + ".capture", "utf8"));
    assert.equal(capture.prompt, "synthetic patch");
    assert.notEqual(capture.cwd, process.cwd());
    assert.ok(capture.args.includes("--ignore-user-config"));
    assert.ok(capture.args.includes("--strict-config"));
    assert.ok(capture.args.includes('permissions.eska_commit.filesystem={":root"="none",":workspace_roots"="read"}'));
    assert.ok(!capture.args.includes("--sandbox"));
    assert.ok(capture.args.includes("--model=example-model"));
    await assert.rejects(readFile(join(capture.cwd, "anything")), { code: "ENOENT" });
  });
});
test("Codex reports authentication and unsupported contracts", posix, async () => {
  for (const [diagnostic, reason] of [["401 Unauthorized", "auth"], ["unexpected argument --strict-config", "unsupported"]]) {
    await fixture(`console.error(${JSON.stringify(diagnostic)});process.exit(1);`, async executable => {
      await assert.rejects(generateCodexCommit(executable, "synthetic", undefined, new AbortController().signal), error => error instanceof CodexCommitError && error.reason === reason);
    });
  }
});
test("Codex cancellation terminates the CLI", posix, async () => {
  await fixture("setInterval(()=>{},1000);", async executable => {
    const controller = new AbortController();
    const result = generateCodexCommit(executable, "synthetic", undefined, controller.signal);
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(result, { name: "AbortError" });
  });
});

const response = { type: "item.completed", item: { type: "agent_message", text: "fix: Synthetic change" } };
const completed = { type: "turn.completed" };
async function eventsFixture(events, diagnostic, code, run) {
  await fixture(`process.stdin.resume();process.stdin.on("end",()=>{
    for(const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event));
    console.error(${JSON.stringify(diagnostic)});process.exitCode=${code};
  });`, run);
}
test("Codex accepts successful turns despite stderr diagnostics and recovered stream errors", posix, async () => {
  for (const diagnostic of ["WARNING: PATH aliases could not be created", "warning: 401 files, unknown field ignored", "401 Unauthorized while retrying"]) {
    for (const events of [[response, completed], [{ type: "error", message: "Reconnecting... 1/5 (401 Unauthorized)" }, response, completed]]) {
      await eventsFixture(events, diagnostic, 0, async executable => {
        assert.equal(await generateCodexCommit(executable, "synthetic", undefined, new AbortController().signal), "fix: Synthetic change");
      });
    }
  }
});
test("Codex preserves terminal failures even when a message or completion is present", posix, async () => {
  for (const [events, diagnostic, code, reason] of [
    [[response], "", 0, "failed"],
    [[response, completed], "", 1, "failed"],
    [[{ type: "error", message: "401 Unauthorized" }], "", 0, "auth"],
    [[response, { type: "turn.failed", error: { message: "401 Unauthorized" } }, completed], "", 0, "auth"],
    [[response, completed, { type: "error", message: "stream failed" }], "", 0, "failed"],
    [[response, { type: "turn.failed", error: { message: "unknown option" } }], "", 1, "unsupported"],
  ]) {
    await eventsFixture(events, diagnostic, code, async executable => {
      await assert.rejects(generateCodexCommit(executable, "synthetic", undefined, new AbortController().signal), error => error instanceof CodexCommitError && error.reason === reason);
    });
  }
});
test("Codex requires a useful final agent response", posix, async () => {
  for (const text of ["", "   ", "x".repeat(12_001), "invalid\u0000response"]) {
    await eventsFixture([{ type: "item.completed", item: { type: "agent_message", text } }, completed], "401 files", 0, async executable => {
      await assert.rejects(generateCodexCommit(executable, "synthetic", undefined, new AbortController().signal), error => error instanceof CodexCommitError && error.reason === "empty");
    });
  }
  await eventsFixture([response, { type: "item.completed", item: { type: "agent_message", text: " fix: Final\r\n\r\nBody \r\n" } }, completed], "", 0, async executable => {
    assert.equal(await generateCodexCommit(executable, "synthetic", undefined, new AbortController().signal), "fix: Final\n\nBody");
  });
});
