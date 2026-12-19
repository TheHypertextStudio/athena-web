/**
 * The local API helpers the Northline seed calls through: authenticated JSON requests, demo-day
 * instants, and the local billing webhook that turns on Docket Pro.
 *
 * @remarks
 * Every helper here talks to a local dev stack only; {@link file://../collateral-seed.ts} refuses
 * any other origin before it calls them.
 */
import { UTC_OFFSET_HOURS } from './content';

export type Api = <T>(method: string, path: string, body?: unknown) => Promise<T>;
/** The UTC instant of a local `HH:MM` on the capture day. */
export function localInstant(time: string): string {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return new Date(Date.UTC(2026, 0, 6, hours + UTC_OFFSET_HOURS, minutes)).toISOString();
}

export function minutesBetween(start: string, end: string): number {
  return (Date.parse(localInstant(end)) - Date.parse(localInstant(start))) / 60_000;
}

export function idOf(ids: ReadonlyMap<string, string>, ref: string): string {
  const id = ids.get(ref);
  if (!id) throw new Error(`No record was created for ${ref}.`);
  return id;
}

/** Authenticated JSON calls under one API prefix, carrying the browser session. */
export function apiClient(
  apiOrigin: string,
  webOrigin: string,
  cookie: string,
  prefix = '/v1',
): Api {
  return async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${apiOrigin}${prefix}${path}`, {
      method,
      headers: {
        accept: 'application/json',
        cookie,
        origin: webOrigin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`${method} ${path} returned ${String(response.status)}: ${text}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  };
}

/**
 * Give the workspace the paid plan a production checkout would, so captures show Pro surfaces
 * rather than upgrade prompts. This is the same local billing webhook seed the mobile audit
 * fixture uses.
 */
export async function activateDocketPro(api: Api, apiOrigin: string, orgId: string): Promise<void> {
  const customerId = `northline-customer-${orgId}`;
  const createdAt = new Date().toISOString();
  const subscription = {
    id: `northline-subscription-${orgId}`,
    customerId,
    referenceId: orgId,
    status: 'active',
    currentPeriodEnd: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  };
  const events = [
    { type: 'checkout.completed', referenceId: orgId, customerId, createdAt },
    { type: 'subscription.updated', referenceId: orgId, customerId, createdAt, subscription },
  ];
  for (const event of events) {
    const response = await fetch(`${apiOrigin}/internal/billing/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: `${event.type}-${orgId}-${crypto.randomUUID()}`, ...event }),
    });
    if (!response.ok) {
      throw new Error(
        `Billing webhook returned ${String(response.status)}: ${await response.text()}`,
      );
    }
  }
  const billing = await api<{ products: { productKey: string; status: string }[] }>(
    'GET',
    `/orgs/${orgId}/billing`,
  );
  if (billing.products.find((p) => p.productKey === 'docket_pro')?.status !== 'active') {
    throw new Error('The local billing webhook did not activate Docket Pro for Northline.');
  }
}
