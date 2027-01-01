/** `pnpm --filter @docket/api work-graph:generate`: write the work graph's card for the API. */
import { writeFileSync } from 'node:fs';

import { bundleWorkGraphCard, CARD_PATH, renderCardModule } from './work-graph-card-policy';

const script = await bundleWorkGraphCard();
writeFileSync(CARD_PATH, renderCardModule(script), 'utf8');
process.stdout.write(
  `src/mcp/apps/work-graph-card.generated.ts, ${String(Math.round(script.length / 1024))} KB\n`,
);
