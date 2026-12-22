import { beforeEach, describe, expect, it, vi } from 'vitest';

import { introduction } from '../support/invitation';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('../../src/lib/query-server', () => ({
  getServerApi: () =>
    Promise.resolve({ v1: { invitations: { ':token': { introduction: { $get: get } } } } }),
}));

import { readInvitationIntroduction } from '../../src/app/(auth)/_lib/invitation-introduction';

beforeEach(() => {
  get.mockReset();
});

describe('readInvitationIntroduction', () => {
  it('reads the invitation a visitor is returning to', async () => {
    get.mockResolvedValue({ ok: true, json: () => Promise.resolve(introduction()) });

    await expect(readInvitationIntroduction('/invitations/tok%2Dabc?from=mail')).resolves.toEqual(
      introduction(),
    );
    expect(get).toHaveBeenCalledWith({ param: { token: 'tok-abc' } }, expect.anything());
  });

  it.each([null, '/today', '/invitations/%E0%A4%A'])('asks nothing for %s', async (path) => {
    await expect(readInvitationIntroduction(path)).resolves.toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  it('never blocks sign-in when the read fails', async () => {
    get.mockResolvedValueOnce({ ok: false });
    await expect(readInvitationIntroduction('/invitations/tok')).resolves.toBeNull();
    get.mockRejectedValueOnce(new Error('offline'));
    await expect(readInvitationIntroduction('/invitations/tok')).resolves.toBeNull();
  });
});
