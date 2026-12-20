import type { HeadlineExperiment } from '@docket/marketing-sites/experiments';

/** Active homepage headline A/B test served at the Cloudflare edge via HTMLRewriter. */
export const HERO_TITLE_EXPERIMENT: HeadlineExperiment = {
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
