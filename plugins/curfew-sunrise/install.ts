import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const PLUGIN_ID = 'docket-sunrise';
export const PLUGIN_FILES = [
  'gate.ts',
  'oauth.ts',
  'oauth-http.ts',
  'install.ts',
  'cli.ts',
] as const;
const LEGACY_PLUGIN_FILES = ['gate.mjs', 'oauth.mjs', 'install.mjs'] as const;

export interface ResolveNodeCommandOptions {
  readonly execPath?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
}

export interface ResolveInstallTargetsOptions {
  readonly homeDir?: string;
  readonly targetDir?: string | null;
  readonly devOnly?: boolean;
  readonly prodOnly?: boolean;
}

export interface PluginManifest {
  readonly schemaVersion: 'sunrise-gate-plugin/1';
  readonly id: typeof PLUGIN_ID;
  readonly name: 'Docket';
  readonly command: string;
  readonly arguments: readonly ['./gate.ts'];
  readonly supportsAcknowledge: true;
}

export interface BuildManifestOptions {
  readonly nodeCommand: string;
}

export interface InstallPluginOptions {
  readonly sourceDir: string;
  readonly targets?: readonly string[];
  readonly nodeCommand?: string;
}

export interface InstallPluginResult {
  readonly installed: readonly string[];
  readonly nodeCommand: string;
}

export interface UninstallPluginOptions {
  readonly targets?: readonly string[];
}

export interface UninstallPluginResult {
  readonly removed: readonly string[];
}

export interface InspectInstallStatusOptions {
  readonly targets?: readonly string[];
}

export interface InstallStatusEntry {
  readonly destination: string;
  readonly installed: boolean;
  readonly command: string | null;
}

export function resolveNodeCommand(options: ResolveNodeCommandOptions = {}): string {
  const execPath = options.execPath ?? process.execPath;
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? homedir();
  const candidates = buildNodeCandidates(env, homeDir);
  const execReal = safeRealpath(execPath) ?? execPath;

  for (const candidate of candidates) {
    if (isExecutable(candidate) && safeRealpath(candidate) === execReal) {
      return candidate;
    }
  }
  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  return execPath;
}

export function resolveInstallTargets(options: ResolveInstallTargetsOptions = {}): string[] {
  if (options.targetDir !== undefined && options.targetDir !== null && options.targetDir !== '') {
    return [resolve(options.targetDir)];
  }
  const homeDir = options.homeDir ?? homedir();
  const appSupport = join(homeDir, 'Library', 'Application Support');
  const devRoot = join(appSupport, 'Curfew (Studio Dev)');
  const devPlugins = join(devRoot, 'Plugins');
  const prodPlugins = join(appSupport, 'Curfew', 'Plugins');

  if (options.devOnly === true) {
    return [devPlugins];
  }
  const targets = [prodPlugins];
  if (options.prodOnly !== true && existsSync(devRoot)) {
    targets.push(devPlugins);
  }
  return targets;
}

export function buildManifest(options: BuildManifestOptions): PluginManifest {
  return {
    schemaVersion: 'sunrise-gate-plugin/1',
    id: PLUGIN_ID,
    name: 'Docket',
    command: options.nodeCommand,
    arguments: ['./gate.ts'],
    supportsAcknowledge: true,
  };
}

export async function installPlugin(options: InstallPluginOptions): Promise<InstallPluginResult> {
  const targets = options.targets ?? resolveInstallTargets();
  const nodeCommand = options.nodeCommand ?? resolveNodeCommand();
  const installed: string[] = [];
  const manifestText = `${JSON.stringify(buildManifest({ nodeCommand }), null, 2)}\n`;

  for (const pluginsRoot of targets) {
    await mkdir(pluginsRoot, { recursive: true, mode: 0o700 });
    const destination = join(pluginsRoot, PLUGIN_ID);
    await mkdir(destination, { recursive: true, mode: 0o755 });
    for (const filename of PLUGIN_FILES) {
      const from = join(options.sourceDir, filename);
      const to = join(destination, filename);
      if (resolve(from) !== resolve(to)) {
        await copyFile(from, to);
      }
    }
    for (const legacy of LEGACY_PLUGIN_FILES) {
      await rm(join(destination, legacy), { force: true });
    }
    await chmod(join(destination, 'gate.ts'), 0o755);
    await writeFile(join(destination, 'plugin.json'), manifestText, 'utf8');
    installed.push(destination);
  }
  return { installed, nodeCommand };
}

export async function uninstallPlugin(
  options: UninstallPluginOptions = {},
): Promise<UninstallPluginResult> {
  const targets = options.targets ?? resolveInstallTargets();
  const removed: string[] = [];
  for (const pluginsRoot of targets) {
    const destination = join(pluginsRoot, PLUGIN_ID);
    if (existsSync(destination)) {
      await rm(destination, { recursive: true, force: true });
      removed.push(destination);
    }
  }
  return { removed };
}

export async function inspectInstallStatus(
  options: InspectInstallStatusOptions = {},
): Promise<InstallStatusEntry[]> {
  const targets = options.targets ?? resolveInstallTargets();
  const results: InstallStatusEntry[] = [];
  for (const pluginsRoot of targets) {
    results.push(await inspectSingleTarget(join(pluginsRoot, PLUGIN_ID)));
  }
  return results;
}

function buildNodeCandidates(env: NodeJS.ProcessEnv, homeDir: string): string[] {
  const candidates = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];
  const nvmBin = env['NVM_BIN'];
  if (typeof nvmBin === 'string' && nvmBin !== '') {
    candidates.push(join(nvmBin, 'node'));
  }
  candidates.push(join(homeDir, '.local/share/mise/shims/node'));
  return candidates;
}

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function safeRealpath(filePath: string): string | null {
  try {
    return realpathSync(filePath);
  } catch {
    return null;
  }
}

async function inspectSingleTarget(destination: string): Promise<InstallStatusEntry> {
  const manifestPath = join(destination, 'plugin.json');
  const gatePath = join(destination, 'gate.ts');
  try {
    const raw = JSON.parse(await readFile(manifestPath, 'utf8')) as unknown;
    const isObject = typeof raw === 'object' && raw !== null && !Array.isArray(raw);
    const manifest = isObject ? (raw as Record<string, unknown>) : null;
    const installed =
      manifest?.['schemaVersion'] === 'sunrise-gate-plugin/1' &&
      manifest['id'] === PLUGIN_ID &&
      existsSync(gatePath);
    const command = typeof manifest?.['command'] === 'string' ? manifest['command'] : null;
    return { destination, installed, command };
  } catch {
    return { destination, installed: false, command: null };
  }
}
