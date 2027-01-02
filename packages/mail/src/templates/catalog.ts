/** Complete typed catalog of Docket transactional email templates. */
import { linkSpan, renderEmailDocument, strongSpan, textSpan, type RenderedEmail } from './layout';

/** Input for {@link verificationCodeEmail}. */
export interface VerificationCodeEmailParams {
  readonly name: string | null;
  readonly code: string;
}

/** Input for {@link changeEmailConfirmationEmail}. */
export interface ChangeEmailConfirmationEmailParams {
  readonly name: string | null;
  readonly newEmail: string;
  readonly url: string;
}

/** Input for {@link recoveryCodeUsedEmail}. */
export interface RecoveryCodeUsedEmailParams {
  readonly name: string | null;
}

/** Input for {@link passkeyAddedEmail}. */
export interface PasskeyAddedEmailParams {
  readonly name: string | null;
}

/** Input for {@link recoveryCodesRegeneratedEmail}. */
export interface RecoveryCodesRegeneratedEmailParams {
  readonly name: string | null;
}

/** Input for {@link deletionScheduledEmail}. */
export interface DeletionScheduledEmailParams {
  readonly name: string | null;
  readonly deleteAfterAt: string;
}

/** Input for {@link deletionCanceledEmail}. */
export interface DeletionCanceledEmailParams {
  readonly name: string | null;
}

/** Input for {@link exportReadyEmail}. */
export interface ExportReadyEmailParams {
  readonly name: string | null;
  readonly downloadUrl: string;
  readonly expiresAt: string;
}

/** Input for {@link workspaceInvitationEmail}. */
export interface WorkspaceInvitationEmailParams {
  readonly workspaceName: string;
  readonly roleName: string;
  readonly asGuest: boolean;
  readonly acceptUrl: string;
  readonly expiresInDays: number;
}

/** Input for {@link dailyDigestEmail}. */
export interface DailyDigestEmailParams {
  readonly dateLabel: string;
  readonly summaryHtml: string;
  readonly summaryMarkdown: string;
}

/** Email verification code sent during passwordless sign-up before any passkey is bound. */
export function verificationCodeEmail(params: VerificationCodeEmailParams): RenderedEmail {
  return renderEmailDocument({
    subject: `Your Docket verification code: ${params.code}`,
    preheader: `Enter ${params.code} to finish creating your Docket account. It expires in 10 minutes.`,
    eyebrow: 'Sign in',
    heading: 'Confirm your email address',
    greetingName: params.name,
    senderRole: 'default',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('Enter this one-time code to finish creating your Docket account. '),
          textSpan('It expires in 10 minutes.'),
        ],
      },
      {
        type: 'code',
        label: 'Verification code',
        code: params.code,
        hint: 'Do not share this code with anyone.',
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan(
            "If you didn't try to sign up, you can safely ignore this email — no account is created until the code is used.",
          ),
        ],
      },
    ],
  });
}

/** Confirmation email sent to a user's current address when requesting an email change. */
export function changeEmailConfirmationEmail(
  params: ChangeEmailConfirmationEmailParams,
): RenderedEmail {
  return renderEmailDocument({
    subject: 'Confirm your new Docket email address',
    preheader: `Confirm changing your Docket account email to ${params.newEmail}.`,
    eyebrow: 'Security',
    heading: 'Confirm your new email address',
    greetingName: params.name,
    senderRole: 'security',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan("We received a request to change your Docket account's email to "),
          strongSpan(params.newEmail),
          textSpan('.'),
        ],
      },
      {
        type: 'button',
        label: 'Confirm email change',
        url: params.url,
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan('Or copy this link into your browser: '),
          linkSpan(params.url, params.url),
        ],
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan(
            "If you didn't request this, you can safely ignore this email — your address stays unchanged until the link above is used.",
          ),
        ],
      },
    ],
  });
}

/** Security notice sent unconditionally when a single-use recovery code signs in. */
export function recoveryCodeUsedEmail(params: RecoveryCodeUsedEmailParams): RenderedEmail {
  return renderEmailDocument({
    subject: 'A recovery code was just used to sign in to Docket',
    preheader: 'All other active sessions were signed out as a precaution.',
    eyebrow: 'Security',
    heading: 'Recovery code used to sign in',
    greetingName: params.name,
    senderRole: 'security',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan(
            'A recovery code was just used to sign in to your Docket account. All of your other active sessions have been signed out as a precaution.',
          ),
        ],
      },
      {
        type: 'callout',
        tone: 'warning',
        title: "Wasn't you?",
        segments: [
          textSpan('Review your active sessions and passkeys in '),
          strongSpan('Settings → Security'),
          textSpan(' right away, or reply to this email so our team can help.'),
        ],
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan(
            "If this was you, you're all set — consider adding a passkey on this device from Settings → Security so you don't need a recovery code next time.",
          ),
        ],
      },
    ],
  });
}

/** Security notice sent when a new passkey is registered on an existing signed-in account. */
export function passkeyAddedEmail(params: PasskeyAddedEmailParams): RenderedEmail {
  return renderEmailDocument({
    subject: 'A new passkey was added to your Docket account',
    preheader: 'Review your passkeys if you did not add a new device.',
    eyebrow: 'Security',
    heading: 'New passkey added',
    greetingName: params.name,
    senderRole: 'security',
    blocks: [
      {
        type: 'paragraph',
        segments: [textSpan('A new passkey was just added to your Docket account.')],
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Recognize this device?',
        segments: [
          textSpan("If this was you, you're all set. If this "),
          strongSpan("wasn't"),
          textSpan(' you, remove the unfamiliar passkey and review your active sessions in '),
          strongSpan('Settings → Security'),
          textSpan(' right away.'),
        ],
      },
    ],
  });
}

/** Security notice sent whenever a new set of recovery codes invalidates the old set. */
export function recoveryCodesRegeneratedEmail(
  params: RecoveryCodesRegeneratedEmailParams,
): RenderedEmail {
  return renderEmailDocument({
    subject: 'Your Docket recovery codes were regenerated',
    preheader: 'Your previous recovery codes no longer work.',
    eyebrow: 'Security',
    heading: 'Recovery codes regenerated',
    greetingName: params.name,
    senderRole: 'security',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('Your Docket account recovery codes were just regenerated. Your '),
          strongSpan('previous codes no longer work'),
          textSpan('.'),
        ],
      },
      {
        type: 'callout',
        tone: 'warning',
        title: "Wasn't you?",
        segments: [
          textSpan('Sign in and check '),
          strongSpan('Settings → Security'),
          textSpan(' — regenerating again invalidates whatever set an attacker might hold.'),
        ],
      },
    ],
  });
}

/** Account-lifecycle notice sent when deletion is scheduled with a grace window. */
export function deletionScheduledEmail(params: DeletionScheduledEmailParams): RenderedEmail {
  const when = formatUtcDate(params.deleteAfterAt);
  return renderEmailDocument({
    subject: `Your Docket account is scheduled for deletion on ${when}`,
    preheader: `Sign in before ${when} to cancel deletion and restore everything.`,
    eyebrow: 'Account',
    heading: 'Account deletion scheduled',
    greetingName: params.name,
    senderRole: 'support',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('Your Docket account is scheduled to be '),
          strongSpan(`permanently deleted on ${when}`),
          textSpan('.'),
        ],
      },
      {
        type: 'callout',
        tone: 'info',
        title: 'Changed your mind?',
        segments: [
          textSpan('Sign in any time before '),
          strongSpan(when),
          textSpan(' and cancel the deletion from '),
          strongSpan('Settings → Danger zone'),
          textSpan(' — everything will be restored.'),
        ],
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan(
            'After that date, your account and personal data are permanently removed and cannot be recovered.',
          ),
        ],
      },
    ],
  });
}

/** Account-lifecycle confirmation sent when a scheduled deletion is canceled. */
export function deletionCanceledEmail(params: DeletionCanceledEmailParams): RenderedEmail {
  return renderEmailDocument({
    subject: 'Your Docket account deletion was canceled',
    preheader: 'Your Docket account is active again.',
    eyebrow: 'Account',
    heading: 'Account deletion canceled',
    greetingName: params.name,
    senderRole: 'support',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('Your scheduled account deletion has been '),
          strongSpan('canceled'),
          textSpan(' — your Docket account is fully active again.'),
        ],
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan(
            "If you didn't make this change, review your account security or reply directly to this email.",
          ),
        ],
      },
    ],
  });
}

/** Notification sent when a requested personal-data export archive is ready to download. */
export function exportReadyEmail(params: ExportReadyEmailParams): RenderedEmail {
  const when = formatUtcDate(params.expiresAt);
  return renderEmailDocument({
    subject: 'Your Docket data export is ready',
    preheader: `Download your export before ${when}.`,
    eyebrow: 'Account',
    heading: 'Your data export is ready',
    greetingName: params.name,
    senderRole: 'support',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('Your Docket data export archive is ready to download. This link expires on '),
          strongSpan(when),
          textSpan('.'),
        ],
      },
      {
        type: 'button',
        label: 'Download your data',
        url: params.downloadUrl,
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan('Or copy this link into your browser: '),
          linkSpan(params.downloadUrl, params.downloadUrl),
        ],
      },
    ],
  });
}

/** Invitation sent when a workspace owner invites a person or guest to join Docket. */
export function workspaceInvitationEmail(params: WorkspaceInvitationEmailParams): RenderedEmail {
  const accessLabel = params.asGuest ? `${params.roleName} (Guest)` : params.roleName;
  const expiryLabel = `${params.expiresInDays} ${params.expiresInDays === 1 ? 'day' : 'days'}`;
  return renderEmailDocument({
    subject: `You are invited to join ${params.workspaceName} on Docket`,
    preheader: `Join ${params.workspaceName} on Docket as ${accessLabel}.`,
    eyebrow: 'Invitation',
    heading: `Join ${params.workspaceName}`,
    senderRole: 'default',
    blocks: [
      {
        type: 'paragraph',
        segments: [
          textSpan('You have been invited to join '),
          strongSpan(params.workspaceName),
          textSpan(' on Docket.'),
        ],
      },
      {
        type: 'details',
        rows: [
          { label: 'Workspace', value: params.workspaceName },
          { label: 'Role', value: accessLabel },
          { label: 'Expires in', value: expiryLabel },
        ],
      },
      {
        type: 'button',
        label: 'Accept invitation',
        url: params.acceptUrl,
      },
      {
        type: 'paragraph',
        tone: 'muted',
        segments: [
          textSpan('If the button does not open directly, copy this URL into your browser: '),
          linkSpan(params.acceptUrl, params.acceptUrl),
        ],
      },
    ],
  });
}

/** Daily activity digest email wrapping pre-escaped narration HTML inside the Docket sheet. */
export function dailyDigestEmail(params: DailyDigestEmailParams): RenderedEmail {
  return renderEmailDocument({
    subject: `Your Docket digest — ${params.dateLabel}`,
    preheader: `Summary of your Docket activity for ${params.dateLabel}.`,
    eyebrow: 'Daily digest',
    heading: params.dateLabel,
    senderRole: 'default',
    blocks: [
      {
        type: 'digest',
        html: params.summaryHtml,
        text: params.summaryMarkdown,
      },
    ],
    replyNote:
      'Want to change when your digest arrives? Update it in Docket under Settings → Notifications, or reply directly to this email.',
  });
}

/** Format an ISO instant as a human UTC date (e.g. `June 29, 2026`). */
function formatUtcDate(iso: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(new Date(iso));
}
