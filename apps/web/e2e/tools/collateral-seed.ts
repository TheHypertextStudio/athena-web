/**
 * `pnpm --filter @docket/web exec tsx e2e/tools/collateral-seed.ts --session=<storageState.json>` —
 * fill a fresh throwaway account with the fictional Northline workspace that marketing captures
 * show.
 *
 * @remarks
 * Captures render the real app with the browser clock fixed at 2026-01-06 09:41 in
 * America/Los_Angeles, a Tuesday. Every date below is therefore written relative to that day and
 * not to the server's clock, so due dates, project windows, and the daily plan read as current in
 * the capture. The workspace is a small product team's real quarter: ten projects across three
 * programs with colored labels, icons, and milestones, an outcome plan over four of them, a full
 * day planned for Jordan, and Athena part way through work on the CSV export brief.
 *
 * The server stamps creation and update times, activity, and plan confirmations with the real time
 * of the seed, and nothing in the public API can move them. The last step therefore calls the
 * local-only `/internal/demo/orgs/:orgId/backdate` route, which maps every stamp written since the
 * workspace was created onto the four weeks before the capture morning, in their original order.
 * Athena's session is staged just before that through the local-only
 * `/internal/demo/orgs/:orgId/athena-work` route, because locally Athena finishes inside the
 * request that starts it and no public route can leave it working. The API registers both routes
 * only when `APP_MODE` is `local` or `test`.
 *
 * Two briefs carry acceptance-criteria checklists in fixed states, so captures never click a
 * checkbox: the CSV export's is half done (three of six), and the launch announcement's is open.
 *
 * The script writes only through the authenticated HTTP API, as
 * `docs/engineering/ui-verification.md` ("Seeding data") describes: the session cookie from the
 * Playwright storage state that {@link file://./dev-session.ts} wrote, and the web origin as the
 * `origin` header. The outcome plan is built and confirmed through the planning canvas's own API
 * (`/v1/me/plans`), so the plan page shows confirmed nodes rather than a canvas assembled behind
 * its back. Colleagues are accountless workspace people, which the roster, assignee pickers, and
 * lead fields treat exactly like members with an account.
 *
 * It runs once per fresh account and refuses to run when the account already belongs to a
 * workspace named Northline. It also refuses any non-local origin, because it activates the paid
 * plan through the local billing webhook and rewrites history through the local demo route.
 *
 * Usage (from `apps/web`, with the dev stack's environment):
 *   APP_URL=... API_URL=... tsx e2e/tools/collateral-seed.ts --session=playwright/.auth/x.json
 *
 * Prints the ids the captures need as one JSON object and writes the same object to
 * `<session>.collateral.json`: `orgId`, `planId`, `initiativeId`, `taskId` (the half-done CSV
 * export brief), `openTaskId` (the open launch announcement brief), `athenaSessionId`,
 * `taskIds`, `projectIds`, and `hubDate`. Captures read it as path values for `collateral/matrix.json`.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { seedNorthline } from './northline/seed';

async function main(): Promise<void> {
  const session = process.argv
    .slice(2)
    .map((arg) => /^--session=(.+)$/.exec(arg)?.[1])
    .find((value) => value !== undefined);
  if (!session) throw new Error('Pass --session=<storageState.json> from dev-session.ts.');
  const statePath = resolve(session);
  const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
    cookies: { name: string; value: string }[];
  };
  const meta = JSON.parse(readFileSync(`${statePath}.meta.json`, 'utf8')) as { baseURL: string };
  const webOrigin = process.env['APP_URL'] ?? meta.baseURL;
  const apiOrigin = process.env['API_URL'];
  if (!apiOrigin) throw new Error('Set API_URL to the dev stack API origin.');
  const cookie = state.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

  const result = await seedNorthline({ webOrigin, apiOrigin, cookie });
  writeFileSync(`${statePath}.collateral.json`, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
}

main().catch((error: unknown) => {
  console.error('[collateral-seed] failed:', error);
  process.exit(1);
});
