import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import {
  APP_HOME_ACTION_IDS,
  handleAppHomeAction,
  signAppHomeToken,
} from '../../../src/services/slack/app-home';
import { getDb } from '../../support/routes-harness';
import {
  seedAthenaProposal,
  seedRegisteredProposal,
  seedViewerMember,
} from './app-home-actions-helpers';
import { seedSlackWorkspace } from './app-home-fixtures';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-for-app-home-actions-0123456789';
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('handleAppHomeAction guards and errors', () => {
  it('rejects expired tokens, unlinked callers, and mismatched users', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act1');
    const slack = new MockSlackClient();
    const now = new Date();
    const expired = signAppHomeToken(
      { kind: 'since_seen', userId: ws.ownerUserId, through: now.toISOString() },
      now.getTime() - 8 * 24 * 60 * 60_000,
    );

    const expiredRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sinceMarkCaughtUp,
      value: expired,
      slackClient: slack,
      now,
    });
    expect(expiredRes).toEqual({
      ok: false,
      message: 'This control expired. Reopen Docket Home to refresh.',
    });

    const validOwnerToken = signAppHomeToken(
      { kind: 'since_seen', userId: ws.ownerUserId, through: now.toISOString() },
      now.getTime(),
    );
    const unlinkedRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: 'U-NOT-LINKED',
      actionId: APP_HOME_ACTION_IDS.sinceMarkCaughtUp,
      value: validOwnerToken,
      slackClient: slack,
    });
    expect(unlinkedRes).toEqual({
      ok: false,
      message: 'Link your Slack account in Docket Settings before acting.',
    });

    const wrongUserRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.teammateSlackId,
      actionId: APP_HOME_ACTION_IDS.sinceMarkCaughtUp,
      value: validOwnerToken,
      slackClient: slack,
      now,
    });
    expect(wrongUserRes).toEqual({
      ok: false,
      message: 'Link your Slack account in Docket Settings before acting.',
    });
  });

  it('returns missing trigger message when opening a modal without triggerId', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act2');
    const slack = new MockSlackClient();
    const now = new Date();
    const tok = signAppHomeToken(
      {
        kind: 'question',
        userId: ws.ownerUserId,
        elicitationId: 'el-1',
        questionText: 'Pick one?',
        specKind: 'text',
      },
      now.getTime(),
    );

    const res = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.questionOpen,
      value: tok,
      slackClient: slack,
      now,
    });
    expect(res).toEqual({ ok: true, message: 'Missing Slack trigger.', viewPublished: false });
    expect(slack.calls).toHaveLength(0);
  });

  it('maps ConflictError messages directly and hides unexpected error details', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act3');
    const slack = new MockSlackClient();
    const now = new Date();

    const missingOrgStop = signAppHomeToken(
      {
        kind: 'session_stop',
        userId: ws.ownerUserId,
        executorKind: 'registered_agent',
        organizationId: null,
        sessionId: 'sess-missing',
      },
      now.getTime(),
    );
    const conflictRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.sessionStop,
      value: missingOrgStop,
      slackClient: slack,
      now,
    });
    expect(conflictRes).toEqual({ ok: false, message: 'Session is missing its workspace.' });

    const badDeferToken = signAppHomeToken(
      {
        kind: 'defer',
        userId: ws.ownerUserId,
        itemRefJson: JSON.stringify({ kind: 'review', claimId: 'missing-claim' }),
        title: 'Missing',
        expiresAt: null,
      },
      now.getTime(),
    );
    const genericRes = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.defer,
      value: badDeferToken,
      slackClient: slack,
      now,
    });
    expect(genericRes).toEqual({
      ok: false,
      message: 'Could not complete that action. Open Docket to finish that action.',
    });
  });
});

describe('handleAppHomeAction decision authorization and execution', () => {
  it('approves and rejects athena and registered_agent proposals and enforces org scope', async () => {
    const ws = await seedSlackWorkspace(db, schema, 'act8');
    const viewerSlackId = await seedViewerMember(db, schema, ws, 'act8v');
    const now = new Date();
    const slack = new MockSlackClient();

    const athenaProp = await seedAthenaProposal(db, schema, ws, 'grp-a1');
    const approveAthena = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.decisionApprove,
      value: signAppHomeToken(
        {
          kind: 'decision',
          userId: ws.ownerUserId,
          executorKind: 'athena',
          organizationId: null,
          sessionId: athenaProp.sessionId,
          proposalGroupId: athenaProp.proposalGroupId,
          decision: 'approve',
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(approveAthena).toEqual({ ok: true, message: 'Proposal approved.', viewPublished: true });

    const athenaProp2 = await seedAthenaProposal(db, schema, ws, 'grp-a2');
    const rejectAthena = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.decisionReject,
      value: signAppHomeToken(
        {
          kind: 'decision',
          userId: ws.ownerUserId,
          executorKind: 'athena',
          organizationId: ws.orgId,
          sessionId: athenaProp2.sessionId,
          proposalGroupId: athenaProp2.proposalGroupId,
          decision: 'reject',
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(rejectAthena).toEqual({ ok: true, message: 'Proposal rejected.', viewPublished: true });

    const missingOrgReg = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.decisionApprove,
      value: signAppHomeToken(
        {
          kind: 'decision',
          userId: ws.ownerUserId,
          executorKind: 'registered_agent',
          organizationId: null,
          sessionId: 'sess-x',
          proposalGroupId: 'grp-x',
          decision: 'approve',
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(missingOrgReg).toEqual({
      ok: false,
      message: 'This proposal is missing its workspace.',
    });

    const regProp = await seedRegisteredProposal(db, schema, ws, 'grp-r1');
    const viewerToken = signAppHomeToken(
      {
        kind: 'decision',
        userId: viewerSlackId.userId,
        executorKind: 'registered_agent',
        organizationId: ws.orgId,
        sessionId: regProp.sessionId,
        proposalGroupId: regProp.proposalGroupId,
        decision: 'approve',
      },
      now.getTime(),
    );
    const denied = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: viewerSlackId.slackUserId,
      actionId: APP_HOME_ACTION_IDS.decisionApprove,
      value: viewerToken,
      slackClient: slack,
      now,
    });
    expect(denied).toEqual({
      ok: false,
      message: 'You do not have permission to decide this proposal.',
    });

    const approvedReg = await handleAppHomeAction({
      teamId: ws.teamId,
      slackUserId: ws.ownerSlackId,
      actionId: APP_HOME_ACTION_IDS.decisionApprove,
      value: signAppHomeToken(
        {
          kind: 'decision',
          userId: ws.ownerUserId,
          executorKind: 'registered_agent',
          organizationId: ws.orgId,
          sessionId: regProp.sessionId,
          proposalGroupId: regProp.proposalGroupId,
          decision: 'reject',
        },
        now.getTime(),
      ),
      slackClient: slack,
      now,
    });
    expect(approvedReg).toEqual({ ok: true, message: 'Proposal rejected.', viewPublished: true });
  });
});
