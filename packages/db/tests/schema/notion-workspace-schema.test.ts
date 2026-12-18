import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import {
  notionWorkspace,
  notionWorkspaceObject,
  notionWorkspaceOperation,
  notionWorkspaceRecord,
  notionWorkspaceSource,
} from '../../src/schema/notion-workspace';

interface ForeignKeyShape {
  readonly columns: readonly string[];
  readonly foreignTable: string;
  readonly onDelete: string | undefined;
}

function foreignKeys(table: PgTable): readonly ForeignKeyShape[] {
  return getTableConfig(table).foreignKeys.map((key) => {
    const reference = key.reference();
    return {
      columns: reference.columns.map((column) => column.name),
      foreignTable: getTableConfig(reference.foreignTable).name,
      onDelete: key.onDelete,
    };
  });
}

describe('Notion workspace adoption schema', () => {
  it('scopes the workspace to its organization and to an integration of that organization', () => {
    expect(foreignKeys(notionWorkspace)).toEqual(
      expect.arrayContaining([
        { columns: ['organization_id'], foreignTable: 'organization', onDelete: 'cascade' },
        expect.objectContaining({
          columns: ['integration_id', 'organization_id'],
          foreignTable: 'integration',
        }),
      ]),
    );
  });

  it.each([
    ['sources', notionWorkspaceSource],
    ['records', notionWorkspaceRecord],
    ['objects', notionWorkspaceObject],
    ['operations', notionWorkspaceOperation],
  ])('removes adoption %s with their workspace', (_label, table) => {
    expect(foreignKeys(table)).toContainEqual(
      expect.objectContaining({ foreignTable: 'notion_workspace', onDelete: 'cascade' }),
    );
    expect(
      getTableConfig(table).indexes.length + getTableConfig(table).uniqueConstraints.length,
    ).toBeGreaterThan(0);
  });
});
