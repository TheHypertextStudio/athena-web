import { describe, expect, it } from 'vitest';

import { accountLabel } from '@/lib/account-label';

describe('accountLabel', () => {
  it('is null without a session', () => {
    expect(accountLabel(null)).toBeNull();
    expect(accountLabel(undefined)).toBeNull();
  });

  it('names the account by its email', () => {
    expect(accountLabel({ user: { email: 'ada@docket.test', name: 'Ada' } })).toBe(
      'ada@docket.test',
    );
  });

  it('falls back to the name when the account has no real email', () => {
    expect(
      accountLabel({
        user: { email: '0123456789abcdef0123456789abcdef@atproto.invalid', name: 'Ada' },
      }),
    ).toBe('Ada');
  });
});
