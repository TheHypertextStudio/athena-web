/**
 * `pnpm --filter @docket/api skills:generate` — write `src/mcp/skill-catalog.generated.ts` from
 * `plugins/docket/skills`.
 *
 * @remarks
 * The rules live in {@link file://./skill-catalog-policy.ts}, shared with
 * `tests/mcp/skill-catalog.test.ts`, which fails when the committed module disagrees with the
 * plugin. The output is committed because `tsc`, ESLint and the Workers bundle all read it.
 */
import { writeFileSync } from 'node:fs';

import {
  GENERATED_PATH,
  buildSkillCatalog,
  readPluginFiles,
  renderSkillCatalogModule,
} from './skill-catalog-policy';

const catalog = buildSkillCatalog(readPluginFiles());
writeFileSync(GENERATED_PATH, renderSkillCatalogModule(catalog), 'utf8');
process.stdout.write(
  `src/mcp/skill-catalog.generated.ts — ${String(catalog.skills.length)} skills, ${String(catalog.files.length)} linked files\n`,
);
