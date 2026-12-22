# Cloudflare Athena execution

## Purpose

Production can hand personal Athena generations to Cloudflare Queues and Workflows while Docket
keeps all authoritative state, authorization, prompts, transcripts, credentials, and tool effects
in Postgres and the API process. Local and test modes always use the existing synchronous path.

The boundary carries exactly three values:

```json
{ "sessionId": "...", "generation": 1, "workflowId": "...:1" }
```

The deterministic Workflow id is `sessionId:generation`. Prompts, user ids, workspace ids, tool
inputs, provider credentials, and MCP credentials must never be added to this message.

## Runtime flow

1. Docket locks the Athena owner and session, enforces owner concurrency, and commits a new
   `agent_session_run` row with `status='queued'` and its unique `enqueue` outbox intent in one
   transaction.
2. A dispatcher claims the intent with a short lease, then Docket signs `POST /enqueue` with the
   Docket-to-Cloudflare secret. The runner authenticates the
   complete method/path/body/timestamp/nonce request and asks Docket to persist the authenticated
   nonce before it sends the opaque message to Queue.
3. The Queue consumer creates `docket-athena-execution` with the deterministic instance id.
   Duplicate Queue delivery resolves the existing instance. Active instances are acknowledged;
   errored or terminated instances are restarted before acknowledgement; transient failures retry
   that message independently and eventually move to the DLQ.
4. The Workflow signs `POST /internal/athena/execution/advance` with the separate
   Cloudflare-to-Docket secret. Docket claims only the exact queued generation, restores the owner
   from Postgres, and runs one model turn behind its lease fence. Each callback has a 15-minute
   deadline, but successful continuations create another deterministic generation, so the deadline
   never caps the duration of the user's overall work.
5. A completed quantum commits the next queued generation before the Workflow dispatches it. A
   terminal session ends. Approval or input settles the run as `waiting` and the Workflow enters a
   durable event wait.
6. An owner decision, reply, awaiting-input message, resume, or waiting-session cancellation commits
   its unique `wake` intent in the same transaction as the human mutation. Signed `POST /wake`
   then delivers a `docket_wake` event. The Workflow calls Docket again; Docket creates the next
   generation and the Workflow dispatches it.
7. The Worker cron calls the protected Docket sweep every minute. It claims no more than 25 due or
   expired-lease intents, marks an intent delivered only after Worker `202`, and retries failures
   with capped exponential backoff. It also replays an enqueue or wake marked delivered for at
   least 20 minutes when Docket still reports the corresponding run as queued or waiting. That
   reconciliation restarts a failed deterministic Workflow without replaying already-settled work.
   Eight consecutive failed attempts move the intent to `failed` for operator attention.

Cloudflare limits one `waitForEvent` timeout to 365 days. The Workflow uses deterministic yearly
wait epochs and starts another epoch after timeout, so this infrastructure limit is not a Docket
job-duration limit. See Cloudflare's current [event wait documentation](https://developers.cloudflare.com/workflows/build/waiting-for-events/)
and [Workflow limits](https://developers.cloudflare.com/workflows/reference/limits/).

## Resource contract

The checked-in [`cloudflare.config.ts`](../../apps/runner/cloudflare.config.ts) declares:

| Resource | Name                      | Purpose                                              |
| -------- | ------------------------- | ---------------------------------------------------- |
| Worker   | `docket-athena-runner`    | Signed ingress, cron, Queue consumer, Workflow class |
| Queue    | `docket-athena-runs`      | Opaque persisted generation messages                 |
| DLQ      | `docket-athena-runs-dlq`  | Messages exhausted after five delivery retries       |
| Workflow | `docket-athena-execution` | One durable instance per run generation              |

Queue delivery is at least once. The implementation therefore uses per-message acknowledgement,
deterministic Workflow ids, Docket generation uniqueness, and replay-safe callbacks rather than
assuming a message is delivered once. The configuration follows Cloudflare's current [retry and
batching contract](https://developers.cloudflare.com/queues/configuration/batching-retries/) and
[dead-letter queue guidance](https://developers.cloudflare.com/queues/configuration/dead-letter-queues/).
The checked-in `* * * * *` cron is recovery only: request traffic still attempts immediate
delivery, while the cron closes process-crash and transient-network windows without scanning an
unbounded number of rows.

## Configuration and secrets

Docket API configuration:

```dotenv
ATHENA_ASYNC_RUNNER_ENABLED=true
CLOUDFLARE_ATHENA_RUNNER_URL=https://docket-athena-runner.<account>.workers.dev
CLOUDFLARE_TO_DOCKET_HMAC_SECRET=<32-or-more-random-characters>
DOCKET_TO_CLOUDFLARE_HMAC_SECRET=<different-32-or-more-random-characters>
```

Runner secrets/vars are shown in [`apps/runner/.dev.vars.example`](../../apps/runner/.dev.vars.example).
To replace GCP Cloud Scheduler, set `DOCKET_CRON_MODE` (`off` default, `staging-athena`, or `all`)
and `CRON_SECRET` on the Worker; its `* * * * *` trigger dispatches `RUNNER_CRON_JOBS` in UTC
alongside `/internal/athena/execution/dispatch/sweep`. The two HMAC values must be distinct and the
matching directional value must be identical on both
sides. Do not put either secret in `cloudflare.config.ts`, Queue messages, logs, or repository files.

Production boot fails when the feature is enabled without the runner URL and both distinct secrets.
`APP_MODE=local|test` stays synchronous even if the feature flag is accidentally true.

## Provision and deploy

These are operator commands, not repository validation commands. They create or mutate Cloudflare
resources and must be run only for the intended account after reviewing `cf auth whoami`.
Each `secrets update` asks for the type, then for the value, which it masks.

```bash
cd apps/runner
pnpm exec cf queues create --queue-name docket-athena-runs
pnpm exec cf queues create --queue-name docket-athena-runs-dlq
pnpm exec cf workers secrets update DOCKET_TO_CLOUDFLARE_HMAC_SECRET --worker docket-athena-runner
pnpm exec cf workers secrets update CLOUDFLARE_TO_DOCKET_HMAC_SECRET --worker docket-athena-runner
pnpm exec cf workers secrets update DOCKET_API_URL --worker docket-athena-runner
# Optional: replace GCP Cloud Scheduler with Worker cron fan-out
pnpm exec cf workers secrets update CRON_SECRET --worker docket-athena-runner
pnpm exec cf workers secrets update DOCKET_CRON_MODE --worker docket-athena-runner
pnpm exec cf deploy
```

`DOCKET_API_URL` is operational configuration rather than a credential, but it is stored as a
Worker secret so production origin changes do not require committing an environment-specific URL.
Deploy creates/updates the Worker and declared Workflow binding; the Queue and DLQ must already
exist.

Once the account is provisioned, the `deploy-runner` job in
[`deploy.yml`](../../.github/workflows/deploy.yml) redeploys the Worker on every push to `main`,
so the manual `cf deploy` above is only for first bring-up and emergencies. That job skips
while the `CLOUDFLARE_ACCOUNT_ID` repository variable is unset.

## Production rollout and flag flip

This section addresses the operator taking the deployed-but-idle runner live. Starting state on
`main`: `deploy.yml` deploys `docket-athena-runner` after the API, and the same file pins
`ATHENA_ASYNC_RUNNER_ENABLED: "false"`, so the Worker exists but receives no Docket traffic.

### One-time provisioning

1. Confirm `cf auth whoami` shows the Docket production Cloudflare account, then run the
   provisioning commands above: create both queues and set the three Worker secrets. Generate two
   distinct 32-or-more-character random secrets; `DOCKET_API_URL` is the production API origin.
2. Set the GitHub repository variable `CLOUDFLARE_ACCOUNT_ID` and the repository secret
   `CLOUDFLARE_API_TOKEN` (Workers Scripts:Edit, Queues:Edit, Workflows:Edit). The next push to
   `main` deploys the Worker. Nothing routes to it yet.
3. Store the same two HMAC values for the API in Secret Manager under the production naming
   convention (`docket-<kebab-case-var-name>`), grant the runtime service account
   `roles/secretmanager.secretAccessor` on both, and append two lines to the
   `API_SECRET_BINDINGS` repository variable:

   ```
   CLOUDFLARE_TO_DOCKET_HMAC_SECRET=docket-cloudflare-to-docket-hmac-secret:latest
   DOCKET_TO_CLOUDFLARE_HMAC_SECRET=docket-docket-to-cloudflare-hmac-secret:latest
   ```

   Direction matters: the value Docket signs `/enqueue` and `/wake` with
   (`DOCKET_TO_CLOUDFLARE_HMAC_SECRET`) must equal the Worker secret of the same name, and
   likewise for the Cloudflare-to-Docket value. `scripts/production-secrets.ts` rejects missing
   or placeholder bindings at the next deploy.

4. Set the repository variable `CLOUDFLARE_ATHENA_RUNNER_URL` to
   `https://docket-athena-runner.<account-subdomain>.workers.dev`.

### The flip PR

One PR edits the API env file in `deploy.yml` and nothing else:

- change `ATHENA_ASYNC_RUNNER_ENABLED` to `"true"`, and
- add `CLOUDFLARE_ATHENA_RUNNER_URL: "${{ vars.CLOUDFLARE_ATHENA_RUNNER_URL }}"`.

`packages/env/src/api.ts` fails production boot when the flag is true without the runner URL and
both distinct secrets, so a half-configured flip stops at deploy rather than at the first user
run. `MCP_TASKS_ENABLED` sits in the same env file but gates an unrelated MCP surface; the runner
flip does not touch it.

### Verification

1. The deploy run is green and the existing `/v1/health` check passes.
2. Start a personal Athena run. The transaction that queued it also wrote an
   `agent_session_dispatch` row with `action='enqueue'`; within about a minute it must reach
   `status='delivered'` and the `agent_session_run` row must move `queued → running`. A row stuck
   in `pending` or `failed` means the Worker rejected the signed dispatch — suspect mismatched
   directional secrets first.
3. `pnpm exec cf observability tail --worker docket-athena-runner` shows one `athena_dispatch_sweep_completed`
   line per minute from cron, plus enqueue traffic during runs.
4. Long-run survival: start a `run_agent` session sized to outlive the Cloud Run request
   timeout and confirm it keeps committing generations. The Workflow callback chain, not the
   original HTTP request, now carries the run.
5. The DLQ stays empty and no `agent_session_dispatch` row sits in `status='failed'`.

### Rollback

Revert the flip PR. New personal mutations route synchronously again; queued and waiting
Workflow instances still need draining or deliberate retirement (see Operations and recovery).

## Validation without deployment

```bash
pnpm --filter @docket/runner test
pnpm --filter @docket/runner typecheck
pnpm --filter @docket/runner lint
pnpm --filter @docket/runner build
pnpm --filter @docket/runner deploy:check
```

`typecheck` and `lint` first generate the binding and runtime types from the checked-in configuration
into `apps/runner/.cloudflare/types`, which Git ignores. The tests load the same configuration. Refer
to the current [configuration
reference](https://developers.cloudflare.com/cf/projects/cloudflare-config/) and
[Workers Vitest integration](https://developers.cloudflare.com/workers/testing/vitest-integration/)
when upgrading.

## Operations and recovery

- The protected manual recovery route is
  `POST /internal/athena/execution/dispatch/sweep` with body `{}`. It requires the standard
  Cloudflare-to-Docket HMAC headers and durable nonce claim used by the Workflow callback, accepts
  at most 4 KiB of streamed request data, runs the same 25-intent bounded sweep as cron, and returns
  only `claimed`, `delivered`, `retried`, and `failed` counts. Operators may invoke it with an
  approved internal HMAC signer when an immediate pass is needed; never expose it through public
  OpenAPI or copy a production secret into shell history.
- Worker ingress and Docket's internal execution ingress count actual streamed bytes and cancel the
  reader after 4 KiB, regardless of `Content-Length`. API-to-Worker and Worker-to-Docket nonce
  claims abort after 10 seconds. A one-turn Workflow generation has a 15-minute callback deadline,
  and the bounded 25-intent scheduled sweep has a five-minute outer deadline. These are per-call
  safety bounds, not an overall Athena work-duration limit.
- Inspect `agent_session_dispatch.status='failed'` as an attention queue. `last_error` is a bounded
  application-owned category; the table never stores prompts, identities, credentials, tool input,
  or provider error text.
- A growing DLQ means the original Docket rows remain authoritative. Inspect the Docket run status,
  Worker structured logs, Queue message attempts, and Workflow instance status before replaying.
- Retrying a queued Docket request reuses the same queued generation. Retrying a Workflow callback
  returns the already-persisted wait, terminal state, or successor generation. If that callback
  finds its exact generation still `running` with an expired lease, it reclaims the row with an
  incremented attempt and a new fencing token; a fresh lease remains unavailable, and the prior
  token cannot commit transcript, activity, or tool-effect state. Exact-generation recovery locks
  the owner and rechecks capacity while excluding only that expired row.
- Pausing or canceling Athena work locks the session and latest generation together. A queued or
  active generation is parked or canceled under the same transaction, its lease is revoked, and a
  delayed Workflow callback can only observe that persisted lifecycle state.
- Never replay an `executing` action automatically. That state is the existing non-repeatable MCP
  dispatch boundary and requires human attention after interruption.
- Rotate secrets one direction at a time with a coordinated Docket/Worker update. Requests signed
  with the previous value fail closed; there is intentionally no implicit dual-secret window.
- Disable `ATHENA_ASYNC_RUNNER_ENABLED` to route new personal mutations synchronously. Existing
  queued and waiting Workflows still need to be drained or deliberately retired.

## Teardown

Teardown is destructive and deletes pending messages or Workflow instances. Disable the Docket
feature flag first, inspect/drain the Queue and DLQ, and retain database rows for audit/recovery.

```bash
cd apps/runner
pnpm exec cf queues list
pnpm exec cf queues edit <runs-queue-id> --settings-delivery-paused
pnpm exec cf workflows delete docket-athena-execution
pnpm exec cf workers delete docket-athena-runner
pnpm exec cf queues delete <runs-queue-id>
pnpm exec cf queues delete <dlq-queue-id>
```

`cf` names a Queue by the id that `queues list` prints.

No provisioning, secret mutation, or teardown command is part of normal CI. The one CI-run
mutation is `cf deploy` inside the gated `deploy-runner` job described above.
