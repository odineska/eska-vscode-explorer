import { spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { isRecord } from "./protocol.js";

type Failure = "missing" | "auth" | "unsupported" | "timeout" | "failed" | "empty";
export class CodexCommitError extends Error {
  constructor(readonly reason: Failure) { super(reason); }
}

const maxOutputBytes = 512 * 1024;
const timeLimitMs = 5 * 60_000;

export async function findCodexExecutable(): Promise<string | undefined> {
  const home = homedir();
  const directories = [...(process.env.PATH ?? "").split(delimiter), join(home, ".local", "bin"), join(home, ".cargo", "bin")];
  if (process.platform === "darwin") directories.push("/Applications/Codex.app/Contents/Resources", "/opt/homebrew/bin", "/usr/local/bin");
  for (const directory of directories.filter(isAbsolute)) {
    const path = join(directory, process.platform === "win32" ? "codex.exe" : "codex");
    try {
      await access(path, constants.X_OK);
      if ((await stat(path)).isFile()) return path;
    } catch { /* Try the next installation. */ }
  }
  return undefined;
}

export async function generateCodexCommit(executable: string, prompt: string, model: string | undefined, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const cwd = await mkdtemp(join(tmpdir(), "eska-codex-commit-"));
  try {
    // Keep CODEX_HOME for saved authentication, but exclude user MCP, hooks and plugins.
    // Shell and image tools can read outside the working directory even in read-only mode.
    const args = ["exec", "--ignore-user-config", "--ignore-rules", "--strict-config", "--ephemeral", "--skip-git-repo-check",
      "--color", "never", "--json", "-c", 'approval_policy="never"',
      "-c", 'web_search="disabled"',
      "-c", 'default_permissions="eska_commit"', "-c", 'permissions.eska_commit.filesystem={":root"="none",":workspace_roots"="read"}', "-c", "project_doc_max_bytes=0",
      "-c", "skills.config=[]"];
    for (const feature of ["shell_tool", "unified_exec", "shell_snapshot", "apps", "plugins", "hooks", "multi_agent",
      "multi_agent_v2", "browser_use", "browser_use_external", "computer_use", "in_app_browser", "image_generation",
      "tool_suggest", "memories", "code_mode", "code_mode_only", "goals", "workspace_dependencies"]) {
      args.push("-c", `features.${feature}=false`);
    }
    if (model) args.push(`--model=${model}`);
    args.push("-");
    return await run(executable, args, cwd, prompt, signal);
  } finally {
    await rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

function run(executable: string, args: string[], cwd: string, prompt: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { cwd, windowsHide: true, shell: false, stdio: "pipe" });
    let pending = "";
    let diagnostics = "";
    let bytes = 0;
    let message = "";
    let completed = false;
    let streamError = false;
    let failure: Failure | undefined;
    const terminate = (): void => { child.kill("SIGKILL"); };
    const timer = setTimeout(() => { failure = "timeout"; terminate(); }, timeLimitMs);
    signal.addEventListener("abort", terminate, { once: true });
    if (signal.aborted) terminate();
    function receive(line: string): void {
      let event: unknown;
      try { event = JSON.parse(line); } catch { return; }
      if (!isRecord(event)) return;
      if (event.type === "turn.completed") {
        completed = true;
        // The CLI also emits `error` for stream retries that can recover.
        streamError = false;
      }
      if (event.type === "turn.failed" || event.type === "error") {
        diagnostics = (diagnostics + JSON.stringify(event)).slice(-8192);
        if (event.type === "turn.failed") failure = "failed";
        else streamError = true;
      }
      if (event.type === "item.completed" && isRecord(event.item) && event.item.type === "agent_message" && typeof event.item.text === "string") {
        message = event.item.text;
      }
    }
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      if (bytes > maxOutputBytes) { failure = "failed"; terminate(); return; }
      const lines = (pending + chunk).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) receive(line);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      bytes += Buffer.byteLength(chunk);
      diagnostics = (diagnostics + chunk).slice(-8192);
      if (bytes > maxOutputBytes) { failure = "failed"; terminate(); }
    });
    child.stdin.on("error", () => {});
    child.once("error", error => { failure = (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "failed"; });
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", terminate);
      if (signal.aborted) { reject(signal.reason); return; }
      if (pending) receive(pending);
      if (!failure && (code !== 0 || !completed || streamError)) failure = "failed";
      // stderr contains warnings even on success; classify only actual failures.
      if (failure === "failed") {
        if (/not logged in|not authenticated|authentication required|unauthorized|401|please.*login|run.*codex login/i.test(diagnostics)) failure = "auth";
        else if (/unexpected argument|unrecognized|unknown (?:option|variant|field)|invalid value/i.test(diagnostics)) failure = "unsupported";
      }
      message = message.trim().replace(/\r\n/g, "\n");
      if (!failure && (!message || message.length > 12_000 || /[\x00-\x08\x0b-\x1f\x7f]/.test(message))) failure = "empty";
      if (failure) reject(new CodexCommitError(failure)); else resolve(message);
    });
    child.stdin.end(prompt);
  });
}
