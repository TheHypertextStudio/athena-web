import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  bundleWorkGraphCard,
  CARD_PATH,
  renderCardModule,
} from '../../scripts/work-graph-card-policy';

describe('the work graph card', () => {
  it('matches its source, or `pnpm --filter @docket/api work-graph:generate` has to be run', async () => {
    const committed = await readFile(CARD_PATH, 'utf8');
    // A plain comparison, because a printed difference would be 150 KB long.
    expect(committed === renderCardModule(await bundleWorkGraphCard())).toBe(true);
  });

  it('cannot end the script it is put in', async () => {
    expect(await bundleWorkGraphCard()).not.toMatch(/<\/script/i);
  });
});
