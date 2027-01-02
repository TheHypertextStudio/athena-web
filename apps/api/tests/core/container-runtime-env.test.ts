/**
 * `@docket/api` — `toAppRuntimeEnv`'s full field projection.
 *
 * @remarks
 * Isolated in its own file: it mocks `../../src/env` outright (rather than stubbing individual
 * `process.env` keys) so every optional field on the validated env can be exercised as "present"
 * in one pass, with no risk of an env-shape change elsewhere in the suite leaking into this one.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { toAppRuntimeEnv as ToAppRuntimeEnv } from '../../src/container';

const FULL_ENV = {
  APP_MODE: 'production' as const,
  BILLING_ENABLED: true,
  STRIPE_SECRET_KEY: 'sk_live_x',
  STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID: 'acct_hypertext',
  STRIPE_WEBHOOK_SECRET: 'whsec_x',
  STRIPE_PRICE_TEAM: 'price_team',
  DOCKET_PRICE_LOOKUP_TEAM: 'lookup_team',
  STRIPE_BILLING_PORTAL_CONFIG_ID: 'bpc_x',
  ANTHROPIC_API_KEY: 'sk-ant-x',
  CLOUDFLARE_AI_GATEWAY_BASE_URL: 'https://gateway.ai.cloudflare.com/v1/acct/gw/anthropic',
  CLOUDFLARE_AI_GATEWAY_TOKEN: 'cf-token',
  GOOGLE_CLOUD_PROJECT: 'athena-services',
  GOOGLE_CLOUD_LOCATION: 'global',
  ATHENA_MODEL: 'gemini-2.5-flash',
  LINEAR_WEBHOOK_SECRET: 'linear-secret',
  GITHUB_APP_WEBHOOK_SECRET: 'github-secret',
  RESEND_API_KEY: 'resend-key',
  RESEND_RECEIVING_API_KEY: 'resend-receiving-key',
  RESEND_INBOUND_WEBHOOK_SECRET: 'resend-inbound-secret',
  RESEND_RECEIVING_API_BASE: 'https://resend.example/api',
  SMTP_HOST: 'smtp.example.com',
  SMTP_PORT: '587',
  SMTP_SECURE: 'true',
  SMTP_USER: 'smtp-user',
  SMTP_PASS: 'smtp-pass',
  MAIL_FROM: 'athena@docket.example',
  SMS_ENDPOINT: 'https://sms.example/send',
  SMS_API_KEY: 'sms-key',
  SMS_FROM: '+15550001111',
  PUSH_ENDPOINT: 'https://push.example/send',
  PUSH_API_KEY: 'push-key',
  PUSH_APP_ID: 'push-app',
  GCS_BLOB_BUCKET: 'studio-artifacts',
  R2_BLOB_BUCKET: 'studio-r2-artifacts',
  R2_ACCOUNT_ID: 'cf-account-id',
  R2_ACCESS_KEY_ID: 'r2-access-key',
  R2_SECRET_ACCESS_KEY: 'r2-secret-key',
  WEB_URL: 'https://docket.example',
  OPENAI_API_KEY: 'sk-openai-x',
  OPENAI_API_BASE: 'https://gateway.ai.cloudflare.com/v1/acct/gw/openai',
  VOICE_REALTIME_MODEL: 'gpt-realtime-x',
  VOICE_REALTIME_VOICE: 'sage',
  GITHUB_API_BASE: 'https://api.github.example',
  LINEAR_API_BASE: 'https://api.linear.example',
  GOOGLE_GMAIL_API_BASE: 'https://gmail.googleapis.example',
  GOOGLE_CALENDAR_API_BASE: 'https://calendar.googleapis.example',
  GOOGLE_TASKS_API_BASE: 'https://tasks.googleapis.example',
  MAPBOX_ACCESS_TOKEN: 'pk.mapbox-production',
};

let toAppRuntimeEnv!: typeof ToAppRuntimeEnv;

beforeAll(async () => {
  vi.doMock('../../src/env', () => ({ env: FULL_ENV }));
  ({ toAppRuntimeEnv } = await import('../../src/container'));
});

describe('toAppRuntimeEnv', () => {
  it('carries every configured field through onto the runtime env projection', () => {
    expect(toAppRuntimeEnv()).toEqual(FULL_ENV);
  });

  it('omits undefined and empty strings while preserving false booleans and newer env keys', async () => {
    vi.resetModules();
    vi.doMock('../../src/env', () => ({
      env: {
        APP_MODE: 'production',
        BILLING_ENABLED: false,
        NOTION_WEBHOOK_TOKEN: 'notion-token',
        MAIL_SUPPORT_FROM: 'Docket Support <support@clearthedocket.com>',
        MAIL_SECURITY_FROM: 'Docket Security <security@clearthedocket.com>',
        SMTP_HOST: undefined,
        SMTP_USER: '',
      },
    }));
    const { toAppRuntimeEnv: loadFilteredEnv } = await import('../../src/container-runtime-env');
    expect(loadFilteredEnv()).toEqual({
      APP_MODE: 'production',
      BILLING_ENABLED: false,
      NOTION_WEBHOOK_TOKEN: 'notion-token',
      MAIL_SUPPORT_FROM: 'Docket Support <support@clearthedocket.com>',
      MAIL_SECURITY_FROM: 'Docket Security <security@clearthedocket.com>',
    });
  });
});
