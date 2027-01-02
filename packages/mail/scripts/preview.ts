/** Generate a local HTML gallery of every Docket transactional email template. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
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
  type MailSenderRole,
  type RenderedEmail,
} from '../src/index';

interface PreviewEntry {
  readonly slug: string;
  readonly label: string;
  readonly email: RenderedEmail;
}

const SENDER_LABELS: Record<MailSenderRole, string> = {
  default: 'Docket <hello@clearthedocket.com>',
  support: 'Docket Support <support@clearthedocket.com>',
  security: 'Docket Security <security@clearthedocket.com>',
};

const ENTRIES: readonly PreviewEntry[] = [
  {
    slug: 'verification-code',
    label: 'Verification code',
    email: verificationCodeEmail({ name: 'Ada Lovelace', code: '482913' }),
  },
  {
    slug: 'workspace-invitation',
    label: 'Workspace invitation',
    email: workspaceInvitationEmail({
      workspaceName: 'Hypertext Studio',
      roleName: 'Member',
      asGuest: false,
      acceptUrl: 'https://app.clearthedocket.com/invite/sample-token-1234',
      expiresInDays: 7,
    }),
  },
  {
    slug: 'daily-digest',
    label: 'Daily digest',
    email: dailyDigestEmail({
      dateLabel: 'Friday, January 1, 2027',
      summaryHtml:
        '<p style="margin:0 0 12px 0;">Here is what moved across your workspaces today.</p>' +
        '<ul style="margin:0 0 12px 0;padding-left:20px;">' +
        '<li style="margin:0 0 6px 0;"><strong>Email redesign:</strong> Replaced no-reply senders with real routed addresses.</li>' +
        '<li style="margin:0 0 6px 0;"><strong>Launch checklist:</strong> Database password rotation completed and verified.</li>' +
        '</ul>' +
        '<p style="margin:0;">Next up: finalize Google OAuth consent verification.</p>',
      summaryMarkdown:
        'Here is what moved across your workspaces today.\n\n- Email redesign: Replaced no-reply senders with real routed addresses.\n- Launch checklist: Database password rotation completed and verified.\n\nNext up: finalize Google OAuth consent verification.',
    }),
  },
  {
    slug: 'change-email-confirmation',
    label: 'Change email confirmation',
    email: changeEmailConfirmationEmail({
      name: 'Ada Lovelace',
      newEmail: 'ada@hypertext.studio',
      url: 'https://app.clearthedocket.com/verify-email?token=sample-token',
    }),
  },
  {
    slug: 'recovery-code-used',
    label: 'Recovery code used',
    email: recoveryCodeUsedEmail({ name: 'Grace Hopper' }),
  },
  {
    slug: 'passkey-added',
    label: 'Passkey added',
    email: passkeyAddedEmail({ name: 'Ada Lovelace' }),
  },
  {
    slug: 'recovery-codes-regenerated',
    label: 'Recovery codes regenerated',
    email: recoveryCodesRegeneratedEmail({ name: 'Ada Lovelace' }),
  },
  {
    slug: 'deletion-scheduled',
    label: 'Deletion scheduled',
    email: deletionScheduledEmail({
      name: 'Ada Lovelace',
      deleteAfterAt: '2027-01-31T00:00:00.000Z',
    }),
  },
  {
    slug: 'deletion-canceled',
    label: 'Deletion canceled',
    email: deletionCanceledEmail({ name: 'Ada Lovelace' }),
  },
  {
    slug: 'export-ready',
    label: 'Data export ready',
    email: exportReadyEmail({
      name: 'Ada Lovelace',
      downloadUrl: 'https://api.clearthedocket.com/v1/me/account/exports/sample-export',
      expiresAt: '2027-01-08T00:00:00.000Z',
    }),
  },
];

function parseOutDir(argv: readonly string[]): string {
  const flagIndex = argv.indexOf('--out');
  if (flagIndex >= 0 && argv[flagIndex + 1]) {
    return resolve(argv[flagIndex + 1] ?? '/tmp/docket-mail-preview');
  }
  return '/tmp/docket-mail-preview';
}

function escapeAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const outDir = parseOutDir(process.argv.slice(2));
mkdirSync(outDir, { recursive: true });

for (const entry of ENTRIES) {
  writeFileSync(join(outDir, `${entry.slug}.html`), entry.email.html, 'utf8');
  writeFileSync(join(outDir, `${entry.slug}.txt`), entry.email.text, 'utf8');
}

const cards = ENTRIES.map(
  (entry) =>
    `<section style="margin:0 0 32px 0;background:#fff;border:1px solid #93b2bf;border-radius:12px;overflow:hidden;">` +
    `<header style="padding:14px 18px;border-bottom:1px solid #d5e5eb;font-family:system-ui,sans-serif;font-size:13px;color:#234858;">` +
    `<strong>${escapeAttr(entry.label)}</strong> &middot; ` +
    `<span>From: ${escapeAttr(SENDER_LABELS[entry.email.senderRole])}</span> &middot; ` +
    `<span>Subject: ${escapeAttr(entry.email.subject)}</span>` +
    `</header>` +
    `<iframe src="${escapeAttr(entry.slug)}.html" style="width:100%;height:560px;border:0;display:block;" title="${escapeAttr(entry.label)}"></iframe>` +
    `</section>`,
).join('\n');

const gallery = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Docket Email Preview</title>
</head>
<body style="margin:0;padding:24px;background:#e2ecf0;color:#234858;font-family:system-ui,sans-serif;">
<h1 style="margin:0 0 8px 0;font-size:24px;">Docket email templates (${String(ENTRIES.length)})</h1>
<p style="margin:0 0 24px 0;font-size:14px;color:#466573;">Every template uses a real routed sender and shares the Docket blueprint layout.</p>
${cards}
</body>
</html>`;

writeFileSync(join(outDir, 'index.html'), gallery, 'utf8');
console.log(`Wrote ${String(ENTRIES.length)} email previews to ${outDir}/index.html`);
