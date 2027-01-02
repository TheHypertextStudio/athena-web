/**
 * Read-only audit of `athena_mail_outbox` counts by delivery status.
 *
 * @remarks
 * Prints only aggregate counts and the oldest waiting timestamp — never recipient addresses,
 * subjects, message bodies, or provider payloads. Uses `DATABASE_URL` from the current shell
 * inside a read-only transaction.
 *
 * Usage:
 *   DATABASE_URL="postgres://..." pnpm exec tsx scripts/athena-mail-outbox-audit.ts
 */
import postgres from 'postgres';

interface OutboxStatusRow {
  readonly status: string;
  readonly count: number;
  readonly oldest_at: string | Date | null;
}

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  console.error('Missing DATABASE_URL environment variable.');
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 10 });

try {
  const rows = await sql.begin(
    'read only',
    async (tx) =>
      tx<OutboxStatusRow[]>`
      select
        status,
        count(*)::int as count,
        min(created_at) as oldest_at
      from athena_mail_outbox
      group by status
      order by status asc
    `,
  );

  const byStatus = new Map<string, number>();
  let oldestWaiting: Date | null = null;
  for (const row of rows) {
    byStatus.set(row.status, row.count);
    if (row.status !== 'queued' && row.status !== 'sending') continue;
    if (row.oldest_at === null) continue;
    const candidate = row.oldest_at instanceof Date ? row.oldest_at : new Date(row.oldest_at);
    if (!oldestWaiting || candidate < oldestWaiting) {
      oldestWaiting = candidate;
    }
  }

  console.log(
    JSON.stringify(
      {
        queued: byStatus.get('queued') ?? 0,
        sending: byStatus.get('sending') ?? 0,
        failed: byStatus.get('failed') ?? 0,
        bounced: byStatus.get('bounced') ?? 0,
        uncertain: byStatus.get('uncertain') ?? 0,
        sent: byStatus.get('sent') ?? 0,
        canceled: byStatus.get('canceled') ?? 0,
        oldestQueuedAt: oldestWaiting?.toISOString() ?? null,
      },
      null,
      2,
    ),
  );
} finally {
  await sql.end({ timeout: 5 });
}
