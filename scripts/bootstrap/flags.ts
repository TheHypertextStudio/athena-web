/**
 * CLI flag parser and usage text for `pnpm bootstrap`.
 */

/** Parsed phase controls accepted by `pnpm bootstrap -- <flags>`. */
export interface BootstrapFlags {
  readonly production: boolean;
  readonly skipLocal: boolean;
  readonly skipTunnel: boolean;
  readonly skipProduction: boolean;
  readonly skipInfrastructure: boolean;
  readonly skipProviders: boolean;
  readonly help: boolean;
}

const KNOWN_FLAGS = new Set([
  '--',
  '--production',
  '--skip-local',
  '--skip-tunnel',
  '--skip-production',
  '--skip-infrastructure',
  '--skip-providers',
  '--help',
  '-h',
]);

/**
 * Parse explicit bootstrap phase flags, rejecting misspellings instead of silently ignoring them.
 *
 * @param args - Raw CLI arguments after the script path.
 * @returns Validated phase flags.
 * @throws When a flag is unknown, mutually exclusive, or skips every bootstrap phase.
 */
export function parseBootstrapFlags(args: readonly string[]): BootstrapFlags {
  const normalized = args.filter((arg) => arg !== '--');
  const unknown = normalized.filter((arg) => !KNOWN_FLAGS.has(arg));
  if (unknown.length > 0) throw new Error(`Unknown bootstrap flag(s): ${unknown.join(', ')}`);

  const flags: BootstrapFlags = {
    production: normalized.includes('--production'),
    skipLocal: normalized.includes('--skip-local'),
    skipTunnel: normalized.includes('--skip-tunnel'),
    skipProduction: normalized.includes('--skip-production'),
    skipInfrastructure: normalized.includes('--skip-infrastructure'),
    skipProviders: normalized.includes('--skip-providers'),
    help: normalized.includes('--help') || normalized.includes('-h'),
  };

  validateFlagCombinations(flags);
  return flags;
}

function skipsAllProductionWork(flags: BootstrapFlags): boolean {
  return (
    flags.skipLocal &&
    flags.production &&
    flags.skipInfrastructure &&
    flags.skipProviders &&
    !flags.help
  );
}

function validateFlagCombinations(flags: BootstrapFlags): void {
  if (flags.production && flags.skipProduction) {
    throw new Error('--production and --skip-production cannot be used together');
  }
  if (flags.skipInfrastructure && flags.skipProduction) {
    throw new Error('--skip-infrastructure has no effect when production is skipped');
  }
  if (skipsAllProductionWork(flags)) {
    throw new Error('The selected flags would skip all local, infrastructure, and provider work');
  }
  if (flags.skipLocal && flags.skipProduction && !flags.help) {
    throw new Error('--skip-local and --skip-production would skip every bootstrap phase');
  }
}

/**
 * Render the bootstrap flags and the shortest production-provider invocation.
 *
 * @returns Multiline CLI help text.
 */
export function bootstrapHelp(): string {
  return [
    'Usage: pnpm bootstrap -- [flags]',
    '',
    '  --production       provision production without the opt-in prompt',
    '  --skip-local       skip local env and tunnel setup',
    '  --skip-tunnel      keep local env setup but skip the cloudflared tunnel',
    '  --skip-production  perform local setup only',
    '  --skip-infrastructure reuse existing GCP/GitHub foundation',
    '  --skip-providers   explicitly omit provider credential setup',
    '  --help, -h         show this help',
    '',
    'Fastest provider-only production setup (all providers):',
    '  pnpm bootstrap -- --skip-local --production --skip-infrastructure',
  ].join('\n');
}
