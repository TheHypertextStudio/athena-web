import { Hono } from 'hono';
import { LatticeUnavailableError } from '@docket/integrations';
import { describe, expect, it, vi } from 'vitest';
import { z, type ZodError } from 'zod';

import type { AppEnv } from '../../src/context';
import { publicProblemTitle, type FieldIssue } from '../../src/contracts/errors';
import {
  ApiError,
  AuthError,
  BillingFrozenError,
  CapabilityError,
  ConflictError,
  CycleError,
  IdempotencyConflictError,
  InsufficientScopeError,
  NotFoundError,
  onError,
  problemTypeUrl,
  ValidationError,
} from '../../src/error';

// Touch the context type module so its (type-only) source counts as imported/covered.
import '../../src/context';
import { assertDefined } from '@docket/test-utils';

/** Build a tiny app whose single route throws the given error, mapped by onError. */
function appThrowing(err: Error) {
  const app = new Hono<AppEnv>()
    .get('/', () => {
      throw err;
    })
    .onError(onError);
  return app;
}

describe('ApiError subclasses', () => {
  it('AuthError → 401 unauthorized (default + custom message)', () => {
    expect(new AuthError().status).toBe(401);
    expect(new AuthError().code).toBe('unauthorized');
    expect(new AuthError('nope').message).toBe('nope');
    expect(new AuthError().message).toBe('Authentication required');
  });

  it('CapabilityError → 403 forbidden', () => {
    const e = new CapabilityError();
    expect(e.status).toBe(403);
    expect(e.code).toBe('forbidden');
    expect(new CapabilityError('x').message).toBe('x');
  });

  it('InsufficientScopeError → 403 insufficient_scope carrying the required scope', () => {
    const e = new InsufficientScopeError('work:write');
    expect(e.status).toBe(403);
    expect(e.code).toBe('insufficient_scope');
    expect(e.requiredScope).toBe('work:write');
    expect(e.message).toContain('work:write');
    expect(new InsufficientScopeError('agents:run', 'custom msg').message).toBe('custom msg');
  });

  it('NotFoundError → 404 not_found', () => {
    const e = new NotFoundError();
    expect(e.status).toBe(404);
    expect(e.code).toBe('not_found');
    expect(new NotFoundError('gone').message).toBe('gone');
  });

  it('ConflictError → 409 with default + overridden code', () => {
    expect(new ConflictError().status).toBe(409);
    expect(new ConflictError().code).toBe('conflict');
    expect(new ConflictError('m', 'idempotency_key_reuse').code).toBe('idempotency_key_reuse');
  });

  it('CycleError → 409 dependency_cycle', () => {
    const e = new CycleError();
    expect(e.status).toBe(409);
    expect(e.code).toBe('dependency_cycle');
    expect(new CycleError('loop').message).toBe('loop');
  });

  it('IdempotencyConflictError → 422 idempotency_key_reuse', () => {
    const e = new IdempotencyConflictError();
    expect(e.status).toBe(422);
    expect(e.code).toBe('idempotency_key_reuse');
    expect(new IdempotencyConflictError('dup').message).toBe('dup');
  });

  it('BillingFrozenError → 402 card_required', () => {
    const e = new BillingFrozenError();
    expect(e.status).toBe(402);
    expect(e.code).toBe('card_required');
    expect(new BillingFrozenError('pay').message).toBe('pay');
  });

  it('ValidationError → 422 validation_error with fieldErrors', () => {
    const r = z.object({ a: z.string() }).safeParse({ a: 1 });
    const e = new ValidationError(assertDefined(r.error));
    expect(e.status).toBe(422);
    expect(e.code).toBe('validation_error');
    expect(e.fieldErrors?.['a']).toBeDefined();
  });

  it('base ApiError carries the name of the concrete subclass', () => {
    expect(new AuthError().name).toBe('AuthError');
    const base = new ApiError(500, 'internal', 'boom');
    expect(base.name).toBe('ApiError');
  });
});

describe('onError mapping', () => {
  it('reports an unavailable selected Lattice runtime without leaking provider diagnostics', async () => {
    const diagnostic = 'private relay credential text';
    const res = await appThrowing(
      new LatticeUnavailableError('device_offline', diagnostic),
    ).request('/');
    expect(res.status).toBe(503);
    expect(res.headers.get('content-type')).toContain('application/problem+json');
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ code: 'lattice_unavailable', status: 503 });
    expect(JSON.stringify(body)).not.toContain(diagnostic);
  });

  it('maps an ApiError to its problem shape (no fieldErrors)', async () => {
    const res = await appThrowing(new NotFoundError('Missing')).request('/');
    expect(res.status).toBe(404);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      type: problemTypeUrl('not_found'),
      title: publicProblemTitle('not_found'),
      status: 404,
      code: 'not_found',
    });
    expect('fieldErrors' in body).toBe(false);
  });

  it('maps a ValidationError to field paths without exposing validator prose', async () => {
    const privateDiagnostic = 'DATABASE_URL is missing';
    const r = z.object({ a: z.string(privateDiagnostic) }).safeParse({ a: 1 });
    const res = await appThrowing(new ValidationError(assertDefined(r.error))).request('/');
    expect(res.status).toBe(422);
    const body = (await res.json()) as { fieldErrors: Record<string, FieldIssue[]> };
    expect(body.fieldErrors['a']).toEqual([{ code: 'invalid_type', expected: 'string' }]);
    expect(JSON.stringify(body)).not.toContain(privateDiagnostic);
  });

  it('never echoes the rejected input, which may itself be a secret', async () => {
    const r = z.object({ password: z.string().min(8) }).safeParse({ password: 'hunter2' });
    const res = await appThrowing(new ValidationError(assertDefined(r.error))).request('/');
    const body = (await res.json()) as { fieldErrors: Record<string, FieldIssue[]> };
    expect(body.fieldErrors['password']).toEqual([
      { code: 'too_small', minimum: 8, inclusive: true, origin: 'string' },
    ]);
    expect(JSON.stringify(body)).not.toContain('hunter2');
  });

  it('carries the legal values so a caller can correct itself', async () => {
    const r = z.object({ state: z.enum(['backlog', 'done']) }).safeParse({ state: 'in progress' });
    const res = await appThrowing(new ValidationError(assertDefined(r.error))).request('/');
    const body = (await res.json()) as { fieldErrors: Record<string, FieldIssue[]> };
    expect(body.fieldErrors['state']?.[0]?.options).toEqual(['backlog', 'done']);
  });

  it('wraps a bare ZodError into a 422 ValidationError', async () => {
    const r = z.object({ a: z.string() }).safeParse({ a: 1 });
    const res = await appThrowing(r.error as ZodError).request('/');
    expect(res.status).toBe(422);
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('validation_error');
  });

  it('maps an unknown error to a generic 500 without exposing its message', async () => {
    const privateDiagnostic = 'AGENT_MAX_TURNS is not configured; refusing to run agent sessions';
    const res = await appThrowing(new Error(privateDiagnostic)).request('/');
    expect(res.status).toBe(500);
    const body = (await res.json()) as { code: string; status: number; title: string };
    expect(body.code).toBe('internal');
    expect(body.status).toBe(500);
    expect(body.title).toBe(publicProblemTitle('internal'));
    expect(JSON.stringify(body)).not.toContain(privateDiagnostic);
  });
});

/**
 * `problemTypeUrl` is the ONE place a Problem `type` URI is built.
 *
 * @remarks
 * The point of the helper is that repointing the product at a new apex is a configuration change,
 * so the tests that matter are the ones proving the URI follows `WEB_URL` and never carries a
 * hostname the source picked. It reads `process.env` at call time (see its own remarks for why),
 * which is what lets these assertions use a plain `vi.stubEnv` with no module juggling;
 * `unstubEnvs` in the shared Vitest preset restores the variable after each test.
 */
describe('problemTypeUrl', () => {
  it('derives the URI from the configured web origin', () => {
    vi.stubEnv('WEB_URL', 'https://app.example.test');
    expect(problemTypeUrl('not_found')).toBe('https://app.example.test/problems/not_found');
    expect(problemTypeUrl('insufficient_scope')).toBe(
      'https://app.example.test/problems/insufficient_scope',
    );
  });

  it('follows a later change to WEB_URL rather than a value frozen at import', () => {
    vi.stubEnv('WEB_URL', 'https://first.example.test');
    expect(problemTypeUrl('internal')).toBe('https://first.example.test/problems/internal');
    vi.stubEnv('WEB_URL', 'https://second.example.test');
    expect(problemTypeUrl('internal')).toBe('https://second.example.test/problems/internal');
  });

  it('tolerates a trailing slash on WEB_URL rather than emitting a doubled one', () => {
    vi.stubEnv('WEB_URL', 'https://app.example.test/');
    expect(problemTypeUrl('forbidden')).toBe('https://app.example.test/problems/forbidden');
  });

  it('never emits a hostname the source chose', () => {
    vi.stubEnv('WEB_URL', 'https://docket.example.test');
    const emitted = problemTypeUrl('internal');
    expect(emitted).not.toContain('hypertext.studio');
    expect(emitted.startsWith('https://docket.example.test/')).toBe(true);
  });

  it('falls back to a reserved host when WEB_URL is absent, never to a real one', () => {
    // The env contract makes WEB_URL required, so a serving process cannot reach this. What
    // matters is that the fallback points nowhere real: `.invalid` is RFC 2606 reserved.
    vi.stubEnv('WEB_URL', '');
    expect(problemTypeUrl('internal')).toBe('https://docket.invalid/problems/internal');
  });
});
