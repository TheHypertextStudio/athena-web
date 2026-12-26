/**
 * One trip to the database for each query Drizzle sends through postgres-js.
 *
 * @remarks
 * postgres-js asks Postgres which type each parameter has, waits for the answer, and only then sends
 * the values, so a query with a parameter costs two trips. It needs those types to turn JavaScript
 * values into text. Drizzle has already done that for almost every value, and Postgres works out the
 * types by itself when they are left open, so the question can be skipped and everything sent at
 * once.
 *
 * Named prepared statements would also save the trip, but only from the second use, and they break
 * when a migration changes a column's type under a running server: postgres-js 3.4.9 then leaves most
 * of the waiting queries unanswered for good. Nothing is kept between queries here.
 */
import type { Sql, TransactionSql } from 'postgres';

/** The part of a postgres-js client, or of an open transaction, that sends raw queries. */
type QuerySender = Pick<Sql, 'unsafe'>;

/**
 * Whether postgres-js writes a value the same way with and without knowing its database type.
 *
 * Dates, byte arrays, lists and plain objects need the type, so a query with one of those still
 * asks first.
 */
function isWrittenWithoutType(value: unknown): boolean {
  return value === null || ['string', 'number', 'boolean', 'bigint'].includes(typeof value);
}

/**
 * Tell postgres-js not to take another query on this connection until this one is answered.
 *
 * A query that asks for its types first already holds its connection. Keeping that rule means a fast
 * query is never queued behind a slow one while another connection is about to be free.
 */
function holdConnection(): boolean {
  return false;
}

/** Make `sender.unsafe` send a query and its values together whenever the values allow it. */
function sendInOneTrip(sender: QuerySender): void {
  const send = sender.unsafe.bind(sender);
  sender.unsafe = ((query, parameters = [], options = {}) => {
    if (parameters.length === 0 || !parameters.every(isWrittenWithoutType)) {
      return send(query, parameters, options);
    }
    const held = { onexecute: holdConnection, ...options };
    const pending = send(query, parameters, held);
    // postgres-js sets this flag just before it sends a query that has parameters, and has no option
    // for it. `single-trip-queries.test.ts` fails if an upgrade stops reading it.
    void Object.defineProperty(pending, 'describeFirst', {
      get: () => false,
      set: () => undefined,
    });
    return pending;
  }) as QuerySender['unsafe'];
}

/** Cover the queries of an open transaction, and of every savepoint inside it. */
function coverTransaction(transaction: TransactionSql): TransactionSql {
  sendInOneTrip(transaction);
  const savepoint = transaction.savepoint.bind(transaction) as (...args: unknown[]) => unknown;
  transaction.savepoint = ((...args: unknown[]) =>
    savepoint(...args.map(coverCallback))) as TransactionSql['savepoint'];
  return transaction;
}

/** Wrap a transaction callback so that the transaction it receives is covered too. */
function coverCallback(argument: unknown): unknown {
  if (typeof argument !== 'function') return argument;
  const run = argument as (transaction: TransactionSql) => unknown;
  return (transaction: TransactionSql) => run(coverTransaction(transaction));
}

/**
 * Send every query Drizzle makes through a postgres-js client in one trip, in and out of
 * transactions.
 *
 * @param client - The client. It is changed in place, because Drizzle keeps its own reference.
 * @returns the same client.
 */
export function withSingleTripQueries(client: Sql): Sql {
  sendInOneTrip(client);
  const begin = client.begin.bind(client) as (...args: unknown[]) => unknown;
  client.begin = ((...args: unknown[]) => begin(...args.map(coverCallback))) as Sql['begin'];
  return client;
}
