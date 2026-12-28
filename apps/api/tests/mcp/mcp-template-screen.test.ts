/** `define_template`: configuring and clearing Initiative overview screens over MCP. */
import type * as DbModule from '@docket/db';
import { FUNDRAISING_CAMPAIGN_SCREEN, PRODUCT_LAUNCH_SCREEN } from '@docket/work/template-gallery';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { registerTools as RegisterTools } from '../../src/mcp/tools';
import { getMigratedDb } from '../support/db';
import { resetAuthMocks } from '../support/auth-mock';
import { body, closeCatalogClients, connectCatalog, errorText } from './mcp-catalog-harness';
import { seedMcpUpdateOrg } from './mcp-update-tool-fixtures';

let schema!: typeof DbModule;
let registerTools!: typeof RegisterTools;

beforeAll(async () => {
  schema = await getMigratedDb();
  registerTools = (await import('../../src/mcp/tools')).registerTools;
});

afterEach(async () => {
  await closeCatalogClients();
  resetAuthMocks();
});

interface TemplateFieldChange {
  field: string;
  from: string;
  to: string;
}

interface TemplateChangeEntry {
  id: string;
  fields: TemplateFieldChange[];
}

interface TemplateResult {
  changed: number;
  revision: number;
  publicationState: 'draft' | 'published' | 'archived';
  workTypeVersionId: string | null;
  changes: TemplateChangeEntry[];
}

async function savedTemplate(id: string) {
  const [row] = await schema.db.select().from(schema.template).where(eq(schema.template.id, id));
  if (!row) throw new Error('Expected template row to exist.');
  return row;
}

describe('define_template screen wiring', () => {
  it('saves, preserves, updates, and clears an initiative screen in draft edits', async () => {
    const seed = await seedMcpUpdateOrg(schema.db, schema, ['view', 'contribute']);
    const client = await connectCatalog(registerTools, seed.ctx);

    const created = body<TemplateResult>(
      await client.callTool({
        name: 'define_template',
        arguments: {
          orgId: seed.orgId,
          action: 'draft',
          name: 'Product launch copy',
          payload: { targetType: 'initiative', description: '## Launch' },
          screen: PRODUCT_LAUNCH_SCREEN,
        },
      }),
    );
    const id = created.changes[0]?.id ?? '';
    expect(created.changed).toBe(1);
    expect((await savedTemplate(id)).draftDefinition.screen).toEqual(PRODUCT_LAUNCH_SCREEN);

    const renamed = body<TemplateResult>(
      await client.callTool({
        name: 'define_template',
        arguments: {
          orgId: seed.orgId,
          action: 'draft',
          template: id,
          expectedRevision: created.revision,
          name: 'Q3 product launch',
        },
      }),
    );
    expect((await savedTemplate(id)).draftDefinition.screen).toEqual(PRODUCT_LAUNCH_SCREEN);

    const switched = body<TemplateResult>(
      await client.callTool({
        name: 'define_template',
        arguments: {
          orgId: seed.orgId,
          action: 'draft',
          template: id,
          expectedRevision: renamed.revision,
          screen: FUNDRAISING_CAMPAIGN_SCREEN,
        },
      }),
    );
    expect((await savedTemplate(id)).draftDefinition.screen).toEqual(FUNDRAISING_CAMPAIGN_SCREEN);
    expect(switched.changes[0]?.fields.some((entry) => entry.field === 'screen')).toBe(true);

    const cleared = body<TemplateResult>(
      await client.callTool({
        name: 'define_template',
        arguments: {
          orgId: seed.orgId,
          action: 'draft',
          template: id,
          expectedRevision: switched.revision,
          screen: null,
        },
      }),
    );
    expect(cleared.changed).toBe(1);
    expect((await savedTemplate(id)).draftDefinition.screen).toBeUndefined();
    expect(Object.hasOwn((await savedTemplate(id)).draftDefinition, 'screen')).toBe(false);
  });

  it('refuses a screen on non-initiative templates and on legacy writes without action draft', async () => {
    const seed = await seedMcpUpdateOrg(schema.db, schema, ['view', 'contribute']);
    const client = await connectCatalog(registerTools, seed.ctx);

    const wrongKind = await client.callTool({
      name: 'define_template',
      arguments: {
        orgId: seed.orgId,
        action: 'draft',
        name: 'Project with screen',
        payload: { targetType: 'project', description: '## Brief' },
        screen: PRODUCT_LAUNCH_SCREEN,
      },
    });
    expect(wrongKind.isError).toBe(true);
    expect(errorText(wrongKind)).toContain('screen');

    const legacyWrite = await client.callTool({
      name: 'define_template',
      arguments: {
        orgId: seed.orgId,
        name: 'Legacy screen',
        payload: { targetType: 'initiative', description: '## Brief' },
        screen: PRODUCT_LAUNCH_SCREEN,
      },
    });
    expect(legacyWrite.isError).toBe(true);
    expect(errorText(legacyWrite)).toContain('action');
  });
});
