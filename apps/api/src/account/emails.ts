/**
 * `@docket/api` — transactional email templates for account end-of-life and security events.
 *
 * @remarks
 * Re-exported from `@docket/mail` so every auth, security, account, invitation, and digest email
 * shares one blueprint layout, escaping path, and replyable sender policy.
 */
export {
  deletionCanceledEmail,
  deletionScheduledEmail,
  exportReadyEmail,
  recoveryCodesRegeneratedEmail,
  type DeletionCanceledEmailParams,
  type DeletionScheduledEmailParams,
  type ExportReadyEmailParams,
  type RecoveryCodesRegeneratedEmailParams,
  type RenderedEmail as AccountEmail,
} from '@docket/mail';
