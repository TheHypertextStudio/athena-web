import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  escapeHtml,
  isAutomatedAgent,
  parseCookie,
  pickVariant,
  renderHeadlineHtml,
  resolveAssignment,
} from '../src/experiments/assign.ts';
import type { HeadlineExperiment } from '../src/experiments/types.ts';
import {
  createMarketingExperimentWorker,
  type AnalyticsEngineDataPoint,
  type HtmlRewriterConstructor,
  type HtmlRewriterElement,
  type HtmlRewriterHandler,
} from '../src/experiments/worker.ts';

const EXPERIMENT: HeadlineExperiment = {
  id: 'hero-title',
  cookieName: 'docket_exp_hero',
  queryParam: 'utm_content',
  targetId: 'hero-title',
  defaultVariantId: 'every-kind',
  variants: [
    {
      id: 'every-kind',
      lines: ['One platform for', 'every kind of work.'],
      title: 'Docket — One platform for every kind of work',
    },
    {
      id: 'harness',
      lines: ['A harness for', 'your entire company.'],
      title: 'Docket — A harness for your entire company',
    },
    {
      id: 'all-work',
      lines: ['The platform for', 'all your work.'],
      title: 'Docket — The platform for all your work',
    },
    {
      id: 'operating-system',
      lines: ['Your operating system', 'for ambitious work.'],
      title: 'Docket — Your operating system for ambitious work',
    },
    {
      id: 'whole-company',
      lines: ['Plan your whole company,', 'down to the day.'],
      title: 'Docket — Plan your whole company, down to the day',
    },
  ],
};

function createStubRewriter(): {
  Rewriter: HtmlRewriterConstructor;
  calls: { selector: string; attrs: Record<string, string>; content: string | null }[];
} {
  const calls: { selector: string; attrs: Record<string, string>; content: string | null }[] = [];
  class StubRewriter {
    private readonly handlers: { selector: string; handler: HtmlRewriterHandler }[] = [];
    on(selector: string, handler: HtmlRewriterHandler) {
      this.handlers.push({ selector, handler });
      return this;
    }
    transform(response: Response): Response {
      for (const { selector, handler } of this.handlers) {
        const record: { selector: string; attrs: Record<string, string>; content: string | null } =
          {
            selector,
            attrs: {},
            content: null,
          };
        const el: HtmlRewriterElement = {
          setAttribute(name, value) {
            record.attrs[name] = value;
            return el;
          },
          setInnerContent(content) {
            record.content = content;
            return el;
          },
        };
        handler.element(el);
        calls.push(record);
      }
      return response;
    }
  }
  return { Rewriter: StubRewriter, calls };
}

function createMockCtx() {
  const tasks: Promise<unknown>[] = [];
  return {
    tasks,
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        tasks.push(promise);
      },
    },
  };
}

await test('assignment distributes uniformly, respects cookies, overrides, and excludes bots', () => {
  const picked = [0, 0.21, 0.41, 0.61, 0.99].map(
    (fraction) => pickVariant(EXPERIMENT.variants, fraction).id,
  );
  assert.deepEqual(picked, [
    'every-kind',
    'harness',
    'all-work',
    'operating-system',
    'whole-company',
  ]);

  assert.equal(parseCookie('foo=bar; docket_exp_hero=harness', 'docket_exp_hero'), 'harness');
  assert.equal(parseCookie('foo=bar', 'docket_exp_hero'), null);

  const utmOverride = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_content=whole-company'),
  );
  assert.equal(utmOverride.variant.id, 'whole-company');
  assert.equal(utmOverride.source, 'utm');
  assert.equal(utmOverride.isNew, true);
  assert.equal(utmOverride.shouldLog, true);
  assert.equal(utmOverride.setCookie, true);

  const botWithUtm = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_content=whole-company', {
      headers: { 'user-agent': 'Mozilla/5.0 Googlebot/2.1' },
    }),
  );
  assert.equal(botWithUtm.variant.id, 'every-kind');
  assert.equal(botWithUtm.source, 'bot');
  assert.equal(botWithUtm.shouldLog, false);
  assert.equal(botWithUtm.setCookie, false);

  const customVariantIgnored = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?variant=whole-company'),
    0.05,
  );
  assert.equal(customVariantIgnored.variant.id, 'every-kind');
  assert.equal(customVariantIgnored.source, 'assigned');

  const bot = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/', {
      headers: { 'user-agent': 'Mozilla/5.0 Googlebot/2.1' },
    }),
  );
  assert.equal(bot.variant.id, 'every-kind');
  assert.equal(bot.source, 'bot');
  assert.equal(bot.shouldLog, false);
  assert.equal(bot.setCookie, false);
  assert.equal(isAutomatedAgent('Mozilla/5.0', new Headers({ 'sec-purpose': 'prefetch' })), true);

  const sticky = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/', {
      headers: { cookie: 'docket_exp_hero=operating-system' },
    }),
  );
  assert.equal(sticky.variant.id, 'operating-system');
  assert.equal(sticky.source, 'cookie');
  assert.equal(sticky.isNew, false);
  assert.equal(sticky.shouldLog, true);
  assert.equal(sticky.setCookie, false);

  const fresh = resolveAssignment(EXPERIMENT, new Request('https://clearthedocket.com/'), 0.45);
  assert.equal(fresh.variant.id, 'all-work');
  assert.equal(fresh.source, 'assigned');
  assert.equal(fresh.isNew, true);
  assert.equal(fresh.shouldLog, true);
  assert.equal(fresh.setCookie, true);
});

await test('headline HTML rendering escapes special characters', () => {
  assert.equal(escapeHtml('<Plan & "Ship">'), '&lt;Plan &amp; &quot;Ship&quot;&gt;');
  assert.equal(renderHeadlineHtml(['Line <1>', 'Line & 2']), 'Line &lt;1&gt; <br /> Line &amp; 2');
});

await test('worker rewrites homepage HTML, sets sticky cookie, and logs impressions', async () => {
  const { Rewriter, calls } = createStubRewriter();
  const points: AnalyticsEngineDataPoint[] = [];
  const worker = createMarketingExperimentWorker({
    experiments: [EXPERIMENT],
    htmlRewriter: Rewriter,
  });
  const env = {
    ASSETS: {
      async fetch() {
        return new Response('<html><title>Old</title><h1 id="hero-title">Old</h1></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
    EXP_ANALYTICS: {
      writeDataPoint(dp: AnalyticsEngineDataPoint) {
        points.push(dp);
      },
    },
  };

  const first = createMockCtx();
  const response = await worker.fetch(
    new Request('https://docket-site.example/', {
      headers: { 'user-agent': 'Mozilla/5.0 Macintosh' },
    }),
    env,
    first.ctx,
  );
  await Promise.all(first.tasks);

  assert.equal(response.status, 200);
  assert.match(response.headers.get('vary') ?? '', /Cookie/);
  assert.match(response.headers.get('set-cookie') ?? '', /docket_exp_hero=/);
  assert.match(response.headers.get('cache-control') ?? '', /private, no-store/);
  assert.match(response.headers.get('x-docket-experiment') ?? '', /^hero-title:.+:assigned$/);
  assert.equal(points.length, 1);
  assert.equal(points[0]?.blobs?.[2], 'impression');
  assert.equal(points[0]?.doubles?.[1], 1);
  assert.ok(calls.some((call) => call.selector === '#hero-title'));
  assert.ok(calls.some((call) => call.selector === 'title'));

  // Matching utm_content sets the sticky cookie and logs an impression.
  points.length = 0;
  const utmCtx = createMockCtx();
  const utmRes = await worker.fetch(
    new Request('https://docket-site.example/?utm_content=harness', {
      headers: { 'user-agent': 'Mozilla/5.0 Macintosh' },
    }),
    env,
    utmCtx.ctx,
  );
  await Promise.all(utmCtx.tasks);
  assert.match(utmRes.headers.get('set-cookie') ?? '', /docket_exp_hero=harness/);
  assert.equal(utmRes.headers.get('x-docket-experiment'), 'hero-title:harness:utm');
  assert.equal(points.length, 1);

  // Automated crawlers never get cookies or log impressions even with utm_content.
  points.length = 0;
  const botCtx = createMockCtx();
  const botRes = await worker.fetch(
    new Request('https://docket-site.example/?utm_content=harness', {
      headers: { 'user-agent': 'Mozilla/5.0 Googlebot/2.1' },
    }),
    env,
    botCtx.ctx,
  );
  await Promise.all(botCtx.tasks);
  assert.equal(botRes.headers.get('set-cookie'), null);
  assert.equal(botRes.headers.get('x-docket-experiment'), 'hero-title:every-kind:bot');
  assert.equal(points.length, 0);
});

await test('worker validates and logs /api/exp beacons cleanly', async () => {
  const points: AnalyticsEngineDataPoint[] = [];
  const worker = createMarketingExperimentWorker({ experiments: [EXPERIMENT] });
  const env = {
    ASSETS: {
      async fetch() {
        return new Response('ok');
      },
    },
    EXP_ANALYTICS: {
      writeDataPoint(dp: AnalyticsEngineDataPoint) {
        points.push(dp);
      },
    },
  };

  const okCtx = createMockCtx();
  const okRes = await worker.fetch(
    new Request('https://docket-site.example/api/exp', {
      method: 'POST',
      headers: {
        origin: 'https://docket-site.example',
        'content-type': 'application/json',
        'user-agent': 'Mozilla/5.0 Macintosh',
      },
      body: JSON.stringify({
        experiment: 'hero-title',
        variant: 'whole-company',
        event: 'cta_click',
        target: 'hero-start',
        path: '/',
      }),
    }),
    env,
    okCtx.ctx,
  );
  await Promise.all(okCtx.tasks);
  assert.equal(okRes.status, 204);
  assert.equal(points.length, 1);
  assert.deepEqual(points[0]?.blobs?.slice(0, 5), [
    'hero-title',
    'whole-company',
    'cta_click',
    'hero-start',
    '/',
  ]);

  const crossCtx = createMockCtx();
  const crossRes = await worker.fetch(
    new Request('https://docket-site.example/api/exp', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      body: '{}',
    }),
    env,
    crossCtx.ctx,
  );
  assert.equal(crossRes.status, 403);

  const badCtx = createMockCtx();
  const badRes = await worker.fetch(
    new Request('https://docket-site.example/api/exp', {
      method: 'POST',
      body: JSON.stringify({
        experiment: 'hero-title',
        variant: 'unknown',
        event: 'cta_click',
        target: 'hero-start',
        path: '/',
      }),
    }),
    env,
    badCtx.ctx,
  );
  assert.equal(badRes.status, 400);

  const botCtx = createMockCtx();
  const botRes = await worker.fetch(
    new Request('https://docket-site.example/api/exp', {
      method: 'POST',
      headers: { 'user-agent': 'curl/8.7.1' },
      body: JSON.stringify({
        experiment: 'hero-title',
        variant: 'harness',
        event: 'cta_click',
        target: 'hero-start',
        path: '/',
      }),
    }),
    env,
    botCtx.ctx,
  );
  await Promise.all(botCtx.tasks);
  assert.equal(botRes.status, 204);
  assert.equal(points.length, 1);
});
