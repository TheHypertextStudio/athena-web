import {
  installPlugin,
  inspectInstallStatus,
  resolveInstallTargets,
  uninstallPlugin,
} from './install.ts';
import type { ResolveInstallTargetsOptions } from './install.ts';
import {
  CREDENTIALS_SCHEMA_VERSION,
  DEFAULT_MCP_URL,
  defaultCredentialsPath,
  isRecord,
  loginDocket,
  logoutDocket,
  readJsonIfPresent,
} from './oauth.ts';
import type { RunPluginOptions, SunriseGateSnapshot } from './gate.ts';

export interface RunCliOptions {
  readonly args: readonly string[];
  readonly sourceDir: string;
  readonly runCheck: (options: RunPluginOptions) => Promise<SunriseGateSnapshot | null>;
}

export async function runCli(options: RunCliOptions): Promise<void> {
  const [command, ...rest] = options.args;
  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }
  if (command === 'install') {
    const targets = resolveInstallTargets(parseTargetFlags(rest));
    const { installed, nodeCommand } = await installPlugin({
      sourceDir: options.sourceDir,
      targets,
    });
    process.stdout.write(`Installed Docket Sunrise plugin using ${nodeCommand}:\n`);
    for (const destination of installed) {
      process.stdout.write(`  - ${destination}\n`);
    }
    return;
  }
  if (command === 'uninstall') {
    const { removed } = await uninstallPlugin({
      targets: resolveInstallTargets(parseTargetFlags(rest)),
    });
    if (removed.length === 0) {
      process.stdout.write('Docket Sunrise plugin is not installed.\n');
      return;
    }
    process.stdout.write('Removed Docket Sunrise plugin:\n');
    for (const destination of removed) {
      process.stdout.write(`  - ${destination}\n`);
    }
    return;
  }
  await runAuthOrCheckCommand(command ?? '', rest, options.runCheck);
}

function parseTargetFlags(args: readonly string[]): ResolveInstallTargetsOptions {
  let targetDir: string | null = null;
  let devOnly = false;
  let prodOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const next = args[index + 1];
    if (arg === '--dev-only') {
      devOnly = true;
    } else if (arg === '--prod-only') {
      prodOnly = true;
    } else if (arg === '--target' && next !== undefined) {
      targetDir = next;
      index += 1;
    }
  }
  return { targetDir, devOnly, prodOnly };
}

function printHelp(): void {
  process.stdout.write(`Docket Sunrise plugin for Curfew

Usage:
  node gate.ts install [--dev-only | --prod-only | --target <dir>]
  node gate.ts uninstall [--dev-only | --prod-only | --target <dir>]
  node gate.ts login
  node gate.ts logout
  node gate.ts status
  node gate.ts check

When called with no arguments, gate.ts runs in Curfew plugin mode using CURFEW_SUNRISE_ACTION.
`);
}

async function printStatus(
  args: readonly string[],
  runCheck: RunCliOptions['runCheck'],
): Promise<void> {
  const installs = await inspectInstallStatus({
    targets: resolveInstallTargets(parseTargetFlags(args)),
  });
  process.stdout.write('Plugin installations:\n');
  for (const entry of installs) {
    const label = entry.installed ? `installed (${entry.command ?? 'unknown'})` : 'not installed';
    process.stdout.write(`  - ${entry.destination}: ${label}\n`);
  }
  const hasCredentials = await printCredentialStatus();
  if (!hasCredentials) {
    return;
  }
  try {
    const gate = await runCheck({ env: { ...process.env, CURFEW_SUNRISE_ACTION: 'check' } });
    if (gate === null) {
      return;
    }
    process.stdout.write(`Gate state: ${gate.state}\n`);
    if (gate.summary !== '') {
      process.stdout.write(`Summary: ${gate.summary}\n`);
    }
    process.stdout.write(`Items: ${gate.items.length}\n`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    process.stdout.write(`Gate check failed: ${message}\n`);
    process.exitCode = 1;
  }
}

async function printCredentialStatus(): Promise<boolean> {
  const inline = process.env['DOCKET_ACCESS_TOKEN']?.trim() ?? '';
  if (inline !== '') {
    process.stdout.write('Credentials: DOCKET_ACCESS_TOKEN environment variable\n');
    return true;
  }
  const tokenFile = process.env['DOCKET_TOKEN_FILE']?.trim() ?? '';
  if (tokenFile !== '') {
    process.stdout.write(`Credentials: DOCKET_TOKEN_FILE (${tokenFile})\n`);
    return true;
  }
  const credsPath = defaultCredentialsPath(process.env);
  const stored = await readJsonIfPresent(credsPath).catch(() => null);
  if (isRecord(stored) && stored['schemaVersion'] === CREDENTIALS_SCHEMA_VERSION) {
    const expiresAt = typeof stored['expiresAt'] === 'string' ? stored['expiresAt'] : 'unknown';
    process.stdout.write(`Credentials: signed in at ${credsPath} (expires ${expiresAt})\n`);
    return true;
  }
  process.stdout.write('Credentials: not signed in (run "node gate.ts login" to connect Docket)\n');
  return false;
}

async function runAuthOrCheckCommand(
  command: string,
  rest: readonly string[],
  runCheck: RunCliOptions['runCheck'],
): Promise<void> {
  const mcpUrl = (process.env['DOCKET_MCP_URL'] ?? DEFAULT_MCP_URL).trim();
  if (command === 'login') {
    const result = await loginDocket({
      mcpUrl,
      env: process.env,
      onAuthUrl: (url) => {
        process.stdout.write(`Opening your browser to sign in to Docket:\n${url}\n`);
      },
    });
    process.stdout.write(`Signed in to Docket.\nCredentials saved to ${result.credentialsPath}\n`);
    process.stdout.write(`Access token expires at ${result.expiresAt}\n`);
    return;
  }
  if (command === 'logout') {
    const result = await logoutDocket({ env: process.env });
    process.stdout.write(`Removed local Docket credentials at ${result.credentialsPath}\n`);
    return;
  }
  if (command === 'status') {
    await printStatus(rest, runCheck);
    return;
  }
  if (command === 'check') {
    const output = await runCheck({ env: { ...process.env, CURFEW_SUNRISE_ACTION: 'check' } });
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    return;
  }
  throw new Error(`Unknown command "${command}". Run "node gate.ts help" for usage.`);
}
