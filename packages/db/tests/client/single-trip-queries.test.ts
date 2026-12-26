import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import postgres, { type Sql } from 'postgres';

import { withSingleTripQueries } from '../../src/single-trip-queries';

/**
 * What postgres-js puts on the wire, read by a stand-in server that never answers a query.
 *
 * A query sent whole is Parse, Describe, Bind, Execute, Sync. One that asks for its types first stops
 * after Describe and waits. This is what fails if a postgres-js upgrade stops reading the flag
 * `withSingleTripQueries` sets.
 */

const READY = Buffer.from([0x5a, 0, 0, 0, 5, 0x49]);
const READY_IN_TRANSACTION = Buffer.from([0x5a, 0, 0, 0, 5, 0x54]);
const AUTHENTICATED = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0]);

/** Split one chunk from the client into message letters. Every message is a letter and a length. */
function messageLetters(chunk: Buffer): string {
  let letters = '';
  for (let at = 0; at < chunk.length; at += 1 + chunk.readUInt32BE(at + 1)) {
    letters += String.fromCharCode(chunk[at] ?? 0);
  }
  return letters;
}

/** Answer a simple command such as `begin`, leaving the connection inside a transaction. */
function commandDone(): Buffer {
  const tag = Buffer.from('BEGIN\0');
  const header = Buffer.alloc(5);
  header.write('C');
  header.writeUInt32BE(4 + tag.length, 1);
  return Buffer.concat([header, tag, READY_IN_TRANSACTION]);
}

let server: Server;
let client: Sql;
let queries: string[];
let sockets: Socket[];
let onQuery: () => void;

beforeEach(async () => {
  queries = [];
  sockets = [];
  server = createServer((socket) => {
    sockets.push(socket);
    let started = false;
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      if (!started) {
        started = true;
        socket.write(Buffer.concat([AUTHENTICATED, READY]));
        return;
      }
      const letters = messageLetters(chunk);
      if (letters === 'Q') {
        socket.write(commandDone());
        return;
      }
      queries.push(letters);
      onQuery();
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  client = withSingleTripQueries(
    postgres(`postgres://docket@127.0.0.1:${String(port)}/docket`, {
      prepare: false,
      fetch_types: false,
      max: 1,
    }),
  );
});

afterEach(async () => {
  await client.end({ timeout: 0 });
  for (const socket of sockets) socket.destroy();
  server.close();
});

/** Start a query and wait for what the server receives before it has answered anything. */
async function firstMessage(start: () => Promise<unknown>): Promise<string | undefined> {
  const received = new Promise<void>((resolve) => {
    onQuery = resolve;
  });
  // The server never answers, so the query only ends when the test closes the connection.
  start().catch(() => undefined);
  await received;
  return queries[0];
}

describe('withSingleTripQueries', () => {
  it('sends a query and its values together', async () => {
    const sent = await firstMessage(async () =>
      client.unsafe('select $1, $2, $3, $4', ['a', 1, true, null]),
    );
    expect(sent).toBe('PDBES');
  });

  it('asks for the types first when a value cannot be written without them', async () => {
    const sent = await firstMessage(async () => client.unsafe('select $1', [['a', 'b']]));
    expect(sent).toBe('PDH');
  });

  it('covers queries inside a transaction and a savepoint', async () => {
    const inTransaction = await firstMessage(async () =>
      client.begin(async (transaction) =>
        transaction.savepoint(async (inner) => inner.unsafe('select $1', ['a'])),
      ),
    );
    expect(inTransaction).toBe('PDBES');
  });
});
