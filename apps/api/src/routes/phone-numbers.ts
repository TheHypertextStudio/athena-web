/**
 * `@docket/api` — the caller-owned phone numbers surface, mounted at `/v1/me/phone-numbers`.
 *
 * @remarks
 * Distinct from `/v1/me/contact-points`, and deliberately so. A contact point is a *destination*
 * Docket sends notifications to; a phone number here is an *identity* Docket accepts calls from.
 * Merging them would mean that adding a number for SMS alerts silently also authorized anyone
 * holding that handset to open the owner's Athena conversation — a capability nobody asked for
 * by ticking "text me".
 *
 * Every response is redacted: {@link PhoneNumberOut} carries the dial code and the last two
 * digits, never the national number. A read of this endpoint is not a directory.
 */
import { db, phoneNumber } from '@docket/db';
import {
  composeE164,
  maskE164,
  PhoneCallOut,
  PhoneChallengeOut,
  PhoneNumberCreate,
  PhoneNumberListOut,
  PhoneNumberOut,
  PhoneVerifyBody,
  SUPPORTED_PHONE_COUNTRIES,
} from '@docket/athena/phone';
import type { PhoneChallengeSummary, PhoneVerificationAvailability } from '@docket/athena/phone';
import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { CursorQuery } from '../contracts/pagination';
import type { ApiError } from '../error';
import {
  AuthError,
  ConflictError,
  NotFoundError,
  ReauthRequiredError,
  PhoneVerificationUnavailableError,
  ValidationError,
} from '../error';
import { ok } from '../lib/ok';
import { pageResult, seekAfter } from '../lib/list-cursor';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';

import {
  attemptsRemaining,
  outstandingChallenge,
  resendAvailableAt,
  type PhoneNumberRow,
  type PhoneVerificationRow,
  type PhoneVerificationService,
} from './phone-verification';
import {
  createDocketCallbackAuthorization,
  startCallbackAuthorization,
} from './phone-call-authorization';
import type { TelephonyProvider } from './twilio-telephony';
import { revokePhoneAccess } from './voice-session-service';

const idParam = z.object({ id: z.string() });
const PhoneNumberListPageOut = PhoneNumberListOut.extend({
  nextCursor: z
    .string()
    .optional()
    .describe('Opaque cursor for the next page, absent at exhaustion.'),
});

/** Every dial code the country selector offers, as the server's allowlist. */
const DIAL_CODE_BY_COUNTRY = new Map(
  SUPPORTED_PHONE_COUNTRIES.map((country) => [country.iso2, country.dialCode]),
);

/**
 * Project a stored binding onto the redacted wire shape.
 *
 * @param row - The stored binding.
 * @param challenge - The number's outstanding challenge, when one is being reported. Passing it is
 *   what lets a client reopen a half-finished verification it did not itself start: the limits ride
 *   on the number rather than only on the response to the request that issued the code.
 * @returns the redacted number, with its live challenge limits when there are any.
 */
function toPhoneNumberOut(
  row: PhoneNumberRow,
  challenge: PhoneVerificationRow | null = null,
): z.input<typeof PhoneNumberOut> {
  return {
    id: row.id,
    masked: maskE164(row.e164, row.dialCode),
    dialCode: row.dialCode,
    country: row.country,
    status: row.status,
    callingEnabled: row.callingEnabled,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    lastCalledAt: row.lastCalledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    challenge: challenge ? toChallengeSummary(challenge) : null,
  };
}

/**
 * Project a stored binding along with whatever code is still awaiting entry on it.
 *
 * @remarks
 * The one place that knows only a `pending` row can carry a challenge, so an endpoint returning a
 * number cannot forget to look and cannot invent a lookup for a row that never has one.
 *
 * @param row - The stored binding.
 * @returns the redacted number and its live challenge limits, if any.
 */
async function phoneNumberOut(row: PhoneNumberRow): Promise<z.input<typeof PhoneNumberOut>> {
  return toPhoneNumberOut(
    row,
    row.status === 'pending' ? await outstandingChallenge(row.id) : null,
  );
}

/** Project an outstanding challenge onto the limits a person is entitled to see. */
function toChallengeSummary(
  challenge: PhoneVerificationRow,
): z.input<typeof PhoneChallengeSummary> {
  return {
    state: challengeState(challenge),
    expiresAt: challenge.expiresAt.toISOString(),
    attemptsRemaining: attemptsRemaining(challenge),
    resendAvailableAt: resendAvailableAt(challenge, challenge.createdAt).toISOString(),
    deliveryFailed: challenge.deliveryFailed,
  };
}

/** Derive time and attempt terminal states over the persisted delivery result. */
function challengeState(
  challenge: PhoneVerificationRow,
): z.input<typeof PhoneChallengeSummary>['state'] {
  const now = Date.now();
  if (challenge.expiresAt.getTime() <= now) return 'expired';
  if (attemptsRemaining(challenge) === 0) return 'attempts_exhausted';
  if (challenge.deliveryState === 'delivery_failed') return 'delivery_failed';
  if (
    challenge.deliveryState === 'delivery_unknown' ||
    (challenge.deliveryState === 'starting' && challenge.createdAt.getTime() + 10_000 <= now)
  ) {
    return 'delivery_unknown';
  }
  return 'awaiting_code';
}

/** Caller identity facts checked for phone verification availability. */
export interface PhoneVerificationIdentity {
  readonly email: string;
  readonly emailVerified: boolean;
}

/** Runtime dependencies for caller-owned phone-number routes. */
export interface PhoneNumberRouteDeps {
  /** Outbound telephony adapter used by the authenticated Call me action. */
  readonly telephony: () => TelephonyProvider;
  /** Docket-owned destination displayed in Settings. */
  readonly athenaNumber: () => string | null;
  /** Account-specific rollout and provider readiness. */
  readonly verificationAvailability?: (
    identity: PhoneVerificationIdentity,
  ) => z.input<typeof PhoneVerificationAvailability>;
}

async function listPhoneNumberRows(
  userId: string,
  cursor: string | undefined,
  limit: number,
): Promise<(typeof phoneNumber.$inferSelect)[]> {
  return db
    .select()
    .from(phoneNumber)
    .where(
      and(eq(phoneNumber.userId, userId), seekAfter(phoneNumber.createdAt, phoneNumber.id, cursor)),
    )
    .orderBy(desc(phoneNumber.createdAt), desc(phoneNumber.id))
    .limit(limit + 1);
}

async function phoneNumberPage(
  rows: (typeof phoneNumber.$inferSelect)[],
  limit: number,
): Promise<{ items: z.input<typeof PhoneNumberOut>[]; nextCursor?: string }> {
  const items = await Promise.all(rows.map(phoneNumberOut));
  return pageResult(items, limit, (item) => new Date(item.createdAt));
}

/**
 * Build the caller-owned phone-number routes.
 *
 * @param createVerification - Builds the verification service for the current request.
 * @param deps - Supplies outbound telephony and the configured Athena number.
 * @returns The Hono sub-app mounted at `/v1/me/phone-numbers`.
 */
export function createPhoneNumberRoutes(
  createVerification: () => PhoneVerificationService,
  deps?: PhoneNumberRouteDeps,
) {
  return new Hono<AppEnv>()
    .get(
      '/',
      apiDoc({
        tag: 'Me Phone',
        summary: 'List bound phone numbers',
        response: PhoneNumberListPageOut,
        description:
          'List the phone numbers bound to the account, always redacted. A number still awaiting its code carries that code’s remaining lifetime, tries, and resend time, so a half-finished verification can be resumed from any session.',
      }),
      zQuery(CursorQuery),
      async (c) => {
        const userId = requireUserId(c);
        const { cursor, limit } = c.req.valid('query');
        const verification = availability(c, deps);
        const rows = await listPhoneNumberRows(userId, cursor, limit);

        const page = await phoneNumberPage(rows, limit);
        return ok(c, PhoneNumberListPageOut, {
          athenaNumber: deps?.athenaNumber() ?? null,
          verification,
          ...page,
        });
      },
    )
    .post(
      '/',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Bind a phone number and send its verification code',
        response: PhoneChallengeOut,
        description:
          'Record a phone number as pending and text a one-time code to it. The number cannot be used until the code comes back.',
      }),
      zJson(PhoneNumberCreate),
      async (c) => {
        requireFreshSession(c);
        const userId = requireUserId(c);
        const currentAvailability = availability(c, deps);
        if (!currentAvailability.available) throw new PhoneVerificationUnavailableError();
        let verification: PhoneVerificationService;
        try {
          verification = createVerification();
          verification.assertAvailable();
        } catch {
          throw new PhoneVerificationUnavailableError();
        }
        const input = c.req.valid('json');
        const expectedDialCode = DIAL_CODE_BY_COUNTRY.get(input.country.toUpperCase());
        if (!expectedDialCode || expectedDialCode !== input.dialCode.replace(/\D/g, '')) {
          throw new ValidationError([
            { message: 'Choose a country from the list.', path: ['country'] },
          ]);
        }
        const e164 = composeE164(input.dialCode, input.nationalNumber);
        if (!e164) {
          throw new ValidationError([
            { message: 'Enter a valid phone number.', path: ['nationalNumber'] },
          ]);
        }

        const existing = await loadByValue(userId, e164);
        if (existing?.status === 'verified') {
          throw ConflictError.refused('phone_number_verified');
        }
        if (existing?.status === 'blocked') {
          throw ConflictError.refused('phone_number_unavailable');
        }

        const row =
          existing ??
          (
            await db
              .insert(phoneNumber)
              .values({
                userId,
                e164,
                dialCode: input.dialCode.replace(/\D/g, ''),
                country: input.country.toUpperCase(),
                nationalNumber: input.nationalNumber.replace(/\D/g, ''),
                status: 'pending',
              })
              .returning()
          )[0];
        if (!row) throw new Error('phone number insert returned no row');

        return ok(c, PhoneChallengeOut, await issue(verification, row));
      },
    )
    .post(
      '/:id/call',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Ask Athena to call the verified number',
        response: PhoneCallOut,
        description:
          'Create an authenticated callback to the stored verified number. The destination cannot be supplied by the request.',
      }),
      zParam(idParam),
      async (c) => {
        const userId = requireUserId(c);
        const row = await requireOwned(userId, c.req.valid('param').id);
        if (row.status !== 'verified' || !row.callingEnabled) {
          throw ConflictError.refused('calling_off');
        }
        if (!deps) throw ConflictError.refused('not_set_up');
        const authorization = await createDocketCallbackAuthorization(row);
        const started = await startCallbackAuthorization(
          authorization.id,
          deps.telephony(),
          authorization.createdAt,
        );
        if (!started) throw new Error('phone callback authorization disappeared');
        return ok(c, PhoneCallOut, {
          authorizationId: started.id,
          state: started.state === 'dialing' ? 'dialing' : 'failed',
          expiresAt: started.expiresAt.toISOString(),
        });
      },
    )
    .post(
      '/:id/resend',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Send another verification code',
        response: PhoneChallengeOut,
        description:
          'Retire the outstanding code and text a fresh one. Rate limited per number; the response states when another send is allowed.',
      }),
      zParam(idParam),
      async (c) => {
        const userId = requireUserId(c);
        requireVerificationAvailable(c, deps);
        const row = await requireOwned(userId, c.req.valid('param').id);
        if (row.status !== 'pending') throw notAwaitingCode(row);
        let verification: PhoneVerificationService;
        try {
          verification = createVerification();
          verification.assertAvailable();
        } catch {
          throw new PhoneVerificationUnavailableError();
        }
        return ok(c, PhoneChallengeOut, await issue(verification, row));
      },
    )
    .post(
      '/:id/verify',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Verify a phone number with its one-time code',
        response: PhoneNumberOut,
        description:
          'Prove ownership of a pending number. Wrong codes are counted and the challenge is destroyed once the attempt budget is spent.',
      }),
      zParam(idParam),
      zJson(PhoneVerifyBody),
      async (c) => {
        requireFreshSession(c);
        const userId = requireUserId(c);
        const row = await requireOwned(userId, c.req.valid('param').id);
        const result = await createVerification().submit(row, c.req.valid('json').code);
        if (!result.ok) throw refusalToError(result.refusal, result.attemptsRemaining);
        return ok(c, PhoneNumberOut, toPhoneNumberOut(result.number));
      },
    )
    .post(
      '/:id/calling',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Turn calling on or off for a verified number',
        response: PhoneNumberOut,
        description:
          'Pause or resume Athena answering calls from this number without discarding the proof of ownership.',
      }),
      zParam(idParam),
      zJson(z.object({ enabled: z.boolean() })),
      async (c) => {
        const userId = requireUserId(c);
        const enabled = c.req.valid('json').enabled;
        if (enabled) requireFreshSession(c);
        const row = await requireOwned(userId, c.req.valid('param').id);
        if (row.status !== 'verified') {
          throw ConflictError.refused('number_unverified');
        }
        const [updated] = await db
          .update(phoneNumber)
          .set({ callingEnabled: enabled })
          .where(eq(phoneNumber.id, row.id))
          .returning();
        if (!updated) throw new NotFoundError('Phone number not found');
        if (!enabled && deps) await revokePhoneAccess(row.id, deps.telephony());
        return ok(c, PhoneNumberOut, toPhoneNumberOut(updated));
      },
    )
    .delete(
      '/:id',
      apiDoc({
        tag: 'Me Phone',
        summary: 'Remove a phone number',
        response: PhoneNumberOut,
        description:
          'Unbind a number from the account. Calls from it stop reaching Athena immediately.',
      }),
      zParam(idParam),
      async (c) => {
        requireFreshSession(c);
        const userId = requireUserId(c);
        const row = await requireOwned(userId, c.req.valid('param').id);
        // Projected before the delete: the response describes the number as it stood at the moment
        // of the call, and a pending number discarded mid-verification did have a code outstanding.
        const projected = await phoneNumberOut(row);
        if (deps) await revokePhoneAccess(row.id, deps.telephony());
        await db.delete(phoneNumber).where(eq(phoneNumber.id, row.id));
        return ok(c, PhoneNumberOut, projected);
      },
    );
}

/** Why a number that is not pending takes no code: it is blocked, or already verified. */
function notAwaitingCode(row: PhoneNumberRow): ConflictError {
  return ConflictError.refused(
    row.status === 'blocked' ? 'phone_number_unavailable' : 'phone_number_verified',
  );
}

/** Issue a challenge and project it, or translate the limit that refused it. */
async function issue(
  verification: PhoneVerificationService,
  row: PhoneNumberRow,
): Promise<z.input<typeof PhoneChallengeOut>> {
  const result = await verification.issueChallenge(row);
  if (!result.ok) {
    throw new ConflictError(
      result.refusal === 'resend-too-soon'
        ? 'A code was just sent. Wait a moment before asking for another.'
        : 'Too many codes have been sent to this number. Try again later.',
      result.refusal === 'resend-too-soon' ? 'code_recently_sent' : 'code_send_limit',
    );
  }
  // The same limits ride on the embedded number too, so a client can treat a just-issued challenge
  // and one it read back from the list as the same shape rather than special-casing the fresh one.
  return {
    phoneNumber: toPhoneNumberOut(row, result.challenge),
    ...toChallengeSummary(result.challenge),
  };
}

/**
 * Translate a verification refusal into the error the surface renders.
 *
 * @remarks
 * Application-owned copy, chosen per refusal so a person is told the actual next step rather than
 * "invalid". `wrong-code` names the remaining budget because silently burning attempts and then
 * failing with the same sentence is how people end up locked out without warning.
 */
function refusalToError(
  refusal:
    'no-challenge' | 'expired' | 'attempts-exhausted' | 'wrong-code' | 'provider-unavailable',
  remaining: number,
): ApiError {
  switch (refusal) {
    case 'no-challenge':
      return ConflictError.refused('code_expired');
    case 'expired':
      return ConflictError.refused('code_expired');
    case 'attempts-exhausted':
      return ConflictError.refused('code_attempts_used');
    case 'wrong-code':
      return new ConflictError(
        remaining === 1
          ? 'That code is not right. One more try before you need a new code.'
          : `That code is not right. ${String(remaining)} tries left.`,
        'code_wrong',
      );
    case 'provider-unavailable':
      return new PhoneVerificationUnavailableError();
  }
}

async function loadByValue(userId: string, e164: string): Promise<PhoneNumberRow | null> {
  const rows = await db
    .select()
    .from(phoneNumber)
    .where(and(eq(phoneNumber.userId, userId), eq(phoneNumber.e164, e164)))
    .limit(1);
  return rows[0] ?? null;
}

async function requireOwned(userId: string, id: string): Promise<PhoneNumberRow> {
  const rows = await db
    .select()
    .from(phoneNumber)
    .where(and(eq(phoneNumber.id, id), eq(phoneNumber.userId, userId)))
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Phone number not found');
  return rows[0];
}

function requireUserId(c: Context<AppEnv>): string {
  const userId = c.get('session')?.user.id;
  if (!userId) throw new AuthError('Authentication required.');
  return userId;
}

/** Require the five-minute passkey-fresh session used for credential changes. */
function requireFreshSession(c: Context<AppEnv>): void {
  const session = c.get('session');
  if (!session?.user.id) throw new AuthError('Authentication required.');
  const ageMs = Date.now() - new Date(session.session.createdAt).getTime();
  if (ageMs > 5 * 60 * 1000) {
    throw new ReauthRequiredError('Please re-verify your passkey to continue.');
  }
}

export default createPhoneNumberRoutes;

function availability(
  c: Context<AppEnv>,
  deps: PhoneNumberRouteDeps | undefined,
): z.input<typeof PhoneVerificationAvailability> {
  const user = c.get('session')?.user;
  if (!user) throw new AuthError('Authentication required.');
  return (
    deps?.verificationAvailability?.({
      email: user.email,
      emailVerified: user.emailVerified,
    }) ?? { available: true, reason: null }
  );
}

function requireVerificationAvailable(
  c: Context<AppEnv>,
  deps: PhoneNumberRouteDeps | undefined,
): void {
  if (!availability(c, deps).available) throw new PhoneVerificationUnavailableError();
}
