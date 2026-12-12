/**
 * `@docket/email-proof` — verify device-issued email proofs.
 *
 * @remarks
 * Accepts Chrome's Email Verification Protocol tokens and Android Credential Manager's Verified
 * Email credentials through one verifier. No Docket dependencies, so it can move into the studio's
 * shared packages unchanged.
 */
export {
  verifyEmailProof,
  normalizeEmail,
  type VerifyEmailProofInput,
  type VerifyEmailProofResult,
} from './verify';
export {
  GOOGLE_VERIFIED_EMAIL_DOMAINS,
  GOOGLE_VERIFIED_EMAIL_ISSUER,
  clearIssuerKeyCache,
  dohTxtResolver,
  resolveDelegatedIssuer,
  type EmailProofSource,
  type IssuerNetwork,
} from './issuers';
