/** Time Ledger changes push `docket://hub/active-work` to the person's own MCP sessions. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NotifyModule from '../../src/mcp/notify';

const notifyHubResourceUpdated = vi.fn<typeof NotifyModule.notifyHubResourceUpdated>();
vi.mock('../../src/mcp/notify', async (importOriginal) => ({
  ...(await importOriginal<typeof NotifyModule>()),
  notifyHubResourceUpdated,
}));

const { default: time } = await import('../../src/routes/time');
const { ACTIVE_WORK_URI } = await import('../../src/mcp/active-work-notify');
const { addMember, appWithSession, fakeSession, getDb, seedOrg, seedUserWithHub } = await import(
  '../support/routes-harness'
);

const J = { 'Content-Type': 'application/json' };

describe('active-work push', () => {
  let userId!: string;
  let app!: ReturnType<typeof appWithSession>;

  beforeEach(async () => {
    notifyHubResourceUpdated.mockReset();
    notifyHubResourceUpdated.mockResolvedValue(undefined);
    const schema = await getDb();
    userId = await seedUserWithHub(schema.db, schema, 'Pushed');
    const organizationId = await seedOrg(schema.db, schema);
    const actorId = await addMember(schema.db, schema, organizationId, userId);
    await schema.db.insert(schema.team).values({
      organizationId,
      name: 'Core',
      key: `K${Math.random().toString(36).slice(2, 6)}`,
    });
    await schema.db.insert(schema.grant).values({
      organizationId,
      subjectKind: 'actor',
      subjectId: actorId,
      resourceKind: 'organization',
      resourceId: organizationId,
      capabilities: ['contribute'],
      effect: 'allow',
      cascades: true,
    });
    app = appWithSession(time, fakeSession(userId));
  });

  async function start(): Promise<string> {
    const res = await app.request('/records', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ context: { label: 'Ship the feature' } }),
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { id: string }).id;
  }

  async function setStatus(id: string, status: 'running' | 'paused' | 'stopped') {
    return app.request(`/records/${id}/status`, {
      method: 'PUT',
      headers: J,
      body: JSON.stringify({ status }),
    });
  }

  it('announces start, pause, resume and stop to the person who tracked', async () => {
    const id = await start();
    expect(notifyHubResourceUpdated).toHaveBeenLastCalledWith(userId, ACTIVE_WORK_URI);

    for (const status of ['paused', 'running', 'stopped'] as const) {
      notifyHubResourceUpdated.mockClear();
      expect((await setStatus(id, status)).status).toBe(200);
      expect(notifyHubResourceUpdated).toHaveBeenCalledWith(userId, ACTIVE_WORK_URI);
    }
  });

  it('announces a rename of the live record', async () => {
    const id = await start();
    notifyHubResourceUpdated.mockClear();

    const res = await app.request(`/records/${id}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ title: 'Renamed' }),
    });

    expect(res.status).toBe(200);
    expect(notifyHubResourceUpdated).toHaveBeenCalledWith(userId, ACTIVE_WORK_URI);
  });

  it('keeps the timer write when the push fails', async () => {
    notifyHubResourceUpdated.mockRejectedValue(new Error('listener down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const id = await start();

    expect((await setStatus(id, 'stopped')).status).toBe(200);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
