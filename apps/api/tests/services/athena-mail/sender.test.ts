import type * as Environment from '../../../src/env';
import { RealMailer } from '@docket/mail';
import { afterEach, expect, it, vi } from 'vitest';
import '../../support/routes-harness';
import { getContainer } from '../../../src/container';
import { env } from '../../../src/env';
import { athenaMailer } from '../../../src/services/athena-mail/sender';

vi.mock('../../../src/env', async (importOriginal) => {
  const actual = await importOriginal<typeof Environment>();
  return { ...actual, env: { ...actual.env } };
});

const original = { ...env };
afterEach(() => {
  Object.assign(env, original);
});

function deployed(key: string | undefined): void {
  Object.assign(env, {
    APP_MODE: 'production',
    MAIL_FROM: 'Docket <no-reply@clearthedocket.com>',
    ATHENA_MAIL_SEND_API_KEY: key,
  });
}

it('sends Athena mail through Resend when it has its own key', () => {
  deployed('re_athena_sending_key'); // gitleaks:allow
  expect(athenaMailer()).toBeInstanceOf(RealMailer);
});

it('uses the account mailer without an Athena key', () => {
  deployed(undefined);
  expect(athenaMailer()).toBe(getContainer().mailer);
});

it('never reaches Resend from a test run', () => {
  Object.assign(env, { ATHENA_MAIL_SEND_API_KEY: 're_athena_sending_key' }); // gitleaks:allow
  expect(athenaMailer()).toBe(getContainer().mailer);
});
