/**
 * Show the work graph's card in a stand-in for an assistant, use it, and take pictures of it.
 *
 * @remarks
 * `CAPTURE_DIR=<folder> pnpm --filter @docket/api work-graph:verify`. The card is the document the
 * API serves, and every tool call is answered by the API's own code from a file of work, so nothing
 * here can pass while the real card is broken. Set `GRAPH_FILE` to a saved response of
 * `GET /v1/orgs/:orgId/work-graph` to see other work, `GRAPH_NAMES` to a file with its people, teams
 * and labels, and `GRAPH_ABOUT` to ask for something in it.
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WorkGraphOut } from '@docket/work/work-graph-contract';
import { WORK_GRAPH_META_KEY } from '@docket/work-graph/card-data';
import type { WorkGraphNames } from '@docket/work-graph/catalog';
import { GRAPH } from '@docket/work-graph/testing';
import { chromium, type FrameLocator, type Page } from '@playwright/test';

import { WORK_GRAPH_HTML } from '../../src/mcp/apps/work-graph';
import { WorkGraphRequest } from '../../src/work-graph/contract';
import { respond } from '../../src/work-graph/respond';
import { findSubject } from '../../src/work-graph/subject';

const folder = process.env['CAPTURE_DIR'];
assert(folder, 'Set CAPTURE_DIR to the folder for the pictures.');
mkdirSync(folder, { recursive: true });

const file = process.env['GRAPH_FILE'];
const about = process.env['GRAPH_ABOUT'] ?? 'Launch';
const graph = file ? WorkGraphOut.parse(JSON.parse(readFileSync(file, 'utf8'))) : GRAPH;
const namesFile = process.env['GRAPH_NAMES'];
const names = namesFile
  ? (JSON.parse(readFileSync(namesFile, 'utf8')) as WorkGraphNames)
  : { people: [], teams: [], labels: [] };
const workspace = { orgId: 'org_demo', name: 'Demo', actorId: 'nobody', graph };

function callTool(args: unknown) {
  const request = WorkGraphRequest.parse(args);
  const found = findSubject(graph, request);
  if (found === null) return { isError: true, content: [] };
  const response = respond(workspace, found, names, request);
  if ('problem' in response) return { isError: true, content: [] };
  return {
    content: [],
    structuredContent: response.answer,
    _meta: { [WORK_GRAPH_META_KEY]: response.card },
  };
}

/** The page around the card: it does what the MCP Apps specification asks of an assistant. */
const hostPage = (dark: boolean) => `<!doctype html><meta charset="utf-8"><style>
html { color-scheme: ${dark ? 'dark' : 'light'}; }
body { margin: 0; font: 15px/1.5 system-ui; background: ${dark ? '#1c1c20' : '#fff'}; color: ${dark ? '#f2f2f4' : '#18181b'}; }
main { max-width: 800px; margin: 0 auto; padding: 16px; box-sizing: border-box; }
.ask { width: fit-content; margin: 0 0 16px auto; padding: 8px 16px; border-radius: 20px; background: ${dark ? '#303038' : '#eef0f4'}; }
iframe { display: block; width: 100%; height: 200px; border: 1px solid ${dark ? '#3a3a42' : '#dcdce2'}; border-radius: 12px; box-sizing: border-box; }
.full main { max-width: none; padding: 0; } .full .ask { display: none; }
.full iframe { height: 100vh !important; border: 0; border-radius: 0; }
</style><main><div class="ask">Show me the remaining work for ${about}</div><iframe sandbox="allow-scripts"></iframe></main>`;

/** The assistant's side of the conversation with the card, as plain JavaScript for the page. */
const HOST_SCRIPT = String.raw`
const { html, first, input, theme } = window.start;
const frame = document.querySelector('iframe');
const post = (message) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*');
const answers = {
  'ui/initialize': () => ({
    protocolVersion: '2026-01-26',
    hostContext: { theme, availableDisplayModes: ['inline', 'fullscreen'], locale: 'en-US' },
  }),
  'ui/request-display-mode': ({ mode }) => {
    document.body.classList.toggle('full', mode === 'fullscreen');
    return { mode };
  },
  'tools/call': (params) => window.answerTool(params.arguments),
};
window.addEventListener('message', async ({ data: { id, method, params } }) => {
  if (method === 'ui/notifications/size-changed') frame.style.height = params.height + 2 + 'px';
  if (method === 'ui/notifications/initialized') {
    post({ method: 'ui/notifications/tool-input', params: { arguments: input } });
    post({ method: 'ui/notifications/tool-result', params: first });
  }
  if (id === undefined) return;
  post({ id, result: (await answers[method]?.(params)) ?? {} });
});
frame.srcdoc = html;
`;

async function openCard(page: Page, input: unknown, dark: boolean): Promise<FrameLocator> {
  await page.exposeFunction('answerTool', callTool);
  await page.setContent(hostPage(dark));
  const theme = dark ? 'dark' : 'light';
  const start = JSON.stringify({ html: WORK_GRAPH_HTML, first: callTool(input), input, theme });
  await page.evaluate(`window.start = ${start}; (() => {${HOST_SCRIPT}})()`);
  const card = page.frameLocator('iframe');
  await card.locator('.wg-map, .wg-column').first().waitFor();
  await page.waitForTimeout(700);
  return card;
}

const browser = await chromium.launch();
const problems: string[] = [];

/** Runs inside the card. It is text because this project's types do not include a page's. */
const CHECK_SCRIPT = `({
  wide: document.documentElement.scrollWidth - window.innerWidth,
  small: [...document.body.querySelectorAll('*')]
    .filter((node) =>
      [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim()) &&
      node.checkVisibility() && parseFloat(getComputedStyle(node).fontSize) < 13)
    .map((node) => node.textContent),
})`;

/** Fail when anything is cut off at the side or any text is too small to read. */
async function checkCard(card: FrameLocator, name: string): Promise<void> {
  const page = await card.locator('body').elementHandle();
  const frame = await page.ownerFrame();
  if (frame == null) throw new Error(`${name} has no card to check.`);
  const found = await frame.evaluate<{ wide: number; small: string[] }>(CHECK_SCRIPT);
  if (found.wide > 0) problems.push(`${name} is ${String(found.wide)} px too wide`);
  if (found.small.length > 0) problems.push(`${name} has small text: ${found.small.join(', ')}`);
}

interface Scene {
  readonly name: string;
  readonly size: readonly [number, number];
  readonly dark?: boolean;
  readonly args?: object;
  readonly steps?: (card: FrameLocator, page: Page) => Promise<unknown>;
}

/** Click an item the way a person does. Its words let the click through to the map behind them. */
async function pick(card: FrameLocator, kind: '.wg-box' | '.wg-task', index: number) {
  const box = await card.locator(kind).nth(index).boundingBox();
  if (box === null) throw new Error(`There is no ${kind} to click.`);
  await card
    .owner()
    .page()
    .mouse.click(box.x + 24, box.y + 12);
}

const fullscreen = (card: FrameLocator) => card.getByLabel('Open full screen').click();

const scenes: readonly Scene[] = [
  { name: 'wide', size: [900, 800] },
  { name: 'wide-dark', size: [900, 800], dark: true },
  {
    name: 'wide-selected',
    size: [900, 1100],
    steps: (card) => pick(card, '.wg-box', 0),
  },
  { name: 'full', size: [1440, 900], steps: fullscreen },
  {
    name: 'full-task',
    size: [1440, 900],
    steps: async (card, page) => {
      await fullscreen(card);
      await page.waitForTimeout(700);
      await pick(card, '.wg-box', 0);
      await page.waitForTimeout(900);
      await pick(card, '.wg-task', 0);
      await page.waitForTimeout(900);
      await pick(card, '.wg-task', 0);
    },
  },
  {
    name: 'full-filter',
    size: [1440, 900],
    steps: async (card) => {
      await fullscreen(card);
      await card.getByRole('button', { name: 'Filter', exact: true }).click();
    },
  },
  {
    name: 'full-grouped-selected',
    size: [1440, 900],
    steps: async (card) => {
      await fullscreen(card);
      await card.getByRole('button', { name: 'Group by' }).click();
      await card.getByRole('group', { name: 'Group by' }).getByText('Status').click();
      const task = card.locator('.wg-label').nth(1);
      await task.focus();
      await task.press('Enter');
    },
  },
  { name: 'phone', size: [412, 915] },
  {
    name: 'phone-inside',
    size: [412, 915],
    steps: (card) => card.locator('.wg-row').first().click(),
  },
  {
    name: 'phone-full',
    size: [412, 915],
    steps: async (card) => {
      await fullscreen(card);
      await card.getByRole('group', { name: 'Zoom to' }).getByText('Tasks').click();
    },
  },
  {
    name: 'phone-task',
    size: [412, 915],
    steps: async (card) => {
      await card.getByRole('group', { name: 'Zoom to' }).getByText('Tasks').click();
      await card.locator('.wg-row').nth(1).click();
    },
  },
];

const only = process.argv.slice(2);
for (const { name, size, dark = false, args, steps } of scenes) {
  if (only.length > 0 && !only.includes(name)) continue;
  const [width, height] = size;
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
  page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`${name}: ${message.text()}`);
  });
  const card = await openCard(page, { about, ...args }, dark);
  await steps?.(card, page);
  await page.waitForTimeout(700);
  await checkCard(card, name);
  await page.screenshot({ path: join(folder, `${name}.png`) });
  await page.close();
}
await browser.close();
assert.deepEqual(problems, []);
