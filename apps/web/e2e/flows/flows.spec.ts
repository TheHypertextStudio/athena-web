import { flowNames, readFlow } from './flow';
import { test } from './northline';
import { playFlow } from './player';

test.describe('flows', () => {
  for (const name of flowNames()) {
    test(name, async ({ northline }) => {
      await playFlow(northline.page, readFlow(name), northline.ids);
    });
  }
});
