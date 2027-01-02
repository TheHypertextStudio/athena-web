import { describe, expect, it } from 'vitest';

import {
  assertSafeEmailUrl,
  changeEmailConfirmationEmail,
  dailyDigestEmail,
  deletionCanceledEmail,
  deletionScheduledEmail,
  exportReadyEmail,
  passkeyAddedEmail,
  recoveryCodesRegeneratedEmail,
  recoveryCodeUsedEmail,
  verificationCodeEmail,
  workspaceInvitationEmail,
} from '../../src/index';

describe('unified email template catalog', () => {
  it('renders every transactional template with a replyable sender role and no no-reply copy', () => {
    const rendered = [
      verificationCodeEmail({ name: 'Ada', code: '482913' }),
      changeEmailConfirmationEmail({
        name: 'Ada',
        newEmail: 'ada+new@example.com',
        url: 'https://app.clearthedocket.com/verify-email?token=abc',
      }),
      recoveryCodeUsedEmail({ name: 'Grace' }),
      passkeyAddedEmail({ name: 'Ada' }),
      recoveryCodesRegeneratedEmail({ name: 'Ada' }),
      deletionScheduledEmail({ name: 'Ada', deleteAfterAt: '2027-01-31T00:00:00.000Z' }),
      deletionCanceledEmail({ name: 'Ada' }),
      exportReadyEmail({
        name: 'Ada',
        downloadUrl: 'https://api.clearthedocket.com/v1/me/account/exports/exp_1',
        expiresAt: '2027-01-08T00:00:00.000Z',
      }),
      workspaceInvitationEmail({
        workspaceName: 'Hypertext Studio',
        roleName: 'Member',
        asGuest: false,
        acceptUrl: 'https://app.clearthedocket.com/invite/tok_1',
        expiresInDays: 7,
      }),
      dailyDigestEmail({
        dateLabel: 'Friday, January 1, 2027',
        summaryHtml: '<p>Two tasks moved.</p>',
        summaryMarkdown: 'Two tasks moved.',
      }),
    ];

    for (const email of rendered) {
      expect(email.html).toContain('<!doctype html>');
      expect(email.html).toContain('support@clearthedocket.com');
      expect(email.html.toLowerCase()).not.toContain('no-reply');
      expect(email.html.toLowerCase()).not.toContain('noreply');
      expect(email.text.toLowerCase()).not.toContain('no-reply');
      expect(email.text.toLowerCase()).not.toContain('noreply');
      expect(email.text).toContain('— Docket');
      expect(email.text.toLowerCase()).toContain('reply directly to this email');
    }
  });

  it('routes templates to the intended sender roles', () => {
    expect(verificationCodeEmail({ name: 'Ada', code: '123456' }).senderRole).toBe('default');
    expect(
      workspaceInvitationEmail({
        workspaceName: 'Acme',
        roleName: 'Member',
        asGuest: true,
        acceptUrl: 'https://app.clearthedocket.com/invite/t',
        expiresInDays: 1,
      }).senderRole,
    ).toBe('default');
    expect(
      dailyDigestEmail({
        dateLabel: 'Monday',
        summaryHtml: '<p>Done</p>',
        summaryMarkdown: 'Done',
      }).senderRole,
    ).toBe('default');
    expect(passkeyAddedEmail({ name: null }).senderRole).toBe('security');
    expect(recoveryCodeUsedEmail({ name: null }).senderRole).toBe('security');
    expect(recoveryCodesRegeneratedEmail({ name: null }).senderRole).toBe('security');
    expect(
      changeEmailConfirmationEmail({
        name: null,
        newEmail: 'a@b.com',
        url: 'https://app.clearthedocket.com/verify',
      }).senderRole,
    ).toBe('security');
    expect(deletionCanceledEmail({ name: null }).senderRole).toBe('support');
    expect(
      deletionScheduledEmail({ name: null, deleteAfterAt: '2027-02-01T00:00:00.000Z' }).senderRole,
    ).toBe('support');
    expect(
      exportReadyEmail({
        name: null,
        downloadUrl: 'https://api.clearthedocket.com/export',
        expiresAt: '2027-02-01T00:00:00.000Z',
      }).senderRole,
    ).toBe('support');
  });

  it('escapes untrusted text in HTML bodies and rejects unsafe button URLs', () => {
    const invite = workspaceInvitationEmail({
      workspaceName: '<script>alert(1)</script> Ops',
      roleName: 'Admin & Owner',
      asGuest: true,
      acceptUrl: 'https://app.clearthedocket.com/invite/tok',
      expiresInDays: 1,
    });
    expect(invite.html).not.toContain('<script>');
    expect(invite.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; Ops');
    expect(invite.html).toContain('Admin &amp; Owner (Guest)');
    expect(invite.text).toContain('Expires in: 1 day');

    expect(() => assertSafeEmailUrl('javascript:alert(1)')).toThrow(/not permitted/);
    expect(() => assertSafeEmailUrl('/relative/path')).toThrow(/not a valid absolute URL/);
  });

  it('handles named and unnamed greetings cleanly across HTML and text', () => {
    const named = verificationCodeEmail({ name: 'Ada', code: '482913' });
    expect(named.text.startsWith('Hi Ada,')).toBe(true);
    expect(named.html).toContain('Hi Ada,');

    const unnamed = verificationCodeEmail({ name: '   ', code: '000000' });
    expect(unnamed.text.startsWith('Hi,')).toBe(true);
    expect(unnamed.html).toContain('>Hi,</p>');
  });
});
