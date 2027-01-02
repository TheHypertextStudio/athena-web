import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MailSendError, type Mailer, type OutboundMessage, type SentMessage } from '@docket/mail';

import {
  TRANSACTIONAL_EMAIL_PROBE_KEY,
  observeMailer,
  recordTransactionalEmailAttempt,
  type MailAttemptOutcome,
} from '../../src/services/mail-observability';
import { getDb } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

const SAMPLE_MESSAGE: OutboundMessage = {
  to: 'member@example.com',
  subject: 'Verify your Docket email',
  html: '<p>Code: 123456</p>',
  text: 'Code: 123456',
};

const SAMPLE_RECEIPT: SentMessage = {
  ...SAMPLE_MESSAGE,
  id: 'msg_123',
  sentAt: '2027-01-01T00:00:00.000Z',
};

describe('observeMailer', () => {
  it('records accepted sends and returns the original receipt', async () => {
    const inner: Mailer = { send: vi.fn(async () => SAMPLE_RECEIPT) };
    const recorded: MailAttemptOutcome[] = [];
    const mailer = observeMailer(inner, async (attempt) => {
      recorded.push(attempt);
    });

    await expect(mailer.send(SAMPLE_MESSAGE)).resolves.toEqual(SAMPLE_RECEIPT);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      outcome: 'up',
      statusCode: 200,
      reason: null,
    });
    expect(recorded[0]?.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('skips recording when an undeliverable address is bypassed', async () => {
    const inner: Mailer = { send: vi.fn(async () => undefined) };
    const record = vi.fn(async () => undefined);
    const mailer = observeMailer(inner, record);

    await expect(mailer.send(SAMPLE_MESSAGE)).resolves.toBeUndefined();
    expect(record).not.toHaveBeenCalled();
  });

  it('records MailSendError as bad_status with HTTP code and rethrows', async () => {
    const failure = new MailSendError(502);
    const inner: Mailer = { send: vi.fn(async () => Promise.reject(failure)) };
    const recorded: MailAttemptOutcome[] = [];
    const mailer = observeMailer(inner, async (attempt) => {
      recorded.push(attempt);
    });

    await expect(mailer.send(SAMPLE_MESSAGE)).rejects.toBe(failure);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      outcome: 'down',
      statusCode: 502,
      reason: 'bad_status',
    });
  });

  it('records unexpected throws as unreachable without leaking error text', async () => {
    const failure = new Error('connect failed to https://mail.internal?secret=sk_live_LEAK');
    const inner: Mailer = { send: vi.fn(async () => Promise.reject(failure)) };
    const recorded: MailAttemptOutcome[] = [];
    const mailer = observeMailer(inner, async (attempt) => {
      recorded.push(attempt);
    });

    await expect(mailer.send(SAMPLE_MESSAGE)).rejects.toBe(failure);
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({
      outcome: 'down',
      statusCode: null,
      reason: 'unreachable',
    });
    expect(JSON.stringify(recorded)).not.toContain('sk_live_LEAK');
    expect(JSON.stringify(recorded)).not.toContain('member@example.com');
  });

  it('does not mask a successful send or original error when the recorder fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const okInner: Mailer = { send: vi.fn(async () => SAMPLE_RECEIPT) };
    const failingRecorder = vi.fn(async () => Promise.reject(new Error('db down')));
    await expect(observeMailer(okInner, failingRecorder).send(SAMPLE_MESSAGE)).resolves.toEqual(
      SAMPLE_RECEIPT,
    );

    const transportError = new MailSendError(429);
    const badInner: Mailer = { send: vi.fn(async () => Promise.reject(transportError)) };
    await expect(observeMailer(badInner, failingRecorder).send(SAMPLE_MESSAGE)).rejects.toBe(
      transportError,
    );
    errorSpy.mockRestore();
  });
});

describe('recordTransactionalEmailAttempt', () => {
  it('persists a closed probe row under the transactional email service key', async () => {
    const before = await db
      .select()
      .from(schema.serviceProbe)
      .where(eq(schema.serviceProbe.serviceKey, TRANSACTIONAL_EMAIL_PROBE_KEY));

    await recordTransactionalEmailAttempt({
      outcome: 'down',
      latencyMs: 42,
      statusCode: 503,
      reason: 'bad_status',
    });

    const after = await db
      .select()
      .from(schema.serviceProbe)
      .where(eq(schema.serviceProbe.serviceKey, TRANSACTIONAL_EMAIL_PROBE_KEY));
    expect(after.length).toBe(before.length + 1);
    expect(after.at(-1)).toMatchObject({
      serviceKey: TRANSACTIONAL_EMAIL_PROBE_KEY,
      outcome: 'down',
      latencyMs: 42,
      statusCode: 503,
      reason: 'bad_status',
    });
  });
});
