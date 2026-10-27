import { readFile } from 'node:fs/promises';

import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let database: PGlite;

beforeAll(async () => {
  database = new PGlite();
  await database.exec(`
    CREATE TABLE organization (id text PRIMARY KEY);
    CREATE TABLE integration (id text PRIMARY KEY, organization_id text NOT NULL REFERENCES organization(id));
    CREATE TABLE retained_work (id text PRIMARY KEY);
    INSERT INTO organization VALUES ('org_one'), ('org_two');
    INSERT INTO integration VALUES ('integration_one', 'org_one'), ('integration_two', 'org_two');
    INSERT INTO retained_work VALUES ('task_one');
  `);
  await database.exec(
    await readFile(
      new URL('../drizzle/0202_notion_workspace_adoption.sql', import.meta.url),
      'utf8',
    ),
  );
  await database.exec(`
    INSERT INTO notion_workspace (id, organization_id, integration_id) VALUES
      ('workspace_one', 'org_one', 'integration_one'), ('workspace_two', 'org_two', 'integration_two');
    INSERT INTO notion_workspace_source (id, workspace_id, entity_type, external_data_source_id, is_primary) VALUES
      ('source_one', 'workspace_one', 'task', 'provider_one', true),
      ('source_other', 'workspace_one', 'task', 'provider_other', false),
      ('source_two', 'workspace_two', 'task', 'provider_two', true);
  `);
});

afterAll(async () => database.close());

describe('Notion adoption persistence boundaries', () => {
  it('allows multiple sources of one kind but rejects a second primary create destination', async () => {
    expect(
      (
        await database.query('SELECT id FROM notion_workspace_source WHERE workspace_id = $1', [
          'workspace_one',
        ])
      ).rows,
    ).toHaveLength(2);
    await expect(
      database.query(
        `INSERT INTO notion_workspace_source (id, workspace_id, entity_type, external_data_source_id, is_primary) VALUES ('source_third', 'workspace_one', 'task', 'provider_three', true)`,
      ),
    ).rejects.toThrow();
  });

  it('rejects an integration assigned to a foreign organization', async () => {
    await expect(
      database.query(
        `INSERT INTO notion_workspace (id, organization_id, integration_id) VALUES ('foreign_workspace', 'org_two', 'integration_one')`,
      ),
    ).rejects.toThrow();
  });

  it('rejects record/source bindings that cross workspace boundaries', async () => {
    await expect(
      database.query(
        `INSERT INTO notion_workspace_record (id, workspace_id, source_binding_id, entity_type, entity_id, external_page_id, role) VALUES ('foreign_record', 'workspace_one', 'source_two', 'task', 'task_one', 'page_one', 'canonical')`,
      ),
    ).rejects.toThrow();
  });

  it('preserves aliases while keeping exactly one canonical page per entity', async () => {
    await database.query(`INSERT INTO notion_workspace_record (id, workspace_id, source_binding_id, entity_type, entity_id, external_page_id, role) VALUES
      ('canonical_record', 'workspace_one', 'source_one', 'task', 'task_one', 'page_one', 'canonical'),
      ('alias_record', 'workspace_one', 'source_other', 'task', 'task_one', 'page_alias', 'alias')`);
    await expect(
      database.query(
        `INSERT INTO notion_workspace_record (id, workspace_id, source_binding_id, entity_type, entity_id, external_page_id, role) VALUES ('second_canonical', 'workspace_one', 'source_other', 'task', 'task_one', 'page_two', 'canonical')`,
      ),
    ).rejects.toThrow();
    await expect(
      database.query(
        `INSERT INTO notion_workspace_record (id, workspace_id, source_binding_id, entity_type, entity_id, external_page_id, role) VALUES ('duplicate_page', 'workspace_one', 'source_one', 'task', 'task_two', 'page_one', 'candidate')`,
      ),
    ).rejects.toThrow();
  });

  it('starts in review with no activation and cascades only connection metadata', async () => {
    expect(
      (
        await database.query<{ state: string }>(
          'SELECT state FROM notion_workspace WHERE id = $1',
          ['workspace_two'],
        )
      ).rows,
    ).toEqual([{ state: 'review' }]);
    await database.query('DELETE FROM notion_workspace WHERE id = $1', ['workspace_two']);
    expect(
      (await database.query('SELECT id FROM notion_workspace_source WHERE id = $1', ['source_two']))
        .rows,
    ).toEqual([]);
    expect((await database.query('SELECT id FROM retained_work')).rows).toEqual([
      { id: 'task_one' },
    ]);
    expect(
      (await database.query('SELECT id FROM integration WHERE id = $1', ['integration_two'])).rows,
    ).toEqual([{ id: 'integration_two' }]);
  });
});
