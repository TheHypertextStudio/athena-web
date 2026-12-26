import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { describeEffects, readDatabaseFill, type RunQuery } from '../../src/migration-effects';

let client: PGlite;
let run: RunQuery;

beforeEach(async () => {
  client = new PGlite('memory://');
  run = async (statement) => (await client.query<Record<string, unknown>>(statement)).rows;
  await client.exec(`
    create table work (id integer primary key, "Program Id" text, note text, unused text);
    insert into work values (1, 'a', 'x'), (2, 'b', 'y'), (3, null, 'z');
    create table leftover (id integer primary key);
    insert into leftover values (1), (2);
  `);
});

afterEach(async () => {
  await client.close();
});

/** Run a migration and describe what it did to the rows above. */
async function effectsOf(migration: string): Promise<string[]> {
  const before = await readDatabaseFill(run);
  await client.exec(migration);
  return describeEffects(before, await readDatabaseFill(run));
}

describe('describeEffects', () => {
  it('reports cleared and filled values by column', async () => {
    expect(
      await effectsOf(`
        update work set "Program Id" = null where id = 1;
        update work set unused = 'now set' where id > 1;
      `),
    ).toEqual(['work.Program Id: 1 values cleared', 'work.unused: 2 values filled in']);
  });

  it('counts a deleted row once, not again for each of its values', async () => {
    expect(await effectsOf('delete from work where id = 1')).toEqual(['work: -1 rows (3 to 2)']);
  });

  it('still reports a cleared column when rows were deleted too', async () => {
    expect(await effectsOf('delete from work where id = 1; update work set note = null')).toEqual([
      'work: -1 rows (3 to 2)',
      'work.note: 2 values cleared',
    ]);
  });

  it('reports a removed table and a removed column with what they held', async () => {
    expect(await effectsOf('drop table leftover; alter table work drop column note')).toEqual([
      'leftover: table removed, it held 2 rows',
      'work.note: column removed, it held 3 values',
    ]);
  });

  it('reports nothing for new tables and columns', async () => {
    expect(
      await effectsOf('create table extra (id integer); alter table work add column more text'),
    ).toEqual([]);
  });
});
