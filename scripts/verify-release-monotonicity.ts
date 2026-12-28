/**
 * Refuse a server release that does not contain the commit currently serving production.
 *
 * @remarks
 * A deploy built from an older commit (for instance, a stale branch or a concurrent operator
 * triggering an earlier SHA) silently reverts live fixes and can mismatch the already-migrated
 * schema. This guard compares the live `docket-revision` response header against the candidate
 * release commit and fails unless the live commit is an ancestor of the candidate, or the caller
 * passes `--allow-rollback` explicitly.
 *
 * Usage:
 *   `tsx scripts/verify-release-monotonicity.ts --release-sha <sha>`
 *   `tsx scripts/verify-release-monotonicity.ts --release-sha <sha> --allow-rollback`
 *   `tsx scripts/verify-release-monotonicity.ts --release-sha <sha> --live-sha <sha>`
 */
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const DEFAULT_HEALTH_URL = 'https://api.clearthedocket.com/v1/health';

/** Decision inputs for checking whether a release moves production forward. */
export interface MonotonicityInput {
  /** Candidate commit SHA to deploy. */
  readonly releaseSha: string;
  /** Commit SHA reported by the live server. */
  readonly liveSha: string;
  /** Whether `liveSha` exists in local Git history. */
  readonly liveCommitKnown: boolean;
  /** Whether `releaseSha` exists in local Git history. */
  readonly releaseCommitKnown: boolean;
  /** Whether `liveSha` is an ancestor of `releaseSha`. */
  readonly isAncestor: boolean;
  /** One-line summaries of commits present in `liveSha` but absent from `releaseSha`. */
  readonly missingCommits: readonly string[];
  /** True only when the operator explicitly requested a rollback. */
  readonly allowRollback: boolean;
}

/** Result of evaluating release monotonicity. */
export type MonotonicityDecision =
  | { readonly kind: 'allow'; readonly reason: string }
  | {
      readonly kind: 'rollback_override';
      readonly reason: string;
      readonly missingCommits: readonly string[];
    }
  | {
      readonly kind: 'refused';
      readonly reason: string;
      readonly missingCommits: readonly string[];
    };

/** Parse the `docket-revision` header value from raw HTTP response headers. */
export function parseLiveRevisionHeader(rawHeaders: string): string | null {
  const matches: string[] = [];
  for (const line of rawHeaders.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (name !== 'docket-revision') continue;
    matches.push(line.slice(colon + 1).trim());
  }
  return matches.at(-1) ?? null;
}

/**
 * Decide whether releasing `releaseSha` over `liveSha` is permitted.
 *
 * @param input - Git ancestry facts and rollback override flag.
 * @returns An allow, rollback-override, or refused decision with missing commit summaries.
 */
export function evaluateReleaseMonotonicity(input: MonotonicityInput): MonotonicityDecision {
  if (!SHA_PATTERN.test(input.liveSha)) {
    return {
      kind: 'refused',
      reason: `The live API did not report a valid 40-character commit SHA: '${input.liveSha}'.`,
      missingCommits: [],
    };
  }
  if (!SHA_PATTERN.test(input.releaseSha)) {
    return {
      kind: 'refused',
      reason: `The release commit is not a valid 40-character commit SHA: '${input.releaseSha}'.`,
      missingCommits: [],
    };
  }
  if (!input.liveCommitKnown) {
    return {
      kind: 'refused',
      reason: `The live commit ${input.liveSha} is not present in local Git history. Fetch full history before deploying.`,
      missingCommits: [],
    };
  }
  if (!input.releaseCommitKnown) {
    return {
      kind: 'refused',
      reason: `The release commit ${input.releaseSha} is not present in local Git history.`,
      missingCommits: [],
    };
  }
  if (input.liveSha === input.releaseSha) {
    return {
      kind: 'allow',
      reason: `Release ${input.releaseSha} matches the live API revision.`,
    };
  }
  if (input.isAncestor) {
    return {
      kind: 'allow',
      reason: `Release ${input.releaseSha} contains live API revision ${input.liveSha}.`,
    };
  }
  const missing = [...input.missingCommits];
  if (input.allowRollback) {
    return {
      kind: 'rollback_override',
      reason: `Rollback override enabled: releasing ${input.releaseSha} will drop commits currently live in ${input.liveSha}.`,
      missingCommits: missing,
    };
  }
  return {
    kind: 'refused',
    reason: `Refusing to release ${input.releaseSha} because it does not contain live API revision ${input.liveSha}. Pass --allow-rollback to roll back intentionally.`,
    missingCommits: missing,
  };
}

function gitRuns(args: readonly string[]): boolean {
  try {
    execFileSync('git', [...args], { stdio: ['ignore', 'ignore', 'ignore'] });
    return true;
  } catch {
    return false;
  }
}

function gitOutput(args: readonly string[]): string {
  return execFileSync('git', [...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function resolveFullSha(ref: string): string {
  try {
    return gitOutput(['rev-parse', '--verify', `${ref}^{commit}`]);
  } catch {
    return ref;
  }
}

async function fetchLiveRevision(healthUrl: string): Promise<string> {
  const response = await fetch(healthUrl, {
    method: 'GET',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(`Health endpoint ${healthUrl} returned HTTP ${String(response.status)}.`);
  }
  const raw = response.headers.get('docket-revision')?.trim() ?? '';
  if (!raw) {
    throw new Error(`Health endpoint ${healthUrl} did not include a docket-revision header.`);
  }
  return raw;
}

/** CLI flags parsed for the release monotonicity guard. */
export interface ParsedArgs {
  readonly releaseSha: string;
  readonly liveSha?: string;
  readonly healthUrl: string;
  readonly allowRollback: boolean;
}

/** Parse CLI arguments for the monotonicity check. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  let releaseSha = '';
  let liveSha: string | undefined;
  let healthUrl = process.env['API_HEALTH_URL'] ?? DEFAULT_HEALTH_URL;
  let allowRollback = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--allow-rollback') {
      allowRollback = true;
    } else if (token === '--release-sha') {
      releaseSha = argv[i + 1] ?? '';
      i += 1;
    } else if (token === '--live-sha') {
      liveSha = argv[i + 1] ?? '';
      i += 1;
    } else if (token === '--health-url') {
      healthUrl = argv[i + 1] ?? '';
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  if (!releaseSha) {
    throw new Error('Missing required --release-sha <sha>.');
  }
  return {
    releaseSha,
    ...(liveSha !== undefined ? { liveSha } : {}),
    healthUrl,
    allowRollback,
  };
}

function collectMonotonicityInput(
  releaseSha: string,
  liveSha: string,
  allowRollback: boolean,
): MonotonicityInput {
  const liveCommitKnown =
    SHA_PATTERN.test(liveSha) && gitRuns(['cat-file', '-e', `${liveSha}^{commit}`]);
  const releaseCommitKnown =
    SHA_PATTERN.test(releaseSha) && gitRuns(['cat-file', '-e', `${releaseSha}^{commit}`]);
  const isAncestor =
    liveCommitKnown &&
    releaseCommitKnown &&
    gitRuns(['merge-base', '--is-ancestor', liveSha, releaseSha]);
  const missingCommits =
    liveCommitKnown && releaseCommitKnown && !isAncestor
      ? gitOutput(['log', '--oneline', `${releaseSha}..${liveSha}`])
          .split('\n')
          .filter(Boolean)
      : [];
  return {
    releaseSha,
    liveSha,
    liveCommitKnown,
    releaseCommitKnown,
    isAncestor,
    missingCommits,
    allowRollback,
  };
}

function reportDecision(decision: MonotonicityDecision): void {
  if (decision.kind === 'allow') {
    console.log(decision.reason);
    return;
  }
  if (decision.kind === 'rollback_override') {
    console.warn(`::warning::${decision.reason}`);
    for (const line of decision.missingCommits) console.warn(`  dropping: ${line}`);
    return;
  }
  console.error(`::error::${decision.reason}`);
  for (const line of decision.missingCommits) console.error(`  missing: ${line}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const releaseSha = resolveFullSha(args.releaseSha);
  const rawLiveSha = args.liveSha ?? (await fetchLiveRevision(args.healthUrl));
  const liveSha = SHA_PATTERN.test(rawLiveSha) ? rawLiveSha : resolveFullSha(rawLiveSha);
  const input = collectMonotonicityInput(releaseSha, liveSha, args.allowRollback);
  reportDecision(evaluateReleaseMonotonicity(input));
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isEntrypoint) {
  main().catch((error: unknown) => {
    console.error(`::error::${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
