import { accessSync, constants, existsSync, realpathSync } from 'node:fs';
import { chmod, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const PLUGIN_ID = 'docket-sunrise';
export const PLUGIN_FILES = ['gate.mjs', 'oauth.mjs', 'install.mjs'];

function isExecutable(filePath) {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveNodeCommand({
  execPath = process.execPath,
  env = process.env,
  homeDir = homedir(),
} = {}) {
  const candidates = [
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
    env.NVM_BIN ? join(env.NVM_BIN, 'node') : null,
    join(homeDir, '.local/share/mise/shims/node'),
  ].filter(Boolean);

  let execReal = execPath;
  try {
    execReal = realpathSync(execPath);
  } catch {
    // Keep execPath as fallback when realpath fails.
  }

  for (const candidate of candidates) {
    if (!isExecutable(candidate)) {
      continue;
    }
    try {
      if (realpathSync(candidate) === execReal) {
        return candidate;
      }
    } catch {
      // Ignore unreadable candidates.
    }
  }

  for (const candidate of candidates) {
    if (isExecutable(candidate)) {
      return candidate;
    }
  }
  return execPath;
}

export function resolveInstallTargets({
  homeDir = homedir(),
  targetDir = null,
  devOnly = false,
  prodOnly = false,
} = {}) {
  if (targetDir) {
    return [resolve(targetDir)];
  }
  const appSupport = join(homeDir, 'Library', 'Application Support');
  const devRoot = join(appSupport, 'Curfew (Studio Dev)');
  const devPlugins = join(devRoot, 'Plugins');
  const prodPlugins = join(appSupport, 'Curfew', 'Plugins');

  if (devOnly) {
    return [devPlugins];
  }
  const targets = [prodPlugins];
  if (!prodOnly && existsSync(devRoot)) {
    targets.push(devPlugins);
  }
  return targets;
}

export function buildManifest({ nodeCommand }) {
  return {
    schemaVersion: 'sunrise-gate-plugin/1',
    id: PLUGIN_ID,
    name: 'Docket',
    command: nodeCommand,
    arguments: ['./gate.mjs'],
    supportsAcknowledge: true,
  };
}

export async function installPlugin({
  sourceDir,
  targets = resolveInstallTargets(),
  nodeCommand = resolveNodeCommand(),
}) {
  const installed = [];
  const manifestText = `${JSON.stringify(buildManifest({ nodeCommand }), null, 2)}\n`;

  for (const pluginsRoot of targets) {
    await mkdir(pluginsRoot, { recursive: true, mode: 0o700 });
    const destination = join(pluginsRoot, PLUGIN_ID);
    await mkdir(destination, { recursive: true, mode: 0o755 });
    for (const filename of PLUGIN_FILES) {
      const from = join(sourceDir, filename);
      const to = join(destination, filename);
      if (resolve(from) !== resolve(to)) {
        await copyFile(from, to);
      }
    }
    await chmod(join(destination, 'gate.mjs'), 0o755);
    await writeFile(join(destination, 'plugin.json'), manifestText, 'utf8');
    installed.push(destination);
  }
  return { installed, nodeCommand };
}

export async function uninstallPlugin({ targets = resolveInstallTargets() } = {}) {
  const removed = [];
  for (const pluginsRoot of targets) {
    const destination = join(pluginsRoot, PLUGIN_ID);
    if (existsSync(destination)) {
      await rm(destination, { recursive: true, force: true });
      removed.push(destination);
    }
  }
  return { removed };
}

export async function inspectInstallStatus({ targets = resolveInstallTargets() } = {}) {
  const results = [];
  for (const pluginsRoot of targets) {
    const destination = join(pluginsRoot, PLUGIN_ID);
    const manifestPath = join(destination, 'plugin.json');
    const gatePath = join(destination, 'gate.mjs');
    let installed = false;
    let command = null;
    try {
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      installed =
        manifest?.schemaVersion === 'sunrise-gate-plugin/1' &&
        manifest?.id === PLUGIN_ID &&
        existsSync(gatePath);
      command = typeof manifest?.command === 'string' ? manifest.command : null;
    } catch {
      installed = false;
    }
    results.push({ destination, installed, command });
  }
  return results;
}
