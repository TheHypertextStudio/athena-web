import { describe, expect, it } from 'vitest';

import {
  HEADER_CONTAINER_SLOT,
  HEADER_CONTAINER_UNAVAILABLE,
  HEADER_FAILOVER_ALLOWED,
  HEADER_SLOT_PROBE,
  MAX_FAILOVER_CLONE_BYTES,
  createFailoverRouter,
} from '../../cloudflare/container-lifecycle.mjs';
import type {
  DurableObjectNamespaceLike,
  DurableObjectStubLike,
  FailoverWorkerEnv,
} from '../../cloudflare/container-lifecycle.mjs';

interface StubCallRecord {
  slot: string;
  request: Request;
}

interface FakeFailoverEnvResult {
  env: FailoverWorkerEnv;
  calls: StubCallRecord[];
}

interface SlotResponseBody {
  slot?: string;
}

type SlotHandler = (request: Request) => Promise<Response> | Response;

interface SlotHandlers {
  primary: SlotHandler;
  standby: SlotHandler;
}

function createFailoverEnv(handlers: SlotHandlers): FakeFailoverEnvResult {
  const calls: StubCallRecord[] = [];
  const namespace: DurableObjectNamespaceLike = {
    idFromName: (name: string): unknown => name,
    get: (id: unknown): DurableObjectStubLike => {
      const slot = String(id);
      return {
        fetch: async (request: Request): Promise<Response> => {
          calls.push({ slot, request });
          return slot === 'standby' ? handlers.standby(request) : handlers.primary(request);
        },
      };
    },
  };
  return { env: { DOCKET_API_CONTAINER: namespace }, calls };
}

describe('createFailoverRouter', () => {
  it('routes healthy traffic solely to preferred slot without touching the other slot', async () => {
    const router = createFailoverRouter('primary');
    const { env, calls } = createFailoverEnv({
      primary: () => Response.json({ slot: 'primary' }),
      standby: () => Response.json({ slot: 'standby' }),
    });

    const response = await router.fetch(
      new Request('https://api.clearthedocket.com/v1/tasks'),
      env,
    );
    const body = (await response.json()) as SlotResponseBody;

    expect(response.status).toBe(200);
    expect(body.slot).toBe('primary');
    expect(router.getPreferredSlot()).toBe('primary');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.slot).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBe('1');
  });

  it('flips sticky preferred slot symmetrically across rollouts with zero hop after failover', async () => {
    const router = createFailoverRouter('primary');
    let primaryHealthy = false;
    let standbyHealthy = true;

    const { env, calls } = createFailoverEnv({
      primary: () =>
        primaryHealthy
          ? Response.json({ slot: 'primary' })
          : new Response('unavailable', {
              status: 503,
              headers: { [HEADER_CONTAINER_UNAVAILABLE]: '1' },
            }),
      standby: () =>
        standbyHealthy
          ? Response.json({ slot: 'standby' })
          : new Response('unavailable', {
              status: 503,
              headers: { [HEADER_CONTAINER_UNAVAILABLE]: '1' },
            }),
    });

    const first = await router.fetch(new Request('https://api.clearthedocket.com/v1/health'), env);
    expect(((await first.json()) as SlotResponseBody).slot).toBe('standby');
    expect(router.getPreferredSlot()).toBe('standby');
    expect(calls.map((c) => c.slot)).toEqual(['primary', 'standby']);

    const second = await router.fetch(new Request('https://api.clearthedocket.com/v1/health'), env);
    expect(((await second.json()) as SlotResponseBody).slot).toBe('standby');
    expect(calls.map((c) => c.slot)).toEqual(['primary', 'standby', 'standby']);

    standbyHealthy = false;
    primaryHealthy = true;
    const third = await router.fetch(new Request('https://api.clearthedocket.com/v1/health'), env);
    expect(((await third.json()) as SlotResponseBody).slot).toBe('primary');
    expect(router.getPreferredSlot()).toBe('primary');
    expect(calls.map((c) => c.slot)).toEqual([
      'primary',
      'standby',
      'standby',
      'standby',
      'primary',
    ]);
  });

  it('fails over POST JSON body intact and strips all internal headers', async () => {
    const router = createFailoverRouter('primary');
    let receivedPostBody = '';
    const { env } = createFailoverEnv({
      primary: () =>
        new Response('unavailable', {
          status: 503,
          headers: { [HEADER_CONTAINER_UNAVAILABLE]: '1' },
        }),
      standby: async (request) => {
        receivedPostBody = await request.text();
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: {
            'content-type': 'application/json',
            [HEADER_CONTAINER_UNAVAILABLE]: '1',
            [HEADER_CONTAINER_SLOT]: 'standby',
            [HEADER_FAILOVER_ALLOWED]: '1',
            [HEADER_SLOT_PROBE]: '1',
          },
        });
      },
    });

    const payload = JSON.stringify({ title: 'Active slot failover' });
    const postRes = await router.fetch(
      new Request('https://api.clearthedocket.com/v1/tasks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
      }),
      env,
    );
    expect(postRes.status).toBe(200);
    expect(receivedPostBody).toBe(payload);
    expect(postRes.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBeNull();
    expect(postRes.headers.get(HEADER_CONTAINER_SLOT)).toBeNull();
    expect(postRes.headers.get(HEADER_FAILOVER_ALLOWED)).toBeNull();
    expect(postRes.headers.get(HEADER_SLOT_PROBE)).toBeNull();
  });

  it('strips spoofed slot, failover, and probe headers from external callers', async () => {
    const router = createFailoverRouter('primary');
    const { env, calls } = createFailoverEnv({
      primary: () => Response.json({ ok: true }),
      standby: () => Response.json({ ok: false }),
    });

    await router.fetch(
      new Request('https://api.clearthedocket.com/v1/tasks', {
        headers: {
          [HEADER_CONTAINER_SLOT]: 'standby',
          [HEADER_FAILOVER_ALLOWED]: '0',
          [HEADER_SLOT_PROBE]: '1',
        },
      }),
      env,
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]?.slot).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_CONTAINER_SLOT)).toBe('primary');
    expect(calls[0]?.request.headers.get(HEADER_FAILOVER_ALLOWED)).toBe('1');
    expect(calls[0]?.request.headers.get(HEADER_SLOT_PROBE)).toBeNull();
  });

  it('probes slots and streams uploads larger than 5 MiB once to the healthy slot', async () => {
    const router = createFailoverRouter('primary');
    const { env, calls } = createFailoverEnv({
      primary: (request) => {
        if (request.headers.get(HEADER_SLOT_PROBE) === '1') {
          return new Response('unavailable', {
            status: 503,
            headers: { [HEADER_CONTAINER_UNAVAILABLE]: '1' },
          });
        }
        return Response.json({ slot: 'primary' });
      },
      standby: (request) => {
        if (request.headers.get(HEADER_SLOT_PROBE) === '1') {
          return Response.json({ ready: true });
        }
        return Response.json({ slot: 'standby' });
      },
    });

    const response = await router.fetch(
      new Request('https://api.clearthedocket.com/v1/blobs', {
        method: 'POST',
        headers: {
          'content-length': String(MAX_FAILOVER_CLONE_BYTES + 1),
          'content-type': 'application/octet-stream',
        },
        body: 'stream-body',
      }),
      env,
    );

    expect(response.status).toBe(200);
    expect(((await response.json()) as SlotResponseBody).slot).toBe('standby');
    expect(router.getPreferredSlot()).toBe('standby');
    expect(
      calls.map((c) => `${c.slot}:${c.request.headers.get(HEADER_SLOT_PROBE) ?? 'data'}`),
    ).toEqual(['primary:1', 'standby:1', 'standby:data']);
  });

  it('returns clean 503 JSON when both slots fail on all attempts', async () => {
    const router = createFailoverRouter('primary');
    const { env, calls } = createFailoverEnv({
      primary: () => {
        throw new Error('Durable Object reset because its code was updated');
      },
      standby: () => {
        throw new Error('The container is not running, consider calling start()');
      },
    });

    const response = await router.fetch(
      new Request('https://api.clearthedocket.com/v1/tasks'),
      env,
    );

    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('5');
    expect(response.headers.get(HEADER_CONTAINER_UNAVAILABLE)).toBeNull();
    expect(calls.map((c) => c.slot)).toEqual(['primary', 'standby', 'primary']);
  });
});
