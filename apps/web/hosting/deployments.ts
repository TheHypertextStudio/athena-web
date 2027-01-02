/** Public settings the web app's Worker reads on every request. Secrets never belong here. */
export type DeploymentVariables = Readonly<
  Partial<
    Record<
      | 'STUDIO_DEPLOYMENT_ENV'
      | 'WEB_URL'
      | 'API_URL'
      | 'MARKETING_SITE_URL'
      | 'PUBLIC_BRIEF_HOST'
      | 'BETTER_AUTH_PASSKEY_RP_ID'
      | 'BETTER_AUTH_PASSKEY_LEGACY_RP_ID'
      | 'DOCS_MINTLIFY_ORIGIN'
      | 'DOCKET_LOCAL_ACCEPTANCE',
      string | undefined
    >
  >
>;

/** What differs between the web app's deployments. `cloudflare.config.ts` holds everything they share. */
export interface Deployment {
  /** The Worker's name in the Studio's Cloudflare account. */
  readonly name: string;
  /** Holds the pages Next.js has already rendered. */
  readonly cacheBucket: string;
  /** Custom domains bound to this Worker in Cloudflare. */
  readonly domains?: readonly string[];
  readonly vars: DeploymentVariables;
}

const candidate: Deployment = {
  name: 'docket-web-candidate',
  cacheBucket: 'docket-web-candidate-cache',
  vars: {},
};

const staging: Deployment = {
  name: 'docket-web-staging',
  cacheBucket: 'docket-web-staging-cache',
  domains: [
    'app-staging.clearthedocket.com',
    'briefs-staging.clearthedocket.com',
    'docket-staging.hypertext.studio',
  ],
  vars: {
    STUDIO_DEPLOYMENT_ENV: 'staging',
    WEB_URL: 'https://app-staging.clearthedocket.com',
    API_URL: 'https://api-staging.clearthedocket.com',
    MARKETING_SITE_URL: 'https://staging.clearthedocket.com',
    PUBLIC_BRIEF_HOST: 'briefs-staging.clearthedocket.com',
    BETTER_AUTH_PASSKEY_RP_ID: 'app-staging.clearthedocket.com',
    DOCS_MINTLIFY_ORIGIN: 'https://docket.mintlify.dev',
  },
};

const production: Deployment = {
  name: 'docket-web-production',
  cacheBucket: 'docket-web-production-cache',
  domains: [
    'app.clearthedocket.com',
    'briefs.clearthedocket.com',
    'docket.hypertext.studio',
    'athena.hypertext.studio',
    'docket-org.hypertext.studio',
  ],
  vars: {
    STUDIO_DEPLOYMENT_ENV: 'production',
    WEB_URL: 'https://app.clearthedocket.com',
    API_URL: 'https://api.clearthedocket.com',
    MARKETING_SITE_URL: 'https://clearthedocket.com',
    PUBLIC_BRIEF_HOST: 'briefs.clearthedocket.com',
    BETTER_AUTH_PASSKEY_RP_ID: 'clearthedocket.com',
    BETTER_AUTH_PASSKEY_LEGACY_RP_ID: 'hypertext.studio',
    DOCS_MINTLIFY_ORIGIN: 'https://docket.mintlify.dev',
  },
};

/** A local preview. `scripts/run-release-acceptance.sh` picks its addresses and passes them in the environment. */
const acceptance: Deployment = {
  ...candidate,
  vars: {
    STUDIO_DEPLOYMENT_ENV: 'staging',
    WEB_URL: process.env['WEB_URL'],
    API_URL: process.env['API_URL'],
    PUBLIC_BRIEF_HOST: process.env['PUBLIC_BRIEF_HOST'],
    BETTER_AUTH_PASSKEY_RP_ID: process.env['BETTER_AUTH_PASSKEY_RP_ID'],
    DOCKET_LOCAL_ACCEPTANCE: '1',
  },
};

/** Every deployment, by the `cf --mode` that selects it. */
export const deployments = { development: candidate, acceptance, staging, production };

/**
 * Finds the deployment a `cf --mode` names. With no mode it is the local one, so leaving the flag out never
 * reaches a hosted Worker.
 *
 * @param mode - The mode `cf` was given.
 * @returns The deployment's own settings.
 * @throws Error when the mode is not a deployment, so a mistyped mode stops instead of deploying elsewhere.
 */
export function selectDeployment(mode: string | undefined): Deployment {
  const selected = mode ?? 'development';
  if (!Object.hasOwn(deployments, selected)) {
    throw new Error('Select staging, production, acceptance or development with --mode.');
  }
  return deployments[selected as keyof typeof deployments];
}
