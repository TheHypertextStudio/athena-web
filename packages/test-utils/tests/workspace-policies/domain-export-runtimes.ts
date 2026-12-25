/** The runtime part of one domain's entry in `domains/registry.json`. */
export interface DomainRuntimes {
  /** Extra runtimes for single exports that are safe outside the domain's own runtimes. */
  readonly additionalExportRuntimes?: Readonly<Record<string, readonly string[]>>;
  readonly packageName: string;
  /** Runtimes that may import every public export of the domain. */
  readonly supportedDeployableRuntimes: readonly string[];
}

/** The parts of a registry entry needed to check its runtimes. */
export interface DomainRuntimeEntry extends DomainRuntimes {
  readonly id: string;
  readonly publicExports: readonly string[];
}

/** Runtimes that a registry entry may name. */
const DEPLOYABLE_RUNTIMES: ReadonlySet<string> = new Set([
  'admin',
  'api',
  'desktop',
  'runner',
  'web',
]);

/**
 * Decide whether a runtime may import a domain module.
 *
 * @param registration - The registry entry of the domain that owns the module.
 * @param specifier - The full import specifier, such as `@docket/billing/catalog`.
 * @param runtime - The deployable runtime whose source holds the import.
 */
export function supportsDeployableRuntime(
  registration: DomainRuntimes,
  specifier: string,
  runtime: string,
): boolean {
  if (registration.supportedDeployableRuntimes.includes(runtime)) return true;
  const exportName = `.${specifier.slice(registration.packageName.length)}`;
  return registration.additionalExportRuntimes?.[exportName]?.includes(runtime) ?? false;
}

/** List every unknown, repeated or misplaced runtime in one registry entry. */
export function deployableRuntimeViolations(domain: DomainRuntimeEntry): string[] {
  const entry = `domains/registry.json entry ${domain.id}`;
  const supported = domain.supportedDeployableRuntimes;
  const violations = runtimeListViolations(supported, entry);
  for (const [exportName, runtimes] of Object.entries(domain.additionalExportRuntimes ?? {})) {
    if (!domain.publicExports.includes(exportName)) {
      violations.push(`${entry} adds runtimes to undeclared export ${exportName}`);
    }
    violations.push(...runtimeListViolations(runtimes, `${entry} export ${exportName}`));
    for (const runtime of runtimes.filter((name) => supported.includes(name))) {
      violations.push(`${entry} export ${exportName} repeats domain runtime ${runtime}`);
    }
  }
  return violations;
}

function runtimeListViolations(runtimes: readonly string[], location: string): string[] {
  const duplicates = new Set(runtimes.filter((name, index) => runtimes.indexOf(name) !== index));
  return [
    ...runtimes
      .filter((name) => !DEPLOYABLE_RUNTIMES.has(name))
      .map((name) => `${location} has unknown runtime ${name}`),
    ...[...duplicates].map((name) => `${location} duplicates runtime ${name}`),
  ];
}
