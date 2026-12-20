import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  escapeHtml,
  findCampaign,
  isAutomatedAgent,
  parseCookie,
  pickVariant,
  renderHeadlineHtml,
  resolveAssignment,
  sanitizeUtmValue,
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
  campaignParam: 'utm_campaign',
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
  campaigns: [
    {
      id: 'students',
      lines: ['Plan your term,', 'down to today.'],
      lead: 'Balance classes, research, and side projects on one calendar grid, with 50% off Docket Pro for students.',
      secondaryCtaLabel: 'Docket for students',
      secondaryCtaHref: '/for/students/',
      title: 'Docket for Students — Plan your term, down to today',
      description: 'Balance classes, research, and side projects on one calendar grid.',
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

await test('assignment distributes uniformly, respects cookies, supports utm_content and utm_campaign, and never cloaks bots', () => {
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
  assert.equal(findCampaign(EXPERIMENT, 'STUDENTS')?.id, 'students');
  assert.equal(sanitizeUtmValue('  Reddit_Ads  '), 'reddit_ads');
  assert.equal(sanitizeUtmValue('bad value!'), null);

  const utmOverride = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_content=whole-company'),
  );
  assert.equal(utmOverride.variant.id, 'whole-company');
  assert.equal(utmOverride.source, 'utm');
  assert.equal(utmOverride.isNew, true);
  assert.equal(utmOverride.shouldLog, true);
  assert.equal(utmOverride.setCookie, true);

  // Bots receive the exact same content as humans; only cookie and analytics writes are suppressed.
  const botWithUtm = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_content=whole-company', {
      headers: { 'user-agent': 'Mozilla/5.0 Googlebot/2.1' },
    }),
  );
  assert.equal(botWithUtm.variant.id, 'whole-company');
  assert.equal(botWithUtm.source, 'utm');
  assert.equal(botWithUtm.shouldLog, false);
  assert.equal(botWithUtm.setCookie, false);
  assert.equal(isAutomatedAgent('Mozilla/5.0', new Headers({ 'sec-purpose': 'prefetch' })), true);

  const campaignOnly = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_campaign=students&utm_source=reddit'),
  );
  assert.equal(campaignOnly.source, 'campaign');
  assert.equal(campaignOnly.campaign?.id, 'students');
  assert.equal(campaignOnly.utmSource, 'reddit');
  assert.deepEqual(campaignOnly.headlineLines, ['Plan your term,', 'down to today.']);
  assert.equal(campaignOnly.setCookie, false);
  assert.equal(campaignOnly.shouldLog, true);

  const combined = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?utm_campaign=students&utm_content=harness'),
  );
  assert.equal(combined.source, 'utm');
  assert.equal(combined.variant.id, 'harness');
  assert.equal(combined.campaign?.id, 'students');
  assert.deepEqual(combined.headlineLines, ['A harness for', 'your entire company.']);

  const customVariantIgnored = resolveAssignment(
    EXPERIMENT,
    new Request('https://clearthedocket.com/?variant=whole-company'),
    0.05,
  );
  assert.equal(customVariantIgnored.variant.id, 'every-kind');
  assert.equal(customVariantIgnored.source, 'assigned');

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
});

await test('headline HTML rendering escapes special characters', () => {
  assert.equal(escapeHtml('<Plan & "Ship">'), '&lt;Plan &amp; &quot;Ship&quot;&gt;');
  assert.equal(renderHeadlineHtml(['Line <1>', 'Line & 2']), 'Line &lt;1&gt; <br /> Line &amp; 2');
});

await test('worker rewrites homepage HTML, campaign slots, and OG metadata consistently for humans and bots', async () => {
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

  const campaignCtx = createMockCtx();
  const campaignRes = await worker.fetch(
    new Request('https://docket-site.example/?utm_campaign=students&utm_source=reddit', {
      headers: { 'user-agent': 'Mozilla/5.0 Macintosh' },
    }),
    env,
    campaignCtx.ctx,
  );
  await Promise.all(campaignCtx.tasks);

  assert.equal(campaignRes.status, 200);
  assert.equal(campaignRes.headers.get('set-cookie'), null);
  assert.equal(
    campaignRes.headers.get('x-docket-experiment'),
    'hero-title:campaign-students:campaign',
  );
  assert.equal(points.length, 1);
  assert.equal(points[0]?.blobs?.[6], 'students');
  assert.equal(points[0]?.blobs?.[7], 'reddit');
  assert.ok(calls.some((call) => call.selector === '#hero-lead'));
  assert.ok(
    calls.some(
      (call) => call.selector === '#hero-secondary-cta' && call.attrs['href'] === '/for/students/',
    ),
  );
  assert.ok(calls.some((call) => call.selector === 'meta[property="og:title"]'));
  assert.ok(calls.some((call) => call.selector === 'meta[property="og:description"]'));

  // Crawler receives identical campaign content with zero cookie and zero analytics write.
  calls.length = 0;
  points.length = 0;
  const botCtx = createMockCtx();
  const botRes = await worker.fetch(
    new Request('https://docket-site.example/?utm_campaign=students&utm_source=reddit', {
      headers: { 'user-agent': 'Mozilla/5.0 Googlebot/2.1' },
    }),
    env,
    botCtx.ctx,
  );
  await Promise.all(botCtx.tasks);
  assert.equal(botRes.headers.get('set-cookie'), null);
  assert.equal(botRes.headers.get('x-docket-experiment'), 'hero-title:campaign-students:campaign');
  assert.equal(points.length, 0);
  assert.ok(calls.some((call) => call.selector === '#hero-lead'));
});

await test('worker validates and logs /api/exp beacons with campaign and utmSource', async () => {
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
        variant: 'campaign-students',
        event: 'cta_click',
        target: 'hero-campaign-students',
        path: '/',
        campaign: 'students',
        utmSource: 'reddit',
      }),
    }),
    env,
    okCtx.ctx,
  );
  await Promise.all(okCtx.tasks);
  assert.equal(okRes.status, 204);
  assert.equal(points.length, 1);
  assert.deepEqual(points[0]?.blobs?.slice(0, 8), [
    'hero-title',
    'campaign-students',
    'cta_click',
    'hero-campaign-students',
    '/',
    'unknown',
    'students',
    'reddit',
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
});
