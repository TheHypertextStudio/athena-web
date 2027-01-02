import { bindings, defineConfig, defineContainer, exports } from 'cf/config';

const name = 'docket-api-production';

/** Replyable sender addresses on clearthedocket.com, each routed to a real human inbox via Cloudflare Email Routing. */
const defaultMailSender = 'hello@clearthedocket.com';
const supportMailSender = 'support@clearthedocket.com';
const securityMailSender = 'security@clearthedocket.com';
const allowedMailSenders = [defaultMailSender, supportMailSender, securityMailSender] as const;

/** Public production settings, passed on to the container. Secrets live in Cloudflare and never here. */
export const productionVars = {
  APP_MODE: 'production',
  API_URL: 'https://api.clearthedocket.com',
  WEB_URL: 'https://app.clearthedocket.com',
  MARKETING_URL: 'https://clearthedocket.com',
  ATHENA_SITE_URL: 'https://athena.clearthedocket.com',
  PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
  SUPPORT_EMAIL: supportMailSender,
  MAIL_FROM: `Docket <${defaultMailSender}>`,
  MAIL_SUPPORT_FROM: `Docket Support <${supportMailSender}>`,
  MAIL_SECURITY_FROM: `Docket Security <${securityMailSender}>`,
  CUSTOM_DOMAIN_CNAME_TARGET: 'briefs.clearthedocket.com',
  BETTER_AUTH_URL: 'https://api.clearthedocket.com',
  BETTER_AUTH_TRUSTED_ORIGINS:
    'https://app.clearthedocket.com,https://clearthedocket.com,https://athena.clearthedocket.com,https://admin.clearthedocket.com',
  BETTER_AUTH_ALLOWED_HOSTS:
    'docket.hypertext.studio,docket-api.hypertext.studio,docket-admin.hypertext.studio,app.clearthedocket.com,clearthedocket.com,athena.clearthedocket.com,api.clearthedocket.com,admin.clearthedocket.com',
  BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
  BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
  BETTER_AUTH_PASSKEY_RP_NAME: 'Docket',
  BETTER_AUTH_PASSKEY_NATIVE_ORIGINS:
    'android:apk-key-hash:3zJp1NzJxP5y_mFioPTp7l8EFEfcs472qSV2_DiQ28c,android:apk-key-hash:QcmZeU6GHcumm8Yif8jJo4jlRcItrzp7cE4zoKlsVUI,android:apk-key-hash:VU8XMg64UymzE7z2OYzrr8JlWM2PHzsBCkZF0DUYLbA',
  APPLE_APP_CLIENT_ID: 'studio.hypertext.apps.docket',
  GOOGLE_CALENDAR_WEBHOOK_URL: 'https://api.clearthedocket.com/webhooks/calendar/google',
  GOOGLE_OAUTH_PUBLIC: 'true',
  GOOGLE_OAUTH_TEST_EMAILS: 'willieechalmers@gmail.com',
  // Google reviews Calendar and Tasks first. Remove an id here to offer that connector.
  CONNECTORS_WITHHELD: 'gmail,drive',
  ADMIN_GOOGLE_SSO_ENABLED: 'false',
  WORK_LOCATION_PROJECTION_ENABLED: 'false',
  LINEAR_AGENT_ENABLED: 'false',
  BILLING_ENABLED: 'false',
  BILLING_RECONCILIATION_MODE: 'off',
  STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID: 'acct_1TTQ9DAREPz33Avb',
  STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT: '2026-08-28T22:15:55Z',
  MCP_TASKS_ENABLED: 'false',
  AGENT_MAX_TURNS: '24',
  ATHENA_ASYNC_RUNNER_ENABLED: 'false',
  ATHENA_INBOUND_MAIL_HOST: 'mail.clearthedocket.com',
  NOTIFICATION_TRIAGE_DISPATCH: 'enabled',
  PHONE_VERIFICATION_ENABLED: 'false',
  LATTICE_CLIENT_ID: 'https://app.clearthedocket.com/.well-known/lattice-client.json',
  LATTICE_LEGACY_CLIENT_ID: 'docket-athena',
  LATTICE_ACCOUNTS_ISSUER: 'https://auth.uselovelace.com',
  LATTICE_GATEWAY_URL: 'https://lattice.uselovelace.com',
  R2_BLOB_BUCKET: 'docket-artifacts-production',
  R2_ACCOUNT_ID: '2500680a3b2b0fe6a011c1c25fed5008',
  CLOUDFLARE_AI_GATEWAY_BASE_URL:
    'https://gateway.ai.cloudflare.com/v1/2500680a3b2b0fe6a011c1c25fed5008/docket/anthropic',
  OPENAI_API_BASE:
    'https://gateway.ai.cloudflare.com/v1/2500680a3b2b0fe6a011c1c25fed5008/docket/openai',
} as const;

/** Public staging settings, isolated from production hosts, storage, and passkey RP ID. Secrets live in Cloudflare. */
export const stagingVars = {
  APP_MODE: 'staging',
  API_URL: 'https://api-staging.clearthedocket.com',
  WEB_URL: 'https://app-staging.clearthedocket.com',
  MARKETING_URL: 'https://staging.clearthedocket.com',
  ATHENA_SITE_URL: 'https://athena-staging.clearthedocket.com',
  PUBLIC_BRIEF_HOST: 'briefs-staging.clearthedocket.com',
  SUPPORT_EMAIL: supportMailSender,
  MAIL_FROM: `Docket <${defaultMailSender}>`,
  MAIL_SUPPORT_FROM: `Docket Support <${supportMailSender}>`,
  MAIL_SECURITY_FROM: `Docket Security <${securityMailSender}>`,
  CUSTOM_DOMAIN_CNAME_TARGET: 'briefs-staging.clearthedocket.com',
  BETTER_AUTH_URL: 'https://api-staging.clearthedocket.com',
  BETTER_AUTH_TRUSTED_ORIGINS:
    'https://app-staging.clearthedocket.com,https://staging.clearthedocket.com,https://athena-staging.clearthedocket.com,https://admin-staging.clearthedocket.com,https://docket-staging.hypertext.studio',
  BETTER_AUTH_ALLOWED_HOSTS:
    'app-staging.clearthedocket.com,api-staging.clearthedocket.com,admin-staging.clearthedocket.com,staging.clearthedocket.com,athena-staging.clearthedocket.com,briefs-staging.clearthedocket.com,docket-staging.hypertext.studio',
  BETTER_AUTH_PASSKEY_RP_ID: 'app-staging.clearthedocket.com',
  BETTER_AUTH_PASSKEY_RP_NAME: 'Docket (Staging)',
  BETTER_AUTH_PASSKEY_NATIVE_ORIGINS:
    'android:apk-key-hash:3zJp1NzJxP5y_mFioPTp7l8EFEfcs472qSV2_DiQ28c,android:apk-key-hash:QcmZeU6GHcumm8Yif8jJo4jlRcItrzp7cE4zoKlsVUI,android:apk-key-hash:VU8XMg64UymzE7z2OYzrr8JlWM2PHzsBCkZF0DUYLbA',
  APPLE_APP_CLIENT_ID: 'studio.hypertext.apps.docket',
  GOOGLE_CALENDAR_WEBHOOK_URL: 'https://api-staging.clearthedocket.com/webhooks/calendar/google',
  GOOGLE_OAUTH_PUBLIC: 'false',
  GOOGLE_OAUTH_TEST_EMAILS: 'willieechalmers@gmail.com',
  CONNECTORS_WITHHELD: 'gmail,drive',
  ADMIN_GOOGLE_SSO_ENABLED: 'false',
  WORK_LOCATION_PROJECTION_ENABLED: 'false',
  LINEAR_AGENT_ENABLED: 'false',
  BILLING_ENABLED: 'false',
  BILLING_RECONCILIATION_MODE: 'off',
  STRIPE_HYPERTEXT_STUDIO_ACCOUNT_ID: 'acct_1TTQ9DAREPz33Avb',
  MCP_TASKS_ENABLED: 'false',
  AGENT_MAX_TURNS: '24',
  ATHENA_ASYNC_RUNNER_ENABLED: 'false',
  ATHENA_INBOUND_MAIL_HOST: 'mail-staging.clearthedocket.com',
  NOTIFICATION_TRIAGE_DISPATCH: 'enabled',
  PHONE_VERIFICATION_ENABLED: 'false',
  LATTICE_CLIENT_ID: 'https://app-staging.clearthedocket.com/.well-known/lattice-client.json',
  LATTICE_LEGACY_CLIENT_ID: 'docket-athena',
  LATTICE_ACCOUNTS_ISSUER: 'https://auth.uselovelace.com',
  LATTICE_GATEWAY_URL: 'https://lattice.uselovelace.com',
  R2_BLOB_BUCKET: 'docket-artifacts-staging',
  R2_ACCOUNT_ID: '2500680a3b2b0fe6a011c1c25fed5008',
  CLOUDFLARE_AI_GATEWAY_BASE_URL:
    'https://gateway.ai.cloudflare.com/v1/2500680a3b2b0fe6a011c1c25fed5008/docket/anthropic',
  OPENAI_API_BASE:
    'https://gateway.ai.cloudflare.com/v1/2500680a3b2b0fe6a011c1c25fed5008/docket/openai',
} as const;

/**
 * An image that is already in Cloudflare's registry, to deploy instead of building one. The API's code is in the
 * image, so naming the previous release's image here is how a release is undone.
 */
const existingImage = process.env['DOCKET_API_IMAGE'];

function createApiContainer(containerName: string, maxInstances: number) {
  return defineContainer({
    name: containerName,
    image: existingImage
      ? { reference: existingImage }
      : { dockerfile: './cloudflare/Dockerfile', buildContext: './dist' },
    // One whole processor, because a quarter of one made single requests wait on it. Cloudflare wants
    // 3 GiB of memory for each processor and refuses the release with less. Its page on limits doesn't
    // say so.
    instanceType: { vcpu: 1, memoryMib: 3072, diskMb: 4000 },
    maxInstances,
    rollout: {
      stepPercentage: [50, 100],
      activeGracePeriod: 0,
    },
  });
}

/** The API Worker and container for production (default) or isolated staging (`--mode staging`). */
export default defineConfig(({ mode = 'production' }) => {
  if (mode !== 'production' && mode !== 'staging') {
    throw new Error('Select production or staging with --mode.');
  }
  const isStaging = mode === 'staging';
  const workerName = isStaging ? 'docket-api-staging' : name;
  const container = createApiContainer(
    isStaging
      ? 'docket-api-staging-docketapicontainer'
      : 'docket-api-production-docketapicontainer',
    isStaging ? 2 : 4,
  );
  const vars = isStaging ? stagingVars : productionVars;
  const domain = isStaging ? 'api-staging.clearthedocket.com' : 'api.clearthedocket.com';

  return {
    accountId: '2500680a3b2b0fe6a011c1c25fed5008',
    containers: [container],
    worker: {
      name: workerName,
      entrypoint: 'cloudflare/worker.mjs',
      compatibilityDate: '2026-10-10',
      compatibilityFlags: ['nodejs_compat'],
      workersDev: true,
      domains: [domain],
      observability: { enabled: true, headSamplingRate: 1 },
      env: {
        ...Object.fromEntries(
          Object.entries(vars).map(([key, value]) => [key, bindings.text(value)]),
        ),
        DOCKET_EMAIL: bindings.sendEmail({ allowedSenderAddresses: [...allowedMailSenders] }),
        DOCKET_API_CONTAINER: bindings.durableObject({
          worker: workerName,
          exportName: 'DocketApiContainer',
        }),
      },
      exports: { DocketApiContainer: exports.durableObject({ storage: 'sqlite', container }) },
    },
  };
});
