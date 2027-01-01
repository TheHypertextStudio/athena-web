import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Builds, previews and publishes a Next.js app as a Cloudflare Worker. Run it from the app's directory, which
 * keeps its Worker configuration in `hosting/`:
 *
 *     node ../../scripts/open-next-worker.ts <build|preview|deploy|upload> [mode] [arguments]
 *
 * `cf` runs and publishes the Worker. OpenNext turns the Next.js build into one and fills its page cache, but
 * cannot read `cloudflare.config.ts` yet, so this script restates what it needs from that file each time.
 */

/** One entry in a Worker's `env`, narrowed to the fields this script reads. */
interface Binding {
  readonly type: string;
  readonly name?: string;
  readonly value?: unknown;
  readonly worker?: string;
}

/** Asset routing settings read from a Cloudflare Worker config. */
export interface OpenNextWorkerAssets {
  readonly htmlHandling: 'none';
  readonly runWorkerFirst: boolean;
}

/** The parts of a `cloudflare.config.ts` Worker that this script reads. */
export interface OpenNextWorker {
  readonly name: string;
  readonly compatibilityDate: string;
  readonly compatibilityFlags: readonly string[];
  readonly assets: OpenNextWorkerAssets;
  readonly env: Readonly<Record<string, Binding>>;
}

type Configuration = (context: { mode: string; isPreview: boolean }) => {
  readonly worker: OpenNextWorker;
};

/** A deployment that serves people, and the `cf` command each script name runs against it. */
const HOSTED = new Set(['staging', 'production']);
const PUBLISHING: ReadonlyMap<string, readonly string[]> = new Map([
  // Resources are created deliberately, so a missing one stops the deployment.
  ['deploy', ['deploy', '--provision=false']],
  ['upload', ['workers', 'versions', 'create']],
]);

const app = process.cwd();
const hosting = join(app, 'hosting');

/**
 * Evaluates the app's `cloudflare.config.ts`.
 *
 * @param mode - The deployment to read, as `cf --mode` names it.
 * @returns The Worker it describes.
 */
async function readWorker(mode: string): Promise<OpenNextWorker> {
  const url = pathToFileURL(join(hosting, 'cloudflare.config.ts')).href;
  const { default: configuration } = (await import(url)) as { readonly default: Configuration };
  return configuration({ mode, isPreview: false }).worker;
}

/**
 * Restates a Worker in the Wrangler format OpenNext reads.
 *
 * @param worker - The Worker from `cloudflare.config.ts`.
 * @returns The Wrangler configuration.
 */
export function openNextConfiguration(worker: OpenNextWorker): Record<string, unknown> {
  const ofType = (type: string) =>
    Object.entries(worker.env).filter(([, binding]) => binding.type === type);
  return {
    name: worker.name,
    compatibility_date: worker.compatibilityDate,
    compatibility_flags: worker.compatibilityFlags,
    assets: {
      html_handling: worker.assets.htmlHandling,
      run_worker_first: worker.assets.runWorkerFirst,
    },
    vars: Object.fromEntries(ofType('text').map(([name, { value }]) => [name, value])),
    r2_buckets: ofType('r2').map(([binding, { name }]) => ({ binding, bucket_name: name })),
    services: ofType('worker').map(([binding, target]) => ({ binding, service: target.worker })),
  };
}

function run(command: string, args: readonly string[], cwd: string): void {
  const { error, status } = spawnSync(command, args, { cwd, stdio: 'inherit' });
  if (error) throw error;
  if (status !== 0) process.exit(status ?? 1);
}

function openNext(worker: OpenNextWorker, args: readonly string[]): void {
  const directory = mkdtempSync(join(tmpdir(), 'docket-open-next-'));
  process.once('exit', () => {
    rmSync(directory, { recursive: true, force: true });
  });
  const config = join(directory, 'wrangler.json');
  writeFileSync(config, JSON.stringify(openNextConfiguration(worker)));
  run('pnpm', ['exec', 'opennextjs-cloudflare', ...args, '--config', config], app);
}

/**
 * Gives OpenNext and `cf dev` one directory for local data. OpenNext writes the page cache where Wrangler would
 * look for it, and `cf dev` reads its own directory. Whatever an earlier preview left in the first is replaced.
 */
function shareLocalState(): void {
  const wranglerState = join(app, '.wrangler/state');
  const cfState = join(hosting, '.cloudflare/state');
  mkdirSync(cfState, { recursive: true });
  mkdirSync(dirname(wranglerState), { recursive: true });
  if (lstatSync(wranglerState, { throwIfNoEntry: false })?.isSymbolicLink()) return;
  rmSync(wranglerState, { recursive: true, force: true });
  symlinkSync(cfState, wranglerState, 'junction');
}

async function preview(mode: string, args: readonly string[]): Promise<void> {
  const worker = await readWorker(mode);
  if (hasPageCache(worker)) {
    shareLocalState();
    openNext(worker, ['populateCache', 'local']);
  }
  run('pnpm', ['exec', 'cf', 'dev', '--mode', mode, ...args], hosting);
}

async function publish(
  command: readonly string[],
  mode: string,
  args: readonly string[],
): Promise<void> {
  const worker = await readWorker(mode);
  // The cache is filled before the Worker that reads it goes live. A dry run changes neither.
  if (hasPageCache(worker) && !args.includes('--dry-run')) {
    const rclone = args.filter((argument) => argument === '--rclone');
    openNext(worker, ['populateCache', 'remote', ...rclone]);
  }
  // `--rclone` tells OpenNext how to reach the page cache. `cf` takes everything else.
  const rest = args.filter((argument) => argument !== '--rclone');
  run('pnpm', ['exec', 'cf', ...command, '--mode', mode, ...rest], hosting);
}

function hasPageCache(worker: OpenNextWorker): boolean {
  return worker.env['NEXT_INC_CACHE_R2_BUCKET'] !== undefined;
}

async function main(action = '', ...rest: readonly string[]): Promise<void> {
  if (action === 'build') {
    // The mode does not matter here: OpenNext compiles in only what every deployment shares.
    openNext(await readWorker('development'), ['build', '--skipNextBuild']);
    return;
  }

  const named = rest[0] !== undefined && !rest[0].startsWith('-');
  const mode = named ? rest[0] : undefined;
  const args = named ? rest.slice(1) : rest;
  if (action === 'preview') {
    await preview(mode ?? 'development', args);
    return;
  }

  const command = PUBLISHING.get(action);
  if (!command) throw new Error('Choose build, preview, deploy or upload.');
  if (!mode || !HOSTED.has(mode)) {
    throw new Error(`Name the deployment to ${action}: staging or production.`);
  }
  await publish(command, mode, args);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  await main(...process.argv.slice(2));
}
