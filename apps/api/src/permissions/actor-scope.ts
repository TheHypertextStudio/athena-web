/**
 * Request-scoped disclosing actor identity for post-commit side effects.
 *
 * @remarks
 * Domain writes often publish through `enqueueSearchUpsert` several calls below the route handler
 * that knows which human actor edited a record. `AsyncLocalStorage` keeps that actor bound to one
 * in-flight request without threading it through every write helper, matching `provenance/context`.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/** The authenticated actor acting within one organization for the current request. */
export interface ActorScope {
  readonly orgId: string;
  readonly actorId: string;
}

const storage = new AsyncLocalStorage<ActorScope>();

/**
 * Run `fn` with `scope` active so downstream listeners can identify the disclosing actor.
 *
 * @param scope - The active organization and actor.
 * @param fn - Work to execute within the scope.
 * @returns Whatever `fn` returns.
 */
export function runWithActorScope<T>(scope: ActorScope, fn: () => T): T {
  return storage.run(scope, fn);
}

/**
 * Return the active request's actor id when it belongs to `orgId`.
 *
 * @param orgId - Organization whose write is being processed.
 * @returns The actor id, or null outside a matching scope.
 */
export function currentActorForOrg(orgId: string): string | null {
  const scope = storage.getStore();
  return scope?.orgId === orgId ? scope.actorId : null;
}
