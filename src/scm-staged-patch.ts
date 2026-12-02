import { spawn } from "node:child_process";
import { delimiter, isAbsolute } from "node:path";

export const STAGED_PATCH_LIMIT_KIB = 512;
const MAX_PATCH_BYTES = STAGED_PATCH_LIMIT_KIB * 1024;
const MAX_STDERR_BYTES = 128 * 1024;

export class StagedPatchError extends Error {
  constructor(readonly code: "unavailable" | "tooLarge") {
    super(code);
    this.name = "StagedPatchError";
  }
}

/** Read the complete repository's index diff without executing filters or inheriting Git redirects. */
export function readStagedPatch(root: string, signal: AbortSignal, executable = "git"): Promise<string> {
  signal.throwIfAborted();
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith("GIT_")));
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === "PATH") ?? "PATH";
  env[pathKey] = (env[pathKey] ?? "").split(delimiter).filter(isAbsolute).join(delimiter);
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_TERMINAL_PROMPT = "0";
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    let stderrBytes = 0;
    let failure: StagedPatchError | undefined;
    const child = spawn(executable, ["-C", root, "-c", "core.fsmonitor=false", "diff", "--cached", "--no-ext-diff", "--no-textconv",
      "--no-color", "--no-relative", "--submodule=short", "--ignore-submodules=none", "--src-prefix=a/", "--dst-prefix=b/", "--"], {
      env, signal, windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"],
    });
    const terminate = (): void => { child.kill("SIGKILL"); };
    const timer = setTimeout(terminate, 30_000);
    timer.unref();
    child.stdout.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_PATCH_BYTES) {
        failure = new StagedPatchError("tooLarge");
        terminate();
      } else if (!failure) chunks.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.length;
      if (stderrBytes > MAX_STDERR_BYTES) {
        failure ??= new StagedPatchError("unavailable");
        terminate();
      }
    });
    child.on("error", () => { failure ??= new StagedPatchError("unavailable"); });
    child.on("close", (code, terminated) => {
      clearTimeout(timer);
      if (signal.aborted) { reject(signal.reason); return; }
      if (failure || code !== 0 || terminated) { reject(failure ?? new StagedPatchError("unavailable")); return; }
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
  });
}
