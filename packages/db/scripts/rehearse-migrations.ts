/**
 * Runs the pending migrations against a copy of a database and reports what they do to its data.
 *
 * @remarks
 * Only ever point this at a copy: it migrates the database it is given. It refuses to start unless
 * `MIGRATION_REHEARSAL=copy`, which `.github/workflows/rehearse-migrations.yml` sets after creating a
 * temporary Neon branch. The output holds table names, column names and counts, never a stored value.
 *
 * A file in `migration-checks/` named after a pending migration runs before it. It holds one `select`
 * that returns one row of counts, for a question the general report can't answer.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import postgres from 'postgres';

import { main as migrate } from '../src/migrate';
import { describeEffects, readDatabaseFill, type RunQuery } from '../src/migration-effects';

interface JournalEntry {
  readonly tag: string;
  readonly when: number;
}

const packageRoot = resolve(import.meta.dirname, '..');

/** The migrations in this checkout that the database has not run yet. */
async function pendingMigrations(run: RunQuery): Promise<string[]> {
  const journal = JSON.parse(
    readFileSync(resolve(packageRoot, 'drizzle/meta/_journal.json'), 'utf8'),
  ) as { readonly entries: readonly JournalEntry[] };
  const [last] = await run('select max(created_at)::text as at from drizzle.__drizzle_migrations');
  const appliedThrough = Number(last?.['at'] ?? 0);
  return journal.entries.filter((entry) => entry.when > appliedThrough).map((entry) => entry.tag);
}

/** Run the check written for a migration, if there is one. */
async function runCheck(run: RunQuery, tag: string): Promise<void> {
  const file = resolve(packageRoot, 'migration-checks', `${tag}.sql`);
  if (!existsSync(file)) return;
  const [row] = await run(readFileSync(file, 'utf8'));
  for (const [name, count] of Object.entries(row ?? {})) {
    console.log(`  ${name.replaceAll('_', ' ')}: ${String(count)}`);
  }
}

async function rehearse(): Promise<void> {
  const url = process.env['DATABASE_URL_UNPOOLED'];
  if (process.env['MIGRATION_REHEARSAL'] !== 'copy' || !url) {
    throw new Error(
      'This migrates the database it is given. Set MIGRATION_REHEARSAL=copy and point ' +
        'DATABASE_URL_UNPOOLED at a disposable copy.',
    );
  }
  const client = postgres(url, { max: 1, prepare: false, onnotice: () => undefined });
  const run: RunQuery = async (statement) => [...(await client.unsafe(statement))];
  try {
    const pending = await pendingMigrations(run);
    console.log(`Pending migrations: ${pending.length === 0 ? 'none' : ''}`);
    for (const tag of pending) {
      console.log(tag);
      await runCheck(run, tag);
    }
    const before = await readDatabaseFill(run);
    const started = performance.now();
    await migrate();
    console.log(`Migrated in ${((performance.now() - started) / 1000).toFixed(1)} s`);
    const effects = describeEffects(before, await readDatabaseFill(run));
    console.log(effects.length === 0 ? 'No existing data changed.' : 'Changes to existing data:');
    for (const line of effects) console.log(`  ${line}`);
  } finally {
    await client.end();
  }
}

await rehearse();
