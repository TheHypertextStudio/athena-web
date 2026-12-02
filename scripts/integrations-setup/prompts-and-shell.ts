/**
 * Terminal prompt, log, word-wrapping, and shell execution helpers for `pnpm integrations`.
 *
 * @remarks
 * Leaf utility module shared across the `integrations-setup` submodules (`auth-accounts`, `cloud`,
 * `guided-steps`, `provider-setup`, and `runner`). Wraps `@clack/prompts` cancellation and
 * `node:child_process` invocations so caller modules stay focused on setup orchestration.
 */

import { execFileSync, execSync } from 'node:child_process';
import process from 'node:process';

import { cancel, isCancel, log } from '@clack/prompts';

import type { ProviderStep } from '../integration-providers';

interface WrapLayout {
  readonly indent: string;
  readonly hang: string;
  readonly width: number;
}

/**
 * Exit cleanly when a clack prompt is cancelled (Ctrl-C); otherwise return its value.
 *
 * @param value - Value or clack cancel symbol returned by a prompt.
 * @param message - Message displayed before exiting on cancellation.
 * @returns The unwrapped prompt value.
 */
export function unwrap<T>(value: T | symbol, message = 'Cancelled.'): T {
  if (isCancel(value)) {
    cancel(message);
    process.exit(0);
  }
  return value;
}

/** Log a success message via `@clack/prompts`. */
export function ok(msg: string): void {
  log.success(msg);
}

/** Log a warning message via `@clack/prompts`. */
export function warn(msg: string): void {
  log.warn(msg);
}

/**
 * Run a shell command, returning its trimmed stdout, or `''` if it fails.
 *
 * @param cmd - Shell command string executed with piped stdio.
 * @returns Trimmed stdout on success, or an empty string on failure.
 */
export function tryRun(cmd: string): string {
  try {
    return execSync(cmd, { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch {
    return '';
  }
}

/**
 * Capture a command without exposing its output; `null` distinguishes failure from empty output.
 *
 * @param file - Executable name or path.
 * @param args - Argument vector passed directly without shell interpolation.
 * @returns Trimmed stdout on exit 0, or `null` when the command fails.
 */
export function captureCommand(file: string, args: readonly string[]): string | null {
  try {
    return execFileSync(file, args, { encoding: 'utf8', stdio: 'pipe' }).trim();
  } catch {
    return null;
  }
}

/**
 * Run a command with inherited stdio (streams output); throws on failure.
 *
 * @param cmd - Shell command string to execute.
 */
export function exec(cmd: string): void {
  execSync(cmd, { encoding: 'utf8', stdio: 'inherit' });
}

/**
 * Derive `owner/repo` from the git `origin` remote, or `''` if not a GitHub remote.
 *
 * @returns GitHub repository slug (`owner/repo`) or an empty string.
 */
export function detectRepo(): string {
  const remote = tryRun('git remote get-url origin');
  return /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(remote)?.[1] ?? '';
}

/**
 * Return the value for `key` if present and non-empty, else `undefined`.
 *
 * @param record - Key-value string map.
 * @param key - Key to read.
 * @returns Non-empty string value or `undefined`.
 */
export function nonEmpty(record: Record<string, string>, key: string): string | undefined {
  const v = record[key];
  return v && v.length > 0 ? v : undefined;
}

/** Safe content width for a clack `note()` box on the current terminal. */
function noteWidth(): number {
  // `process.stdout.columns` is typed `number` but is `undefined` on a non-TTY at runtime.
  const cols = Number.isFinite(process.stdout.columns) ? process.stdout.columns : 80;
  return Math.max(40, Math.min(cols - 8, 84));
}

function appendWordToSegments(
  word: string,
  segments: string[],
  current: string,
  layout: WrapLayout,
): string {
  let active = current;
  let remainder = word;
  while (remainder !== '') {
    const pad = (segments.length === 0 ? layout.indent : layout.hang).length;
    const available = Math.max(1, layout.width - pad);
    if (active !== '' && active.length + 1 + remainder.length <= available) {
      active += ` ${remainder}`;
      remainder = '';
    } else if (active !== '') {
      segments.push(active);
      active = '';
    } else if (remainder.length <= available) {
      active = remainder;
      remainder = '';
    } else {
      segments.push(remainder.slice(0, available));
      remainder = remainder.slice(available);
    }
  }
  return active;
}

function wrapSingleLine(line: string, width: number): string[] {
  const indent = /^\s*/.exec(line)?.[0] ?? '';
  const body = line.slice(indent.length);
  if (body === '' || indent.length + body.length <= width) {
    return [line];
  }
  // Hang-indent continuation lines under a leading bullet/number marker so wrapped
  // list items align under their text rather than back at the bullet.
  const marker = /^(?:[•\-*]\s+|\d+[).]\s+)/.exec(body)?.[0] ?? '';
  const hang = indent + ' '.repeat(marker.length);
  const layout: WrapLayout = { indent, hang, width };
  const segments: string[] = [];
  let current = '';
  for (const word of body.split(' ')) {
    current = appendWordToSegments(word, segments, current, layout);
  }
  if (current !== '') segments.push(current);
  return segments.map((seg, i) => (i === 0 ? indent : hang) + seg);
}

/**
 * Word-wrap each line to fit inside a clack `note()` box on the current terminal.
 *
 * @remarks
 * clack's `note()` sizes its frame to the widest line and does NOT wrap, so any line
 * wider than the terminal overflows and the terminal hard-wraps it mid-word, shattering
 * the box border. Pre-wrapping at word boundaries keeps every line within the frame; each
 * line's leading indentation is preserved so numbered/bulleted structure stays aligned.
 *
 * @param lines - Lines to wrap.
 * @param width - Maximum line width (defaults to current terminal note width).
 * @returns Wrapped lines fitting within `width`.
 */
export function wrapLines(lines: readonly string[], width = noteWidth()): string[] {
  const out: string[] = [];
  for (const line of lines) {
    out.push(...wrapSingleLine(line, width));
  }
  return out;
}

/**
 * Split a numbered provider guide into operator-sized actions while preserving its preamble.
 *
 * @param lines - Raw provider instruction lines.
 * @returns Sequence of {@link ProviderStep} entries grouped by numbered action.
 */
export function splitInstructionSteps(lines: readonly string[]): ProviderStep[] {
  const steps: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (/^\s*\d+\)/.test(line) && current.some((entry) => entry.trim() !== '')) {
      steps.push(current);
      current = [];
    }
    current.push(line);
  }
  if (current.some((entry) => entry.trim() !== '')) steps.push(current);
  return steps.map((step) => ({ note: step }));
}

/**
 * Open a provider page using the host OS without routing credentials through a browser helper.
 *
 * @param url - Console or manifest URL to launch.
 * @returns `true` if the OS launcher exited cleanly, `false` otherwise.
 */
export function openExternalUrl(url: string): boolean {
  const command =
    process.platform === 'darwin'
      ? { file: 'open', args: [url] }
      : process.platform === 'win32'
        ? { file: 'cmd', args: ['/c', 'start', '', url] }
        : { file: 'xdg-open', args: [url] };
  try {
    execFileSync(command.file, command.args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
