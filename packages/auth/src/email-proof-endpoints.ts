/**
 * `@docket/auth` — sign-up endpoints that accept an email proof from the device instead of a code.
 *
 * @remarks
 * A browser with Chrome's Email Verification Protocol, or an Android device with Credential
 * Manager's Verified Email, can hand Docket a signed proof that the person controls their email.
 * These endpoints turn that proof into the same single-use verified intent the emailed code mints
 * (see {@link signupChallenge}), so the passkey step that follows is unchanged. Any failure is the
 * caller's cue to fall back to the emailed code; the person never sees why.
 *
 * 1. `POST /sign-up/email-proof/challenge` `{ source }` mints a single-use nonce and a binding
 *    secret. Browsers receive the binding as an HttpOnly cookie, so a nonce lifted from the page
 *    cannot be redeemed elsewhere; Android receives it in the body because its HTTP client keeps
 *    no cookies.
 * 2. `POST /sign-up/email-proof/verify` `{ source, name, email?, token, nonce, binding? }` consumes
 *    the nonce, checks the binding, verifies the proof with `@docket/email-proof`, and returns
 *    `{ status, intent, email }`.
 *
 * @see `packages/email-proof` for the proof checks and issuer trust.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { type GenericEndpointContext } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import * as z from 'zod';

import {
  normalizeEmail,
  verifyEmailProof,
  type EmailProofSource,
  type VerifyEmailProofInput,
  type VerifyEmailProofResult,
} from '@docket/email-proof';

/** Lifetime of a challenge, in seconds. Matches the proof freshness window. */
const CHALLENGE_TTL_S = 300;

/** Cookie that binds a browser challenge to the browser that requested it. */
export const EMAIL_PROOF_COOKIE = 'email_proof';

/** Verifier signature, injectable for tests. */
export type EmailProofVerifier = (input: VerifyEmailProofInput) => Promise<VerifyEmailProofResult>;

/** Dependencies for {@link emailProofEndpoints}. */
export interface EmailProofDeps {
  /** Mint and persist the verified intent the passkey step consumes. */
  readonly mintIntent: (
    ctx: GenericEndpointContext,
    name: string,
    email: string,
  ) => Promise<string>;
  /** `android:apk-key-hash:` origins an Android proof may be bound to. */
  readonly nativeOrigins: readonly string[];
  /** Proof verifier; defaults to `verifyEmailProof`. */
  readonly verify?: EmailProofVerifier | undefined;
  /** Structured log sink for proof outcomes, so a silently expired origin trial is noticed. */
  readonly log?: ((event: EmailProofLogEvent) => void) | undefined;
}

/** One proof outcome, logged without the address. */
export interface EmailProofLogEvent {
  readonly event: 'email_proof';
  readonly source: EmailProofSource;
  readonly ok: boolean;
  readonly reason?: string;
  readonly issuer?: string;
}

/** What a stored challenge remembers. */
interface StoredChallenge {
  readonly source: EmailProofSource;
  readonly bindingHash: string;
}

const sourceSchema = z.enum(['browser', 'android']).meta({
  description:
    'browser: Chrome Email Verification Protocol. android: Credential Manager Verified Email.',
});

function challengeIdentifier(nonce: string): string {
  return `email-proof:${nonce}`;
}

function hashBinding(binding: string): string {
  return createHash('sha256').update(binding).digest('base64url');
}

function bindingMatches(stored: string, presented: string | null): boolean {
  if (!presented) return false;
  const a = Buffer.from(stored);
  const b = Buffer.from(hashBinding(presented));
  return a.length === b.length && timingSafeEqual(a, b);
}

function proofCookie(
  ctx: GenericEndpointContext,
): ReturnType<GenericEndpointContext['context']['createAuthCookie']> {
  return ctx.context.createAuthCookie(EMAIL_PROOF_COOKIE, { maxAge: CHALLENGE_TTL_S });
}

/**
 * The audiences a proof may name: the request's own trusted web origin for browsers, the app's
 * signing-key origins for Android.
 */
function audiencesFor(
  ctx: GenericEndpointContext,
  source: EmailProofSource,
  nativeOrigins: readonly string[],
): readonly string[] {
  if (source === 'android') return nativeOrigins;
  const origin = ctx.headers?.get('origin');
  if (!origin) return [];
  return ctx.context.trustedOrigins.includes(origin) ? [origin] : [];
}

function rejectProof(): never {
  throw new APIError('BAD_REQUEST', {
    code: 'EMAIL_PROOF_REJECTED',
    message: 'This email could not be confirmed automatically. Request a code instead.',
  });
}

/** Load and consume a challenge, returning it only when it is live and for this source. */
async function consumeChallenge(
  ctx: GenericEndpointContext,
  nonce: string,
  source: EmailProofSource,
): Promise<StoredChallenge | null> {
  const id = challengeIdentifier(nonce);
  const row = await ctx.context.internalAdapter.findVerificationValue(id);
  if (!row) return null;
  await ctx.context.internalAdapter.deleteVerificationByIdentifier(id);
  if (row.expiresAt < new Date()) return null;
  const stored = JSON.parse(row.value) as StoredChallenge;
  return stored.source === source ? stored : null;
}

const verifyBody = z.object({
  source: sourceSchema,
  name: z.string().trim().min(1).max(120).meta({ description: 'Display name.' }),
  email: z
    .email()
    .optional()
    .meta({ description: 'The address the person entered. Required for browser proofs.' }),
  token: z.string().min(1).max(16_384).meta({ description: 'The SD-JWT+KB proof.' }),
  nonce: z.string().min(1).max(128).meta({ description: 'Nonce from the challenge.' }),
  binding: z
    .string()
    .max(128)
    .optional()
    .meta({ description: 'Binding secret from the challenge. Android only.' }),
});

function defaultLog(event: EmailProofLogEvent): void {
  console.info(JSON.stringify(event));
}

/** The challenge endpoint: mint a nonce and bind it to this browser or app. */
function challengeEndpoint() {
  return createAuthEndpoint(
    '/sign-up/email-proof/challenge',
    {
      method: 'POST',
      body: z.object({ source: sourceSchema }),
      metadata: {
        openapi: {
          description:
            'Mint a single-use nonce for an email proof from Chrome (Email Verification Protocol) or Android (Verified Email).',
        },
      },
    },
    async (ctx) => {
      const nonce = randomBytes(32).toString('base64url');
      const binding = randomBytes(32).toString('base64url');
      const stored: StoredChallenge = {
        source: ctx.body.source,
        bindingHash: hashBinding(binding),
      };
      await ctx.context.internalAdapter.createVerificationValue({
        identifier: challengeIdentifier(nonce),
        value: JSON.stringify(stored),
        expiresAt: new Date(Date.now() + CHALLENGE_TTL_S * 1000),
      });
      if (ctx.body.source === 'android') return ctx.json({ nonce, binding });
      const cookie = proofCookie(ctx);
      await ctx.setSignedCookie(cookie.name, binding, ctx.context.secret, cookie.attributes);
      return ctx.json({ nonce });
    },
  );
}

/** Read and clear the binding the caller presents: the cookie for browsers, the body for Android. */
async function takePresentedBinding(
  ctx: GenericEndpointContext,
  source: EmailProofSource,
  bodyBinding: string | undefined,
): Promise<string | null> {
  if (source === 'android') return bodyBinding ?? null;
  const cookie = proofCookie(ctx);
  const value = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  ctx.setCookie(cookie.name, '', { ...cookie.attributes, maxAge: 0 });
  return typeof value === 'string' && value !== '' ? value : null;
}

/** The verify endpoint: consume the challenge, check the proof, and mint the intent. */
function verifyEndpoint(deps: EmailProofDeps) {
  const verify = deps.verify ?? verifyEmailProof;
  const log = deps.log ?? defaultLog;
  return createAuthEndpoint(
    '/sign-up/email-proof/verify',
    {
      method: 'POST',
      body: verifyBody,
      metadata: {
        openapi: {
          description:
            'Verify an email proof against its challenge and mint the registration intent the passkey step consumes.',
        },
      },
    },
    async (ctx) => {
      const { source, nonce } = ctx.body;
      const challenge = await consumeChallenge(ctx, nonce, source);
      const binding = await takePresentedBinding(ctx, source, ctx.body.binding);
      if (!challenge || !bindingMatches(challenge.bindingHash, binding)) {
        log({ event: 'email_proof', source, ok: false, reason: 'challenge' });
        rejectProof();
      }
      const result = await verify({
        source,
        token: ctx.body.token,
        nonce,
        audiences: audiencesFor(ctx, source, deps.nativeOrigins),
        expectedEmail: ctx.body.email,
      });
      if (!result.ok) {
        log({ event: 'email_proof', source, ok: false, reason: result.reason });
        rejectProof();
      }
      log({ event: 'email_proof', source, ok: true, issuer: result.issuer });
      const email = normalizeEmail(result.email);
      const intent = await deps.mintIntent(ctx, ctx.body.name.trim(), email);
      return ctx.json({ status: true, intent, email });
    },
  );
}

/**
 * Build the email-proof challenge and verify endpoints.
 *
 * @param deps - Intent minting, Android origins, and the injectable verifier and log.
 * @returns endpoints to spread into the sign-up plugin.
 */
export function emailProofEndpoints(deps: EmailProofDeps) {
  return {
    signUpEmailProofChallenge: challengeEndpoint(),
    signUpEmailProofVerify: verifyEndpoint(deps),
  };
}
