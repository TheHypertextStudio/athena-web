import { sweepMailAttachmentBlobs } from '../services/athena-mail/attachments';
import { sweepMailIngress } from '../services/athena-mail/ingress';
import { prepareMailReplies, sweepMailOutbox } from '../services/athena-mail/outbox';
import { sweepAthenaDispatches } from '../agent/async-runner';
import { sweepNotificationTriage } from '../services/device-notifications/triage-dispatch';
/**
 * `@docket/api` — the lifecycle-sweep cron handler (mounted OUTSIDE the RPC `AppType`).
 *
 * @remarks
 * `POST /internal/cron/lifecycle-sweep` retains its authenticated compatibility path while billing
 * deletion is disabled. Account deletion has a separate confirmed sweep. It is guarded by a shared
 * `CRON_SECRET` bearer (matching the platform scheduler's `Authorization: Bearer …`
 * or an `x-cron-secret` header); a missing/incorrect secret 401s. Non-RPC, so it
 * lives in `server.ts` alongside `/api/auth` rather than the typed app. `now` is read
 * at request time, never at module scope, and the sweep is safe to retry.
 */
import { createGoogleDirectory, sweepOAuthLifecycle, syncAllStaff } from '@docket/auth';
import { db } from '@docket/db';
import { Hono } from 'hono';

import { sweepAccountDeletions } from '../account/lifecycle';
import { sweepAccountExports } from '../account/export';
import { env } from '../env';
import { sweepEmailSuggestions } from '../lib/email-to-task/sweep';
import { sweepNotionMirror } from './notion-mirror-reconcile';
import { sweepEmailSuggestionLifecycle } from '../lib/email-to-task/lifecycle';
import { sweepCalendarSync } from './calendar-sync-sweep';
import { sweepConnectorSync } from './integration-sync';
import { sweepDayCadence } from './day-cadence-sweep';
import { sweepDirectivePosture } from './directive-sweep';
import { sweepInboundEvents } from './event-sync';
import { sweepActivitySources } from '../lib/activity/sweep';
import { sweepDailyDigests } from './daily-digest';
import { sweepLinearAgentSessions } from './linear-agent-sweep';
import { getContainer } from '../container';
import { sweepLegacyMentions } from '../content/legacy-mention-sweep';
import {
  processAttachmentBlobCleanup,
  sweepExpiredDeliverableDrafts,
  sweepExpiredDeliverableUploadSessions,
} from '../content/deliverables';
import { sweepExpiredMcpContentReceipts } from '../mcp/content-receipts';
import { sweepResourceUnfurls } from '../content/unfurl-sweep';
import { sweepExpiredUploads } from '../content/upload-cleanup';
import { sweepAbandonedResourceWrites } from '../content/resource-write-receipt';
import {
  createDrizzleDocumentImageCleanupStorage,
  sweepUnreferencedDocumentImages,
} from '../content/document-image-cleanup';
import { getDocumentImageReferenceReconciler } from '../content/document-image-reference-registry';
import { sweepNeedsYouHolds } from '../services/needs-you/holds';
import { deleteExpiredSlackEvents } from '../services/slack/event-retention';
import { processSearchIndexJobs } from '../search/process-jobs';
import { processObjectCommandEffectJobs } from '../lib/object-command-effects';
import { sweepAthenaAssignmentTriggers } from '../agent/assignments';
import { sweepLatticeDelegations } from '../agent/lattice-delegations';
import { routeLatticeWork } from '../agent/lattice-routing';
import { retireStaleProposals } from '../agent/proposal-retirement';
import { latticeDelegationDependencies } from '../agent/lattice-delegation-runtime';
import { reapIdleSessions } from '../mcp/session-registry';
import { runServiceProbes } from '../services/service-probes';
import { sweepElicitations } from '../services/elicitation-service';
import { sweepSessionContext } from '../services/session-context/cleanup';
import { sweepExpiredSessions } from './session-sweep';
import { skipIdleSweeps } from './sweep-gate-middleware';
import { sweepExpiredDeviceNotifications } from '../services/device-notifications/expiry';
import { sweepRecurrenceMaterialization } from '../lib/recurrence/sweep';
import { createGoogleWorkLocationTransport } from '../services/work-location/google-transport';
import { sweepWorkLocations } from '../services/work-location/sweep';
import { runScheduledBillingReconciliation } from '../services/scheduled-billing-reconciliation';
import { readLatticeServiceControls } from '../services/service-controls';
import { runUsageRollup } from '../services/usage-cost/rollup';

/** Extract the presented cron secret from `Authorization: Bearer …` or `x-cron-secret`. */
function presentedSecret(
  authorization: string | undefined,
  xCronSecret: string | undefined,
): string | undefined {
  if (xCronSecret) return xCronSecret;
  if (authorization?.startsWith('Bearer ')) return authorization.slice('Bearer '.length);
  return undefined;
}

/** Whether the request carries the correct cron secret. */
function authorized(c: { req: { header: (name: string) => string | undefined } }): boolean {
  const presented = presentedSecret(c.req.header('authorization'), c.req.header('x-cron-secret'));
  return Boolean(presented) && presented === env.CRON_SECRET;
}

/**
 * The cron app: secret-guarded, idempotent scheduled sweeps.
 *
 * @remarks
 * A call made while nothing needs sweeping answers without touching the database, so Postgres can
 * suspend. See `lib/sweep-gate.ts` for when a sweep is due.
 */
const cron = new Hono()
  .use('*', skipIdleSweeps(authorized))
  .post('/billing-reconciliation', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await runScheduledBillingReconciliation(
      db,
      () => getContainer().billing,
      getContainer().blob,
      new Date(),
      {
        mode: env.BILLING_RECONCILIATION_MODE,
        ...(env.STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT
          ? {
              singleSubscriptionRedirectVerifiedAt:
                env.STRIPE_SINGLE_SUBSCRIPTION_REDIRECT_VERIFIED_AT,
            }
          : {}),
      },
    );
    return c.json(result);
  })
  // Service health: probes every deployed service and dependency and writes one row each, whether
  // the check passed or failed. Uptime is a ratio, so a skipped failure would silently inflate it.
  .post('/service-probe', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const pass = await runServiceProbes();
    if (!pass.ran) return c.json({ swept: false, reason: pass.reason });
    return c.json({
      swept: true,
      checked: pass.results.length,
      down: pass.results.filter((result) => result.outcome === 'down').length,
      degraded: pass.results.filter((result) => result.outcome === 'degraded').length,
      pruned: pass.pruned,
    });
  })
  .post('/lifecycle-sweep', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date();
    // Suggestion expiry/retention rides the same daily tick (transient proposals, not records).
    const suggestions = await sweepEmailSuggestionLifecycle(now);
    const oauth = await sweepOAuthLifecycle(now);
    const expiredDeliverableDrafts = await sweepExpiredDeliverableDrafts(now);
    const attachmentBlobCleanup = await processAttachmentBlobCleanup(100);
    const deliverableUploadSessions = await sweepExpiredDeliverableUploadSessions(now);
    const expiredMcpContentReceipts = await sweepExpiredMcpContentReceipts(now);
    const staleNeedsYouHolds = await sweepNeedsYouHolds(now);
    const expiredSlackEvents = await deleteExpiredSlackEvents(now);
    return c.json({
      swept: false,
      reason: 'billing_data_deletion_disabled',
      toPendingDeletion: 0,
      toDeleted: 0,
      suggestions,
      oauth,
      expiredDeliverableDrafts,
      attachmentBlobCleanup,
      deliverableUploadSessions,
      expiredMcpContentReceipts,
      staleNeedsYouHolds,
      expiredSlackEvents,
    });
  })
  // Background connector mirroring: re-syncs every due `mirror` integration so connectors
  // stay current without a manual click. Idempotent + lease-guarded (see {@link runSync}), so
  // the platform scheduler can call it on a fixed cadence and a failed run records + notifies
  // rather than vanishing.
  .post('/sync-connectors', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date();
    const result = await sweepConnectorSync(now);
    // A separate purpose on the same tick: the Notion mirror pushes Docket's work OUT, which is
    // the opposite direction from the connector sweep above and runs on its own leased runs.
    // Reported separately so a failure in one is never hidden by the other's success.
    const notionMirror = await sweepNotionMirror(now);
    return c.json({ swept: true, ...result, notionMirror });
  })
  // Operator SSO reconciliation: re-read every group-managed operator's Google Workspace group
  // membership and revoke those whose membership has gone. This is what makes revocation real —
  // sessions last 30 days, so without this sweep removing someone from a group would not lock
  // them out of the console until their session happened to expire. Bounded (one row per
  // operator) and idempotent; a failed directory lookup leaves that row exactly as it was.
  .post('/staff-google-sync', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    if (!env.ADMIN_GOOGLE_SSO_ENABLED) {
      return c.json({ swept: false, reason: 'admin_google_sso_disabled' });
    }
    const result = await syncAllStaff(db, createGoogleDirectory(), {
      groupRoles: env.ADMIN_GOOGLE_GROUP_ROLES,
      workspaceDomain: env.GOOGLE_WORKSPACE_DOMAIN,
    });
    return c.json({ swept: true, ...result });
  })
  // Elicitation deadlines: nothing Athena asks may pend forever. A question whose raiser declared
  // a defensible default is answered by Athena with her reasoning recorded; every other overdue
  // question is parked with nothing mutated, and the person is told the work is waiting on them.
  // Idempotent: a settled question is never re-swept.
  .post('/elicitation-deadlines', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date();
    const result = await sweepElicitations(now);
    // Context handed to agent work is deleted within ten minutes of that work ending.
    const sessionContext = await sweepSessionContext(now);
    return c.json({ swept: true, ...result, sessionContext });
  })
  // Email-to-task ingest: pull threads from every opted-in Gmail integration and synthesize
  // task suggestions (funnel → synthesize → persist). Idempotent (one suggestion per thread).
  .post('/email-suggestions', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepEmailSuggestions(new Date());
    return c.json({ swept: true, ...result });
  })
  // Activity-feed drain: normalize received webhook events into canonical events and
  // fan them out to recipients. Idempotent + lease-guarded (see {@link sweepInboundEvents});
  // run on a tight cadence so captured activity surfaces quickly.
  .post('/process-events', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepInboundEvents(new Date());
    return c.json({ swept: true, ...result });
  })
  // Search-index drain: process durable projection jobs produced by entity writes, event-log
  // routing, backfills, and repairs. The worker claims pending rows with status transitions, so a
  // scheduler retry cannot double-apply a projection.
  .post('/search-index', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const objectCommands = await processObjectCommandEffectJobs({ limit: 50 });
    const result = await processSearchIndexJobs({ limit: 50 });
    return c.json({ swept: true, ...result, objectCommands });
  })
  // Resource-unfurl drain: resolve titles, icons, and previews for URLs someone referenced. Rows
  // are created `pending` by the mention reconciler so a description save never waits on a
  // third-party fetch; the lease lives on the row, so a scheduler retry re-claims rather than
  // duplicating.
  // One-way conversion of prose still holding the shortcode mention form an earlier
  // implementation stored. Idempotent and self-limiting: once no row matches, every tick is a
  // single indexed scan that finds nothing.
  .post('/legacy-mentions', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepLegacyMentions();
    return c.json({ swept: true, ...result });
  })
  .post('/unfurl-resources', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepResourceUnfurls(getContainer().unfurler, new Date());
    const abandonedWritesCleaned = await sweepAbandonedResourceWrites();
    await sweepExpiredUploads();
    const removedAttachmentsCleaned = await processAttachmentBlobCleanup(50);
    return c.json({ swept: true, ...result, abandonedWritesCleaned, removedAttachmentsCleaned });
  })
  // Abandoned document-image cleanup: consider only uploads older than seven days whose derived
  // projection is empty, then re-read authoritative prose before removing bytes. This daily pass
  // can repair a subscriber miss without turning it into data loss.
  .post('/document-image-cleanup', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepUnreferencedDocumentImages(
      createDrizzleDocumentImageCleanupStorage(),
      getDocumentImageReferenceReconciler(),
      getContainer().blob,
      new Date(),
    );
    return c.json({ swept: true, ...result });
  })
  // Daily-digest sweep: generate + email each opted-in user's end-of-day summary once their
  // local send time passes. The unique (user_id, digest_date) watermark makes this safe to
  // call frequently (send times are per-user/local, so a coarse fixed schedule won't fit all).
  .post('/daily-digests', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepDailyDigests(new Date());
    return c.json({ swept: true, ...result });
  })
  // Activity poll: ask every connected tool that has no webhook what the person did — sent mail and
  // pull-request authorship over the provider APIs, attended meetings projected from Docket's own
  // calendar tables. Without this, activity only ever arrives from GitHub and Linear webhooks, so a
  // day spent in mail and meetings reads as an empty one. Each pull rides the leased sync spine, so
  // it is idempotent, records its own outcome, and surfaces a broken connection to its owner.
  .post('/pull-activity', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepActivitySources(new Date());
    return c.json({ swept: true, ...result });
  })
  // Account-deletion sweep: hard-delete every account whose 14-day grace window has elapsed,
  // re-checking ownership blockers first so a late sole-owner conflict never orphans a shared
  // org. Idempotent (the rows are gone after a purge), so safe on a fixed daily cadence.
  .post('/account-deletion-sweep', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date().toISOString();
    const result = await sweepAccountDeletions(db, now);
    return c.json({ swept: true, ...result });
  })
  // Account-export sweep: generate each pending personal-data export to blob storage, email the
  // download link, and expire artifacts past their TTL. Idempotent + safe to retry (only
  // `pending` jobs are generated, only un-expired `ready` jobs are expired).
  .post('/account-export-sweep', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date().toISOString();
    const result = await sweepAccountExports(db, now);
    return c.json({ swept: true, ...result });
  })
  // Calendar sweep: incrementally re-syncs every connected user's calendars, drains their due
  // provider-write outbox, and registers/renews push-notification watches so push hints keep
  // working. Idempotent + lease-guarded per layer (see `calendar-sync-engine.ts`), so a
  // concurrent manual "Sync Now" and this sweep never double-sync the same layer.
  .post('/sync-calendars', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepCalendarSync(new Date());
    return c.json({ swept: true, ...result });
  })
  // Dedicated work-location sync is independent of calendar-layer visibility. It bootstraps and
  // adopts primary-calendar location changes even while outbound projection is kill-switched.
  .post('/sync-work-locations', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepWorkLocations(db, {
      transport: createGoogleWorkLocationTransport(),
      now: new Date(),
      callbackUrl: env.GOOGLE_CALENDAR_WEBHOOK_URL ?? null,
      outboundProjectionEnabled: env.WORK_LOCATION_PROJECTION_ENABLED,
    });
    return c.json({ swept: true, ...result });
  })
  // Rolling recurrence materialization: keep future work visible far enough ahead for planning,
  // and resolve dates that passed according to each series' explicit missed-work policy.
  .post('/recurrence-materialization', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepRecurrenceMaterialization(db, new Date());
    return c.json({ swept: true, ...result });
  })
  // Linear Agent session-run sweep: finds queued (or lease-abandoned) `agent_session_run` rows,
  // drives each session's turn, and relays the resulting activity back to the Linear thread. The
  // generation claim inside `driveSession` is the atomic one, so a concurrent or retried
  // scheduler invocation can never double-drive the same run.
  .post('/run-linear-agent-sessions', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepLinearAgentSessions(new Date());
    return c.json({ swept: true, ...result });
  })
  // Directive-posture sweep: recompute each configured Hub's posture for its local today from
  // the day's blocks vs. the wall clock, and publish resources/updated for the directive
  // resource only when the posture actually changed — an unchanged day rewrites and publishes
  // nothing, so a scheduler retry is a no-op.
  .post('/directive-posture', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepDirectivePosture(new Date());
    return c.json({ swept: true, ...result });
  })
  // Day-cadence sweep: the proactive half of the daily loop. Materializes each configured Hub's
  // check-ins, re-cuts the remainder of a day that has genuinely drifted (subject to that Hub's
  // own `autoReorganizeOnDrift` setting and a cooldown), and fires every check-in that has come
  // due — each exactly once, claimed on `fired_at IS NULL`. A pass over a healthy day writes
  // nothing and notifies nobody, so a scheduler retry is a no-op.
  .post('/day-cadence', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const result = await sweepDayCadence(new Date());
    return c.json({ swept: true, ...result });
  })
  // User-owned Athena schedules are assignment-scoped, five-minute minimum, and re-authorize the
  // persisted owner before every run. The row claim and cooldown make scheduler retries harmless.
  .post('/athena-triggers', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date();
    await sweepMailAttachmentBlobs();
    const mailIngress = await sweepMailIngress();
    await sweepAthenaDispatches();
    await prepareMailReplies();
    const mailOutbox = await sweepMailOutbox();
    const notificationTriage = await sweepNotificationTriage(now);
    const triggers = await sweepAthenaAssignmentTriggers(now);
    // Tasks labeled `lattice` become personal assignments on their owner's paired machine, up to
    // its concurrency limit, on this same five-minute tick.
    const latticeRouting = await routeLatticeWork();
    // Undecided proposals a newer run replaced, or that waited 14 days, leave Needs you as history.
    // This runs before the delegation sweep so a retired Lattice result settles in the same tick.
    const proposals = await retireStaleProposals(now);
    const delegations = await sweepLatticeDelegations(
      // Triggered assignments prepare their delegation after the cutoff above was captured.
      // Sweep at the current time so newly prepared work can submit in this same tick.
      new Date(),
      latticeDelegationDependencies,
      await readLatticeServiceControls(),
    );
    return c.json({
      swept: true,
      ...triggers,
      latticeRouting,
      proposals,
      delegations,
      notificationTriage,
      mailIngress,
      mailOutbox,
    });
  })
  // Expired-session sweep: deletes every `session` row past its `expiresAt` — Better Auth itself
  // only prunes a row lazily (when that exact expired cookie comes back), so an abandoned browser
  // profile's row would otherwise sit in the table forever. Plain stateless delete, safe to retry.
  .post('/expired-sessions-sweep', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    const now = new Date();
    const result = await sweepExpiredSessions(now);
    // MCP sessions reap on the same tick. They are request-driven and never expire on their own,
    // so without this `mcp_session` and its subscriptions grow for the life of the deployment.
    const mcpSessions = await reapIdleSessions(now);
    return c.json({ swept: true, ...result, mcpSessions });
  })
  // Deletes synced phone notifications past their device's retention, so a person who stops syncing
  // still loses them on schedule. Reads already leave expired rows out, and a retry is safe.
  .post('/expired-device-notifications-sweep', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    return c.json({ swept: true, ...(await sweepExpiredDeviceNotifications(new Date())) });
  })
  // Fills the usage ledger: trailing AI token days plus today's storage snapshots. Each meter is
  // independent and replaces its own rows, so a retry or an overlapping tick is harmless.
  .post('/usage-rollup', async (c) => {
    if (!authorized(c)) return c.json({ error: 'unauthorized' }, 401);
    return c.json({ meters: await runUsageRollup(new Date()) });
  });

export default cron;
