import type { DBAdapter } from '@better-auth/core/db/adapter';
import { describe, expect, it, vi } from 'vitest';

import { registerDocketOAuthResources } from '../src/oauth-resource-registry';

const RESOURCES = {
  issuer: 'https://api.example.test/api/auth',
  mcpResource: 'https://api.example.test/mcp',
  restResource: 'https://api.example.test/v1',
};

/** A row lookup sequence and insert outcome for one fake adapter. */
interface FakeAdapterScript {
  readonly lookups: readonly unknown[];
  readonly insertError?: Error;
}

function fakeAdapter(script: FakeAdapterScript): {
  adapter: DBAdapter;
  create: ReturnType<typeof vi.fn>;
} {
  const lookups = [...script.lookups];
  const create = vi.fn(async () => {
    if (script.insertError) throw script.insertError;
    return {};
  });
  const adapter = {
    findOne: vi.fn(async () => lookups.shift() ?? null),
    create,
  } as unknown as DBAdapter;
  return { adapter, create };
}

describe('registerDocketOAuthResources', () => {
  it('inserts only the resources that have no row', async () => {
    const { adapter, create } = fakeAdapter({ lookups: [{ id: 'existing' }, null] });

    await registerDocketOAuthResources(adapter, RESOURCES);

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'oauthResource',
        data: expect.objectContaining({ identifier: RESOURCES.restResource }),
      }),
    );
  });

  it('accepts a row a concurrent request inserted first', async () => {
    const { adapter } = fakeAdapter({
      lookups: [null, { id: 'raced' }, { id: 'existing' }],
      insertError: new Error('duplicate key'),
    });

    await expect(registerDocketOAuthResources(adapter, RESOURCES)).resolves.toBeUndefined();
  });

  it('fails when the insert fails and the row is still missing', async () => {
    const insertError = new Error('database unavailable');
    const { adapter } = fakeAdapter({ lookups: [null, null], insertError });

    await expect(registerDocketOAuthResources(adapter, RESOURCES)).rejects.toBe(insertError);
  });
});
