import { db } from '@docket/db';
import {
  dispatchNotificationIntent,
  ensureAccountEmailContactPoint,
} from '@docket/notifications/dispatch';
import { APIError } from 'better-auth/api';

import type { passkeyAddedEmail } from './emails';

/** Recipient account fields required for high-priority authentication security notices. */
export interface SecurityNoticeUser {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}

/** Narrow a Better Auth handler return value to a plain mutable JSON payload object. */
export function isReturnedObject(v: unknown): v is Record<string, unknown> {
  return Boolean(
    v && typeof v === 'object' && !(v instanceof Response) && !(v instanceof APIError),
  );
}

/** Deliver a best-effort high-priority security notification to the account holder. */
export async function dispatchSecurityNotice(
  user: SecurityNoticeUser,
  notice: ReturnType<typeof passkeyAddedEmail>,
): Promise<void> {
  try {
    await ensureAccountEmailContactPoint(db, user.id, user.email);
    await dispatchNotificationIntent(db, {
      senderType: 'system',
      category: 'security',
      priority: 'high',
      audience: { type: 'user', userId: user.id },
      channels: ['web', 'email'],
      subject: notice.subject,
      body: { html: notice.html, text: notice.text },
      replyPolicy: 'none',
      createdBy: 'system',
    });
  } catch {
    // Best-effort — a notification failure must never undo a verified auth operation.
  }
}
