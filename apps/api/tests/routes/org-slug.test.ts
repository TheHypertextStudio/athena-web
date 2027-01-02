import { beforeAll, describe, expect, it } from 'vitest';

import type * as HelpersModule from '../../src/routes/org-helpers';
import { getDb } from '../support/routes-harness';

let schema!: Awaited<ReturnType<typeof getDb>>;
let resolveUniqueSlug!: typeof HelpersModule.resolveUniqueSlug;

beforeAll(async () => {
  schema = await getDb();
  ({ resolveUniqueSlug } = await import('../../src/routes/org-helpers'));
});

describe('resolveUniqueSlug', () => {
  it('keeps numbering a name that many workspaces already use', async () => {
    // Sixty is past one batch of candidates, so the search has to carry on into a second.
    await schema.db.insert(schema.organization).values(
      Array.from({ length: 60 }, (_, index) => ({
        name: 'Popular Name',
        slug: index === 0 ? 'popular-name' : `popular-name-${index + 1}`,
      })),
    );

    await expect(resolveUniqueSlug('popular-name', false)).resolves.toBe('popular-name-61');
    await expect(resolveUniqueSlug('popular-name', true)).rejects.toMatchObject({
      code: 'public_name_taken',
    });
  });
});
