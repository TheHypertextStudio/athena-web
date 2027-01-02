/**
 * `@docket/auth` — transactional email templates for authentication events.
 *
 * @remarks
 * Re-exported from `@docket/mail` so every auth, security, account, invitation, and digest email
 * shares one blueprint layout, escaping path, and replyable sender policy.
 */
export {
  changeEmailConfirmationEmail,
  passkeyAddedEmail,
  recoveryCodeUsedEmail,
  verificationCodeEmail,
  type ChangeEmailConfirmationEmailParams,
  type PasskeyAddedEmailParams,
  type RecoveryCodeUsedEmailParams,
  type RenderedEmail as AuthEmail,
  type VerificationCodeEmailParams,
} from '@docket/mail';
