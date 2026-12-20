import { execFileSync } from 'node:child_process';
import process from 'node:process';

interface ReportOptions {
  readonly dataset: string;
  readonly experiment: string;
  readonly days: number;
  readonly profile: string;
  readonly accountTag: string;
}

interface SqlRow {
  readonly variant: string;
  readonly event: string;
  readonly target: string;
  readonly campaign: string;
  readonly utm_source: string;
  readonly total_events: number;
  readonly new_visitors: number;
}

interface VariantSummary {
  readonly variant: string;
  impressions: number;
  newVisitors: number;
  heroClicks: number;
  allClicks: number;
  intentVisits: number;
}

interface CampaignSummary {
  readonly campaign: string;
  readonly utmSource: string;
  impressions: number;
  allClicks: number;
  intentVisits: number;
}

function parseFlag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && args[index + 1]) return args[index + 1] ?? null;
  const prefix = `--${name}=`;
  const matched = args.find((arg) => arg.startsWith(prefix));
  return matched ? matched.slice(prefix.length) : null;
}

function parseOptions(argv: readonly string[]): ReportOptions {
  const mode = parseFlag(argv, 'mode') ?? 'public';
  const defaultDataset =
    mode === 'preview' ? 'docket_site_preview_experiments' : 'docket_site_experiments';
  const dataset = parseFlag(argv, 'dataset') ?? defaultDataset;
  const experiment = parseFlag(argv, 'experiment') ?? 'hero-title';
  const daysRaw = Number(parseFlag(argv, 'days') ?? '14');
  const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.floor(daysRaw) : 14;
  const profile = parseFlag(argv, 'profile') ?? 'hypertext-studio';
  const accountTag = parseFlag(argv, 'account-tag') ?? '2500680a3b2b0fe6a011c1c25fed5008';

  if (!/^[a-z0-9_]+$/i.test(dataset)) {
    throw new Error(`Invalid Analytics Engine dataset name: "${dataset}"`);
  }
  if (!/^[a-z0-9_-]+$/i.test(experiment)) {
    throw new Error(`Invalid experiment ID: "${experiment}"`);
  }
  return { dataset, experiment, days, profile, accountTag };
}

function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const prob =
    d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - prob : prob;
}

function twoProportionPValue(c1: number, n1: number, c2: number, n2: number): number | null {
  if (n1 <= 0 || n2 <= 0) return null;
  const pooled = (c1 + c2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (se === 0) return null;
  const z = (c2 / n2 - c1 / n1) / se;
  return 2 * (1 - normalCdf(Math.abs(z)));
}

function summarize(rows: readonly SqlRow[]): VariantSummary[] {
  const map = new Map<string, VariantSummary>();
  for (const row of rows) {
    const key = row.variant;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        variant: key,
        impressions: 0,
        newVisitors: 0,
        heroClicks: 0,
        allClicks: 0,
        intentVisits: 0,
      };
      map.set(key, entry);
    }
    const events = row.total_events || 0;
    const visitors = row.new_visitors || 0;
    if (row.event === 'impression') {
      entry.impressions += events;
      entry.newVisitors += visitors;
    } else if (row.event === 'cta_click') {
      entry.allClicks += events;
      if (row.target === 'hero-start') entry.heroClicks += events;
    } else if (row.event === 'nav_intent') {
      entry.intentVisits += events;
    }
  }
  return [...map.values()].sort((a, b) => b.impressions - a.impressions);
}

function summarizeCampaigns(rows: readonly SqlRow[]): CampaignSummary[] {
  const map = new Map<string, CampaignSummary>();
  for (const row of rows) {
    if (!row.campaign) continue;
    const utmSource = row.utm_source || '(direct)';
    const key = `${row.campaign}::${utmSource}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        campaign: row.campaign,
        utmSource,
        impressions: 0,
        allClicks: 0,
        intentVisits: 0,
      };
      map.set(key, entry);
    }
    const events = row.total_events || 0;
    if (row.event === 'impression') entry.impressions += events;
    else if (row.event === 'cta_click') entry.allClicks += events;
    else if (row.event === 'nav_intent') entry.intentVisits += events;
  }
  return [...map.values()].sort((a, b) => b.impressions - a.impressions);
}

function printCampaigns(campaigns: readonly CampaignSummary[]): void {
  if (campaigns.length === 0) return;
  const header = [
    'Campaign'.padEnd(18),
    'Source'.padEnd(14),
    'Impr'.padStart(7),
    'AllCTA'.padStart(7),
    'Intent'.padStart(7),
    'CTA%'.padStart(8),
  ].join('  ');
  console.log('\nCampaign breakdown');
  console.log(header);
  console.log('-'.repeat(header.length));
  for (const row of campaigns) {
    const rate = row.impressions > 0 ? (row.allClicks / row.impressions) * 100 : 0;
    console.log(
      [
        row.campaign.padEnd(18),
        row.utmSource.padEnd(14),
        String(Math.round(row.impressions)).padStart(7),
        String(Math.round(row.allClicks)).padStart(7),
        String(Math.round(row.intentVisits)).padStart(7),
        `${rate.toFixed(2)}%`.padStart(8),
      ].join('  '),
    );
  }
}

function printReport(
  options: ReportOptions,
  summaries: readonly VariantSummary[],
  campaigns: readonly CampaignSummary[],
): void {
  if (summaries.length === 0) {
    console.log(
      `No experiment events recorded yet in "${options.dataset}" for "${options.experiment}" over the last ${options.days} days.`,
    );
    return;
  }
  const control = summaries.find((item) => item.variant === 'every-kind') ?? summaries.at(0);
  if (!control) return;
  const controlRate = control.impressions > 0 ? control.heroClicks / control.impressions : 0;

  const header = [
    'Variant'.padEnd(22),
    'New'.padStart(6),
    'Impr'.padStart(7),
    'HeroCTA'.padStart(8),
    'AllCTA'.padStart(7),
    'Intent'.padStart(7),
    'HeroCTR'.padStart(8),
    'Lift'.padStart(8),
    'p-value'.padStart(8),
  ].join('  ');
  console.log(
    `\nExperiment: ${options.experiment}  Dataset: ${options.dataset}  Window: ${options.days}d`,
  );
  console.log(header);
  console.log('-'.repeat(header.length));

  for (const row of summaries) {
    const ctr = row.impressions > 0 ? row.heroClicks / row.impressions : 0;
    const isControl = row.variant === control.variant;
    const lift =
      !isControl && controlRate > 0
        ? `${(((ctr - controlRate) / controlRate) * 100).toFixed(1)}%`
        : '—';
    const pValue = !isControl
      ? twoProportionPValue(
          control.heroClicks,
          control.impressions,
          row.heroClicks,
          row.impressions,
        )
      : null;
    console.log(
      [
        row.variant.padEnd(22),
        String(Math.round(row.newVisitors)).padStart(6),
        String(Math.round(row.impressions)).padStart(7),
        String(Math.round(row.heroClicks)).padStart(8),
        String(Math.round(row.allClicks)).padStart(7),
        String(Math.round(row.intentVisits)).padStart(7),
        `${(ctr * 100).toFixed(2)}%`.padStart(8),
        lift.padStart(8),
        (pValue === null ? '—' : pValue.toFixed(3)).padStart(8),
      ].join('  '),
    );
  }
  printCampaigns(campaigns);
}

function main(): void {
  const options = parseOptions(process.argv.slice(2));
  const sql = [
    'SELECT blob2 AS variant, blob3 AS event, blob4 AS target,',
    'blob7 AS campaign, blob8 AS utm_source,',
    'SUM(_sample_interval * double1) AS total_events,',
    'SUM(_sample_interval * double2) AS new_visitors',
    `FROM events.analyticsEngine.${options.dataset}`,
    `WHERE index1 = '${options.experiment}'`,
    `AND timestamp >= NOW() - INTERVAL '${options.days}' DAY`,
    'GROUP BY variant, event, target, campaign, utm_source',
  ].join(' ');

  let stdout: string;
  try {
    stdout = execFileSync(
      'pnpm',
      [
        'exec',
        'cf',
        'sql',
        'query',
        sql,
        '--mode',
        'public',
        '--account-tag',
        options.accountTag,
        '--profile',
        options.profile,
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/422|unknown|not found|does not exist/i.test(message)) {
      printReport(options, [], []);
      return;
    }
    throw error;
  }

  const parsed = JSON.parse(stdout) as { data?: SqlRow[]; rows?: SqlRow[] };
  const rows = parsed.data ?? parsed.rows ?? [];
  printReport(options, summarize(rows), summarizeCampaigns(rows));
}

main();
