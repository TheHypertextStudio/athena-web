/**
 * `@docket/api` — Slack link unfurl URL parsing tests for all eight canonical record kinds.
 */
import { describe, expect, it } from 'vitest';

import { parseDocketUrls } from '../../../src/services/slack/unfurl';

const WEB_HOST = 'app.docket.test';
const ORIGIN = `https://${WEB_HOST}`;

describe('parseDocketUrls', () => {
  it('parses all eight canonical Docket URL kinds', () => {
    const orgId = '01ORG000000000000000000001';
    const urls = [
      `${ORIGIN}/orgs/${orgId}/tasks/01TSK01`,
      `${ORIGIN}/orgs/${orgId}/projects/01PRJ01`,
      `${ORIGIN}/orgs/${orgId}/cycles/01CYC01`,
      `${ORIGIN}/orgs/${orgId}/initiatives/01INI01`,
      `${ORIGIN}/orgs/${orgId}/programs/01PRG01`,
      `${ORIGIN}/orgs/${orgId}/projects/01PRJ01/milestones/01MLS01`,
      `${ORIGIN}/orgs/${orgId}/deliverables/01DLV01`,
      `${ORIGIN}/orgs/${orgId}/views/01VIW01`,
    ];
    const parsed = parseDocketUrls(urls, [WEB_HOST]);
    expect(parsed.map((item) => item.kind)).toEqual([
      'task',
      'project',
      'cycle',
      'initiative',
      'program',
      'milestone',
      'deliverable',
      'view',
    ]);
    expect(parsed[5]?.projectId).toBe('01PRJ01');
  });

  it('supports alternate milestone, deliverable library, and views query forms', () => {
    const orgId = '01ORG000000000000000000001';
    const parsed = parseDocketUrls(
      [
        `${ORIGIN}/orgs/${orgId}/milestones/01MLS02`,
        `${ORIGIN}/orgs/${orgId}/library/deliverable/01DLV02`,
        `${ORIGIN}/orgs/${orgId}/views?viewId=01VIW02`,
      ],
      [WEB_HOST],
    );
    expect(parsed).toEqual([
      {
        url: `${ORIGIN}/orgs/${orgId}/milestones/01MLS02`,
        kind: 'milestone',
        orgId,
        id: '01MLS02',
      },
      {
        url: `${ORIGIN}/orgs/${orgId}/library/deliverable/01DLV02`,
        kind: 'deliverable',
        orgId,
        id: '01DLV02',
      },
      { url: `${ORIGIN}/orgs/${orgId}/views?viewId=01VIW02`, kind: 'view', orgId, id: '01VIW02' },
    ]);
  });

  it('ignores non-Docket hosts, malformed URLs, unsafe schemes, credentials, and duplicates', () => {
    const orgId = '01ORG000000000000000000001';
    const valid = `${ORIGIN}/orgs/${orgId}/tasks/01TSK01`;
    const parsed = parseDocketUrls(
      [
        valid,
        valid,
        'https://evil.example.com/orgs/01ORG/tasks/01TSK01',
        'not a url',
        'javascript:alert(1)',
        `https://user:pass@${WEB_HOST}/orgs/${orgId}/tasks/01TSK02`,
        `${ORIGIN}/orgs/${orgId}/settings/connections`,
        `${ORIGIN}/orgs/${orgId}/tasks/..`,
      ],
      [WEB_HOST],
    );
    expect(parsed).toEqual([{ url: valid, kind: 'task', orgId, id: '01TSK01' }]);
  });
});
