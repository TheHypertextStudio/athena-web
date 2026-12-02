/**
 * Interactive production configuration gathering and post-provision next steps.
 */

import process from 'node:process';

import { cancel, confirm, log, note } from '@clack/prompts';

import { chooseGcloudProject, detectRepo, tryRun, unwrap } from '../integrations-setup';

import { ok, prompt, promptSecret, run, warn } from './cli';
import { AR_REPO, type BootstrapConfig, normalizeWorkspaceDomain } from './contract';

interface DomainAndUrls {
  readonly domain: string;
  readonly webUrl: string;
  readonly apiUrl: string;
  readonly adminUrl: string;
  readonly workspaceDomain: string;
}

interface NeonConfig {
  readonly neonProjectId: string;
  readonly neonApiKey: string | null;
  readonly databaseUrl: string;
  readonly databaseUrlUnpooled: string;
}

async function promptDomainAndUrls(): Promise<DomainAndUrls> {
  // No default placeholder: the apex has not been bought yet, and a suggested one gets accepted.
  // Today's hosts are three hyphenated siblings under the studio apex rather than subdomains of
  // Docket's own — see docs/engineering/domains.md §0.
  const domain = await prompt(
    'Production apex domain shared by all prod hosts (passkey RP ID)',
    '',
  );
  if (!domain) {
    cancel('A production domain is required.');
    process.exit(1);
  }
  if (domain.endsWith('.localhost')) {
    warn(`"${domain}" looks like a local dev value — this is the production setup.`);
  }

  // Derive default prod URLs from the apex (<apex> → app/api/admin.<apex>), the shape
  // `packages/env/src/hosts.ts` resolves. Today's interim hosts do not follow it.
  const webUrl = await prompt('Production web app URL', `https://app.${domain}`);
  const apiUrl = await prompt('Production API URL', `https://api.${domain}`);
  const adminUrl = await prompt('Production admin URL', `https://admin.${domain}`);

  // Operator SSO is optional, so this prompt carries NO fallback — `prompt` returns its fallback
  // on an empty answer, and a defaulted domain would silently enable operator SSO against a
  // Workspace that may not exist. The apex is offered as a placeholder hint instead, because the
  // Workspace domain is frequently the company's rather than the product's.
  const workspaceAnswer = await prompt(
    'Google Workspace domain for operator sign-in (blank = passkey-only console)',
    '',
    domain,
  );
  const workspaceDomain = normalizeWorkspaceDomain(workspaceAnswer);
  if (workspaceAnswer.trim() && !workspaceDomain) {
    cancel(`"${workspaceAnswer}" is not a domain. Enter one like ${domain}, or leave it blank.`);
  }

  return { domain, webUrl, apiUrl, adminUrl, workspaceDomain };
}

async function promptNeonConfig(repo: string): Promise<NeonConfig> {
  log.info('Production database — Neon (neon.tech → New project → Connection details)');
  const neonProjectId = await prompt('Neon project ID', '', 'cool-darkness-12345678');

  // Skip the API key prompt if it's already stored as a GitHub secret.
  const neonKeyAlreadySet =
    !!repo &&
    tryRun(`gh secret list --repo ${repo} 2>/dev/null | grep -c '^NEON_API_KEY\b'`) === '1';
  let neonApiKey: string | null;
  if (neonKeyAlreadySet) {
    ok('NEON_API_KEY already in GitHub secrets — not re-prompting');
    neonApiKey = null;
  } else {
    neonApiKey = await promptSecret('Neon API key (neon.tech → Account → API keys)');
    if (!neonApiKey) {
      cancel('The Neon API key is required (CI uses it to create preview DB branches).');
      process.exit(1);
    }
  }
  const databaseUrl = await prompt(
    'Production Neon DATABASE_URL (pooled)',
    '',
    'postgres://…@…-pooler.neon.tech/docket?sslmode=require',
  );
  const databaseUrlUnpooled = await prompt(
    'Production Neon DATABASE_URL_UNPOOLED (direct, for migrations)',
    databaseUrl,
  );

  return { neonProjectId, neonApiKey, databaseUrl, databaseUrlUnpooled };
}

async function confirmProvisionConfig(cfg: BootstrapConfig): Promise<void> {
  // Precise echo of exactly what will be provisioned — review before any cloud writes happen.
  note(
    [
      `GCP project   ${cfg.project} (#${cfg.projectNumber})`,
      `GCP region    ${cfg.region}`,
      `GitHub repo   ${cfg.repo}`,
      `Apex domain   ${cfg.domain}`,
      `Web / API     ${cfg.webUrl}  /  ${cfg.apiUrl}`,
      `Admin         ${cfg.adminUrl}`,
      `Neon project  ${cfg.neonProjectId || '(none)'}`,
      `Database      ${cfg.databaseUrl ? `${cfg.databaseUrl.slice(0, 32)}…` : '(none)'}`,
    ].join('\n'),
    'Production configuration to provision',
  );
  const proceed = unwrap(
    await confirm({ message: `Provision these production resources in ${cfg.project}?` }),
  );
  if (!proceed) {
    cancel('No changes made.');
    process.exit(0);
  }
}

/**
 * Prompt the operator for production GCP, domain, Workspace, and Neon settings.
 *
 * @returns Confirmed {@link BootstrapConfig} ready for cloud provisioning.
 */
export async function gatherConfig(): Promise<BootstrapConfig> {
  // Every value below is a production value — defaults are prod-shaped, never seeded from the
  // local .env.local (that would bleed dev values like *.localhost into prod). The account to
  // use was already confirmed by main() before this step.
  const project = await chooseGcloudProject(
    tryRun('gcloud config get-value project'),
    'the production deploy',
  );
  if (!project) {
    cancel('A GCP project is required.');
    process.exit(1);
  }
  const projectNumber = run(`gcloud projects describe ${project} --format='value(projectNumber)'`);
  const region = await prompt('Production GCP region', 'us-central1');
  const repo = await prompt('GitHub owner/repo to deploy from (CI)', detectRepo());
  const urls = await promptDomainAndUrls();
  const neon = await promptNeonConfig(repo);

  const cfg: BootstrapConfig = {
    project,
    projectNumber,
    region,
    repo,
    ...urls,
    ...neon,
  };
  await confirmProvisionConfig(cfg);
  return cfg;
}

/**
 * Print post-bootstrap migration and deployment steps for production.
 *
 * @param cfg - Provisioned production configuration.
 */
export function printNextSteps(cfg: BootstrapConfig): void {
  const registry = `${cfg.region}-docker.pkg.dev/${cfg.project}/${AR_REPO}`;

  note(
    [
      '1) Run DB migrations against Neon:',
      '     DATABASE_URL_UNPOOLED="<your-unpooled-url>" pnpm db:migrate',
      '',
      '2) Push to main — GitHub Actions builds and deploys all 3 services.',
      "     The first deploy fails for web/admin (API_URL not set yet). That's expected.",
      '',
      '3) After the API deploys, get its URL:',
      `     gcloud run services describe docket-api --region=${cfg.region} \\`,
      `       --project=${cfg.project} --format='value(status.url)'`,
      '',
      '4) Set the URL variables (replace with your actual URLs):',
      `     gh variable set API_URL   --body "https://..." --repo ${cfg.repo}`,
      `     gh variable set WEB_URL   --body "https://..." --repo ${cfg.repo}`,
      `     gh variable set ADMIN_URL --body "https://..." --repo ${cfg.repo}`,
      '',
      '5) Push again — all services deploy successfully.',
      '6) Optional — custom domains via Cloud Run domain mappings or a GCP Load Balancer.',
      '',
      `Artifact Registry: ${registry}`,
    ].join('\n'),
    'Next steps',
  );
}
