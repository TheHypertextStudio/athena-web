import { createHash, randomInt } from 'node:crypto';

import type { Database } from '@docket/db';
import { contactPoint } from '@docket/db';
import type {
  ContactPointCreate,
  ContactPointOut,
  ContactPointVerify,
} from '@docket/notifications/schemas';
import {
  ensureAccountEmailContactPoint,
  findContactPointByNormalizedValue,
  maskContactPointValue,
  normalizeContactPointValue,
  type ContactPointRow,
} from '@docket/notifications/dispatch';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError, NotFoundError } from '../../error';
import { pageResultById, seekAfterId } from '../../lib/list-cursor';

const TEST_VERIFICATION_CODE = '000000';

/** Database-backed service for caller-owned notification contact points. */
export class NotificationContactPointService {
  constructor(private readonly db: Database) {}

  /** Return caller-owned contact points, creating the account email contact point if needed. */
  async list(
    userId: string,
    pagination: { readonly cursor?: string | undefined; readonly limit: number } = { limit: 50 },
  ): Promise<{ items: z.input<typeof ContactPointOut>[]; nextCursor?: string }> {
    await ensureAccountEmailContactPoint(this.db, userId);
    const rows = await this.db
      .select()
      .from(contactPoint)
      .where(
        and(
          eq(contactPoint.userId, userId),
          seekAfterId(contactPoint.id, pagination.cursor, 'asc'),
        ),
      )
      .orderBy(asc(contactPoint.id))
      .limit(pagination.limit + 1);
    return pageResultById(rows.map(toContactPointOut), pagination.limit);
  }

  /** Create a pending caller-owned contact point. */
  async create(
    userId: string,
    input: z.input<typeof ContactPointCreate>,
  ): Promise<z.input<typeof ContactPointOut>> {
    const normalized = normalizeContactPointValue(input.type, input.value);
    const existing = await findContactPointByNormalizedValue(
      this.db,
      userId,
      input.type,
      normalized,
    );
    if (existing) throw new ConflictError('Contact point already exists', 'already_done');

    const [created] = await this.db
      .insert(contactPoint)
      .values({
        userId,
        type: input.type,
        value: input.value.trim(),
        valueNormalized: normalized,
        valueMasked: maskContactPointValue(input.type, normalized),
        status: 'pending',
        primary: false,
        verificationCodeHash: verificationCodeHash(issueVerificationCode()),
      })
      .returning();
    if (!created) throw new Error('Failed to create contact point');
    return toContactPointOut(created);
  }

  /** Verify a pending caller-owned contact point. */
  async verify(
    userId: string,
    id: string,
    input: z.input<typeof ContactPointVerify>,
  ): Promise<z.input<typeof ContactPointOut>> {
    const row = await this.requireOwned(id, userId);
    if (row.status !== 'pending')
      throw new ConflictError('Contact point is not pending', 'already_done');
    if (row.verificationCodeHash !== verificationCodeHash(input.code)) {
      throw new ConflictError('Invalid verification code', 'code_wrong');
    }

    const hasPrimary = await this.hasPrimary(row.userId, row.type);
    const [updated] = await this.db
      .update(contactPoint)
      .set({
        status: 'active',
        primary: !hasPrimary,
        verifiedAt: new Date(),
        verificationCodeHash: null,
      })
      .where(and(eq(contactPoint.id, id), eq(contactPoint.userId, userId)))
      .returning();
    if (!updated) throw new NotFoundError('Contact point not found');
    return toContactPointOut(updated);
  }

  /** Make one active caller-owned contact point primary within its destination type. */
  async makePrimary(userId: string, id: string): Promise<z.input<typeof ContactPointOut>> {
    const row = await this.requireOwned(id, userId);
    if (row.status !== 'active' || !row.verifiedAt) {
      throw new ConflictError(
        'Only active verified contact points can be primary',
        'contact_unverified',
      );
    }

    await this.db
      .update(contactPoint)
      .set({ primary: false })
      .where(and(eq(contactPoint.userId, userId), eq(contactPoint.type, row.type)));
    const [updated] = await this.db
      .update(contactPoint)
      .set({ primary: true })
      .where(and(eq(contactPoint.id, id), eq(contactPoint.userId, userId)))
      .returning();
    if (!updated) throw new NotFoundError('Contact point not found');
    return toContactPointOut(updated);
  }

  /** Disable one caller-owned contact point. */
  async disable(userId: string, id: string): Promise<z.input<typeof ContactPointOut>> {
    await this.requireOwned(id, userId);
    const [updated] = await this.db
      .update(contactPoint)
      .set({ status: 'disabled', primary: false, disabledAt: new Date() })
      .where(and(eq(contactPoint.id, id), eq(contactPoint.userId, userId)))
      .returning();
    if (!updated) throw new NotFoundError('Contact point not found');
    return toContactPointOut(updated);
  }

  private async requireOwned(id: string, userId: string): Promise<ContactPointRow> {
    const [row] = await this.db
      .select()
      .from(contactPoint)
      .where(and(eq(contactPoint.id, id), eq(contactPoint.userId, userId)))
      .limit(1);
    if (!row) throw new NotFoundError('Contact point not found');
    return row;
  }

  private async hasPrimary(userId: string, type: ContactPointRow['type']): Promise<boolean> {
    const [row] = await this.db
      .select({ id: contactPoint.id })
      .from(contactPoint)
      .where(
        and(
          eq(contactPoint.userId, userId),
          eq(contactPoint.type, type),
          eq(contactPoint.primary, true),
        ),
      )
      .limit(1);
    return Boolean(row);
  }
}

/**
 * A push subscription endpoint, reduced to something safe to send back.
 *
 * @remarks
 * Unmasking was the right call for an address the caller typed: showing somebody a masked version
 * of their own email just stops them confirming which one it is. A `push_token` is not an address
 * — it is a bearer credential a device registered, and whoever holds it can send that device
 * notifications. It is never typed in, never displayed, and the web client filters push rows out
 * of the list entirely, so putting it on the wire buys nothing and risks a real capability.
 *
 * @param value - The stored token.
 * @returns a short, non-usable tail for debugging.
 */
function maskPushToken(value: string): string {
  return `…${value.slice(-6)}`;
}

function toContactPointOut(row: ContactPointRow): z.input<typeof ContactPointOut> {
  return {
    id: row.id,
    userId: row.userId,
    type: row.type,
    value: row.type === 'push_token' ? maskPushToken(row.value) : row.value,
    status: row.status,
    primary: row.primary,
    verifiedAt: row.verifiedAt?.toISOString() ?? null,
    disabledAt: row.disabledAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function issueVerificationCode(): string {
  if (process.env['NODE_ENV'] === 'test') return TEST_VERIFICATION_CODE;
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

function verificationCodeHash(code: string): string {
  return createHash('sha256').update(code).digest('hex');
}
