/** Google calendar credentials resolve through the user's one matching linked account. */
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { auth } from '@docket/auth';

import { createGoogleCredentialResolver } from '../../src/routes/calendar-google-adapter';
import type { DiscoveredCalendarConnection } from '../../src/routes/calendar-sync-engine';
import { getDb, seedGoogleAccount, seedUserWithHub } from '../support/routes-harness';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('defaultGetAccessToken (via createGoogleCredentialResolver() with no injected fetcher)', () => {
  /** A Google calendar connection backed by one real linked-account row. */
  interface SeededConnection {
    readonly connection: DiscoveredCalendarConnection;
    readonly accountRowId: string | undefined;
    readonly userId: string;
  }

  async function seededConnection(): Promise<SeededConnection> {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, 'Calendar user');
    await seedGoogleAccount(schema.db, schema, userId, 'google-sub-1');
    const [row] = await schema.db
      .select({ id: schema.account.id })
      .from(schema.account)
      .where(eq(schema.account.userId, userId));
    return {
      userId,
      accountRowId: row?.id,
      connection: {
        externalAccountId: 'google-sub-1',
        accountEmail: null,
        accountName: null,
        accountPictureUrl: null,
        raw: { userId, accountId: 'google-sub-1', scope: 'calendar' },
      },
    };
  }

  it("asks Better Auth for the token of the user's one matching linked account row", async () => {
    const { connection, accountRowId, userId } = await seededConnection();
    const spy = vi
      .spyOn(auth.api, 'getAccessToken')
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Better Auth's real return type carries fields this test doesn't need
      .mockResolvedValue({ accessToken: 'fresh-token' } as any);

    const resolveCredentials = createGoogleCredentialResolver();
    const result = await resolveCredentials(connection);

    expect(result).toEqual({ accessToken: 'fresh-token' });
    expect(spy).toHaveBeenCalledWith({ body: { accountId: accountRowId, userId } });
  });

  it('throws CalendarReauthRequiredError when getAccessToken resolves with no token', async () => {
    const { connection } = await seededConnection();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
    vi.spyOn(auth.api, 'getAccessToken').mockResolvedValue({ accessToken: null } as any);
    const resolveCredentials = createGoogleCredentialResolver();
    await expect(resolveCredentials(connection)).rejects.toThrow(
      'Google account needs reauthorization',
    );
  });

  it('throws CalendarReauthRequiredError when getAccessToken itself throws', async () => {
    const { connection } = await seededConnection();
    vi.spyOn(auth.api, 'getAccessToken').mockRejectedValue(new Error('refresh failed'));
    const resolveCredentials = createGoogleCredentialResolver();
    await expect(resolveCredentials(connection)).rejects.toThrow(
      'Google account needs reauthorization',
    );
  });
});
