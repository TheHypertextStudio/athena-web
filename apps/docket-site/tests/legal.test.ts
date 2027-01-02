import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';
import { test } from 'node:test';

const preview = process.env['SITE_BUILD_MODE'] === 'preview';
const publicBuild = process.env['SITE_BUILD_MODE'] === 'public';
const cloudflareAssets = new URL(
  '../.cloudflare/output/v1/workers/default/assets/',
  import.meta.url,
);
const distAssets = new URL('../dist/', import.meta.url);
const output =
  preview || publicBuild || existsSync(new URL('index.html', cloudflareAssets))
    ? cloudflareAssets
    : distAssets;

function readPage(path: string): string {
  return readFileSync(new URL(path, output), 'utf8');
}

await test('terms of service preserves billing rules, prospective dates, contacts, and history link', () => {
  const html = readPage('terms/index.html');
  assert.match(html, /one 14-day trial/i);
  assert.match(html, /After that date, shared work becomes read-only/i);
  assert.match(html, /seven-day recovery deadline/i);
  assert.match(html, /does not delete workspace data when Pro ends/i);
  assert.doesNotMatch(html, /workspace enters deletion/i);
  assert.match(html, /Published October 14, 2026\./i);
  assert.match(html, /Effective November 13, 2026\./i);
  assert.match(html, /href="\/legal\/history\/"[^>]*>\s*Prior policy versions/i);
  assert.match(html, /href="mailto:legal@hypertext\.studio"/);
  assert.match(html, /<a href="https:\/\/hypertext\.studio">Hypertext Studio<\/a>/);
  assert.match(html, /<h2[^>]*>Governing law<\/h2>/);
  assert.match(html, /If you used Docket before October 14, 2026/);
  assert.match(html, /prior terms apply until then/);
  assert.match(html, /when you create an account or use the service/);
  assert.match(html, /at least 30 days(&#39;|') notice before future material changes apply/);
  assert.match(html, /law or urgent security needs require an earlier change/);
  assert.match(html, /do not take away rights or remedies for earlier events/);
});

await test('privacy policy preserves contacts, hosted processing disclosures, retention rules, and AI terms', () => {
  const html = readPage('privacy/index.html');
  assert.match(html, /Published and effective January 2, 2027\./);
  assert.match(html, /We delete the raw events Slack\s+sends us after 30 days\./);
  assert.match(
    html,
    /file or video from Figma, Google, Loom, or YouTube, that service receives your IP address/,
  );
  assert.match(html, /href="mailto:contact@clearthedocket\.com"/);
  assert.match(html, /href="mailto:support@clearthedocket\.com"/);
  assert.match(html, /href="mailto:legal@hypertext\.studio"/);
  assert.match(html, /<a href="https:\/\/hypertext\.studio">Hypertext Studio<\/a>/);
  assert.match(html, /href="\/legal\/history\/"[^>]*>\s*Prior policy versions/i);
  assert.match(html, /<h2[^>]*>Local and hosted processing<\/h2>/);
  assert.match(html, /<h2[^>]*>Recipients and AI<\/h2>/);
  assert.match(html, /six hours of recent database history/);
  assert.match(html, /14-day account recovery period/);
  assert.match(html, /separate copies that do not expire automatically/);
  assert.match(html, /until manually removed/);
  assert.match(html, /does not automatically remove it from those copies/);
  assert.match(html, /review these separate copies and remove matching information/);
  assert.match(html, /unless the law allows or requires us to keep it/);
  assert.doesNotMatch(html, /<p>[^<]*\b(?:branch|staging|preview|environment)\b/i);
  assert.match(html, /Hosted Athena currently uses Google Vertex AI/);
  assert.match(html, /requests and context go to that service and the providers it uses/);
  assert.match(
    html,
    /href="https:\/\/cloud\.google\.com\/vertex-ai\/generative-ai\/docs\/data-governance"/,
  );
  assert.match(html, /Google processes hosted Athena requests/);
  assert.match(
    html,
    /may retain requests and responses for service operation and abuse prevention/,
  );
  assert.match(html, /People and agents can see shared work/);
  assert.match(
    html,
    /does not give them access to all your personal records or your personal Athena conversations/,
  );
  assert.match(html, /only active owner of an organization with other members/);
});

await test('policy history links to complete dated archives and retains original dates', () => {
  const historyHtml = readPage('legal/history/index.html');
  assert.match(
    historyHtml,
    /href="\/legal\/history\/terms-2026-08-28\/"[^>]*>\s*Terms effective August 28, 2026/,
  );
  assert.match(
    historyHtml,
    /href="\/legal\/history\/privacy-2026-09-08\/"[^>]*>\s*Privacy policy effective September 8, 2026/,
  );
  assert.match(
    historyHtml,
    /href="\/legal\/history\/privacy-2026-10-14\/"[^>]*>\s*Privacy policy effective October 14, 2026/,
  );
  assert.match(
    historyHtml,
    /href="\/legal\/history\/privacy-2027-01-01\/"[^>]*>\s*Privacy policy effective January 1, 2027/,
  );

  const termsArchive = readPage('legal/history/terms-2026-08-28/index.html');
  assert.match(termsArchive, /Effective August 28, 2026/);
  assert.match(termsArchive, /This version is no longer current\./);
  assert.match(termsArchive, /aria-label="Policy versions"/);
  assert.match(termsArchive, /href="\/legal\/history\/"[^>]*>\s*See history/);
  assert.match(termsArchive, /href="\/terms\/"[^>]*>\s*Current terms/);
  assert.match(termsArchive, /secure, support, and improve the service/);
  assert.match(termsArchive, /<a href="https:\/\/hypertext\.studio">Hypertext Studio<\/a>/);

  const privacyArchive = readPage('legal/history/privacy-2026-09-08/index.html');
  assert.match(privacyArchive, /Effective September 8, 2026/);
  assert.match(privacyArchive, /This version is no longer current\./);
  assert.match(privacyArchive, /aria-label="Policy versions"/);
  assert.match(privacyArchive, /href="\/legal\/history\/"[^>]*>\s*See history/);
  assert.match(privacyArchive, /href="\/privacy\/"[^>]*>\s*Current privacy policy/);
  assert.match(privacyArchive, /<h2[^>]*>Google user data<\/h2>/);

  const octoberArchive = readPage('legal/history/privacy-2026-10-14/index.html');
  assert.match(octoberArchive, /Published and effective October 14, 2026\./);
  assert.match(octoberArchive, /This version is no longer current\./);
  assert.match(octoberArchive, /href="\/privacy\/"[^>]*>\s*Current privacy policy/);
  assert.doesNotMatch(octoberArchive, /receives your IP address/);
  assert.match(privacyArchive, /<a href="https:\/\/hypertext\.studio">Hypertext Studio<\/a>/);

  const januaryArchive = readPage('legal/history/privacy-2027-01-01/index.html');
  assert.match(januaryArchive, /Published and effective January 1, 2027\./);
  assert.match(januaryArchive, /This version is no longer current\./);
  assert.doesNotMatch(januaryArchive, /Slack/);
});

await test('about page routes inquiries, product help, and privacy requests to separate mailboxes', () => {
  const html = readPage('about/index.html');
  assert.match(html, /href="mailto:contact@clearthedocket\.com"/);
  assert.match(html, /href="mailto:support@clearthedocket\.com"/);
  assert.match(html, /href="mailto:legal@hypertext\.studio"/);
  assert.match(html, /<a href="https:\/\/hypertext\.studio">Hypertext Studio<\/a>/);
});
