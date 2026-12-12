import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { loadEnv } from '@youtube-automation/core';

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Kill the process after this many ms (default: no timeout). */
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  /** Collect stdout into the result (default true). Disable for huge outputs. */
  captureStdout?: boolean;
}

export interface RunResult {
  stdout: string;
  stderrTail: string;
}

/**
 * Spawn a binary WITHOUT a shell (no injection surface — args are passed
 * verbatim). Rejects with the stderr tail on non-zero exit or timeout.
 */
export function runCommand(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolvePromise, reject) => {
    const proc = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? process.env });
    const capture = opts.captureStdout ?? true;
    let stdout = '';
    let stderrTail = '';
    let outBuf = '';
    let errBuf = '';
    let timedOut = false;

    const timer = opts.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          proc.kill('SIGKILL');
        }, opts.timeoutMs)
      : undefined;

    const splitLines = (buf: string, chunk: string, cb?: (l: string) => void): string => {
      const combined = buf + chunk;
      const parts = combined.split(/\r?\n|\r/);
      const rest = parts.pop() ?? '';
      if (cb) for (const p of parts) if (p) cb(p);
      return rest;
    };

    proc.stdout.on('data', (c: Buffer) => {
      const s = c.toString();
      if (capture) stdout += s;
      outBuf = splitLines(outBuf, s, opts.onStdoutLine);
    });
    proc.stderr.on('data', (c: Buffer) => {
      const s = c.toString();
      stderrTail = (stderrTail + s).slice(-4000);
      errBuf = splitLines(errBuf, s, opts.onStderrLine);
    });
    proc.on('error', (err) => {
      if (timer) clearTimeout(timer);
      reject(new Error(`Failed to start "${cmd}": ${err.message}`));
    });
    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      if (outBuf && opts.onStdoutLine) opts.onStdoutLine(outBuf);
      if (errBuf && opts.onStderrLine) opts.onStderrLine(errBuf);
      if (timedOut) return reject(new Error(`"${cmd}" timed out after ${opts.timeoutMs}ms`));
      if (code === 0) return resolvePromise({ stdout, stderrTail });
      reject(new Error(`"${cmd} ${args[0] ?? ''}" exited with code ${code}: ${stderrTail.slice(-2000)}`));
    });
  });
}

export const runFfmpeg = (args: string[], opts?: RunOptions) =>
  runCommand('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], opts);

export const runFfprobe = (args: string[], opts?: RunOptions) => runCommand('ffprobe', args, opts);

const __dirname = dirname(fileURLToPath(import.meta.url));
/** Repo-root `ml/` directory holding the Python sidecar scripts (works from src/ and dist/). */
export const ML_DIR = resolve(__dirname, '../../../../ml');

/**
 * Run a Python sidecar `ml/<script>` via `uv run`, which reads the script's
 * PEP 723 inline dependency block and executes it in a cached, isolated env
 * pinned to ML_PYTHON_VERSION — no global pip installs, no venv management.
 */
export function runMlScript(script: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  const env = loadEnv();
  return runCommand(
    env.UV_BIN,
    ['run', '--quiet', '--python', env.ML_PYTHON_VERSION, '--script', resolve(ML_DIR, script), ...args],
    opts,
  );
}
