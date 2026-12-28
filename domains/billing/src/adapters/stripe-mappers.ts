import type Stripe from 'stripe';

import {
  isProductKey,
  type BillingEvent,
  type BillingEventType,
  type CheckoutSessionInput,
  type Subscription,
  type SubscriptionStatus,
} from '../contracts';

/** Reference to an expanded Stripe object carrying only its id. */
export interface StripeIdRef {
  readonly id?: string;
}

/** Single Stripe subscription item holding the billing period end. */
export interface StripeSubscriptionItemView {
  readonly current_period_end?: number;
}

/** Collection envelope for Stripe subscription items. */
export interface StripeSubscriptionItemsView {
  readonly object?: string;
  readonly data?: readonly StripeSubscriptionItemView[];
  readonly has_more?: boolean;
  readonly url?: string;
}

/** Discount source wrapper holding an optional coupon id or expanded coupon. */
export interface StripeDiscountSourceView {
  readonly coupon?: string | StripeIdRef | null;
}

/** Expanded Stripe discount entry attached to a subscription. */
export interface StripeDiscountView {
  readonly id?: string;
  readonly source?: StripeDiscountSourceView | null;
}

/** The Stripe subscription fields Docket reads while normalizing billing state. */
export interface StripeSubscriptionView {
  /** Stripe object discriminator. */
  readonly object: 'subscription';
  /** Stripe subscription id. */
  readonly id: string;
  /** Stripe customer id or expanded customer. */
  readonly customer?: string | StripeIdRef | null;
  /** Raw Stripe subscription status. */
  readonly status: string;
  /** Docket reference metadata, when present. */
  readonly metadata?: Record<string, string> | null;
  /** Subscription items; dahlia stores the period end on the first item. */
  readonly items?: StripeSubscriptionItemsView;
  /** Trial end unix timestamp, or null when absent. */
  readonly trial_end?: number | null;
  /** Whether cancellation is scheduled for the end of the current period. */
  readonly cancel_at_period_end?: boolean;
  /** Explicit cancellation timestamp used by current Stripe portal cancellations. */
  readonly cancel_at?: number | null;
  /** Expanded provider discounts when subscription reconciliation requests them. */
  readonly discounts?: readonly (string | StripeDiscountView)[];
}

/** Dahlia invoice parent subscription details carrying subscription metadata. */
export interface StripeParentSubscriptionDetailsView {
  readonly subscription?: string | StripeIdRef | null;
  readonly metadata?: Record<string, string> | null;
}

/** Dahlia invoice parent wrapper carrying subscription details. */
export interface StripeEventParentView {
  readonly subscription_details?: StripeParentSubscriptionDetailsView | null;
}

/** Non-subscription Stripe event object fields Docket reads. */
export interface StripeEventObjectView {
  /** Stripe object discriminator. */
  readonly object?: string;
  /** Stripe object id, when present. */
  readonly id?: string;
  /** Docket reference metadata, when present. */
  readonly metadata?: Record<string, string> | null;
  /** Checkout session client reference id. */
  readonly client_reference_id?: string | null;
  /** Stripe customer id or expanded customer. */
  readonly customer?: string | StripeIdRef | null;
  /** Stripe subscription id or expanded subscription. */
  readonly subscription?: string | StripeIdRef | null;
  /** Dahlia invoice parent details that carry subscription metadata. */
  readonly parent?: StripeEventParentView | null;
}

/** Stripe event data envelope wrapping the normalized object view. */
export interface StripeEventDataView {
  readonly object: StripeSubscriptionView | StripeEventObjectView;
}

/** The Stripe event fields Docket maps into billing events. */
export interface StripeEventView {
  /** Stripe event id. */
  readonly id: string;
  /** Stripe event type string. */
  readonly type: string;
  /** Event creation unix timestamp. */
  readonly created: number;
  /** Stripe event data envelope. */
  readonly data: StripeEventDataView;
}

function isSubscriptionObject(
  object: StripeEventView['data']['object'],
): object is StripeSubscriptionView {
  return object.object === 'subscription';
}

/**
 * Map a Stripe subscription status onto the port's {@link SubscriptionStatus}.
 *
 * @param stripeStatus - The raw Stripe `Subscription.status`.
 * @returns the port-level lifecycle status.
 */
export function toStatus(stripeStatus: string): SubscriptionStatus {
  switch (stripeStatus) {
    case 'trialing':
      return 'trialing';
    case 'active':
      return 'active';
    case 'past_due':
    case 'unpaid':
    case 'incomplete':
      return 'past_due';
    default:
      return 'canceled';
  }
}

/**
 * Map a Stripe webhook `event.type` onto the port's {@link BillingEventType}.
 *
 * @remarks
 * Returns `null` for event types Docket does not model. `customer.subscription.updated`
 * is disambiguated by the subscription's mapped status.
 *
 * @param stripeType - The Stripe `Event.type`.
 * @param mappedStatus - The port status of the event's subscription, when present.
 * @returns the port event type, or `null` when the event is not modeled.
 */
export function mapEventType(
  stripeType: string,
  mappedStatus?: SubscriptionStatus,
): BillingEventType | null {
  switch (stripeType) {
    case 'checkout.session.completed':
      return 'checkout.completed';
    case 'customer.subscription.created':
      return 'subscription.created';
    case 'customer.subscription.trial_will_end':
      return 'subscription.trial_will_end';
    case 'customer.subscription.deleted':
      return 'subscription.canceled';
    case 'invoice.payment_failed':
      return 'subscription.past_due';
    case 'invoice.paid':
      return 'subscription.paid';
    case 'invoice.payment_action_required':
      return 'subscription.payment_action_required';
    case 'customer.subscription.updated':
      return mappedStatus === 'past_due' ? 'subscription.past_due' : 'subscription.updated';
    default:
      return null;
  }
}

function extractProductKey(
  metadata: Record<string, string> | null | undefined,
): Subscription['productKey'] {
  const raw = metadata?.['productKey'];
  return raw && isProductKey(raw) ? raw : undefined;
}

function extractDiscounts(discounts: StripeSubscriptionView['discounts']): {
  readonly discountIds: string[];
  readonly couponIds: string[];
} {
  const discountIds = (discounts ?? []).flatMap((discount) =>
    typeof discount === 'string' ? [discount] : discount.id ? [discount.id] : [],
  );
  const couponIds = (discounts ?? []).flatMap((discount) => {
    if (typeof discount === 'string') return [];
    const coupon = discount.source?.coupon;
    if (typeof coupon === 'string') return [coupon];
    return coupon?.id ? [coupon.id] : [];
  });
  return { discountIds, couponIds };
}

/**
 * Map a Stripe `Subscription` object onto the port's {@link Subscription}.
 *
 * @remarks
 * Pure. The `referenceId` is taken from the subscription `metadata`. In the dahlia API
 * `current_period_end` lives on the subscription **items**, read from the first item.
 *
 * @param sub - The Stripe subscription.
 * @param fallbackReferenceId - Reference id to use when the subscription has no metadata.
 */
export function toSubscription(
  sub: StripeSubscriptionView,
  fallbackReferenceId?: string,
): Subscription {
  const referenceId = sub.metadata?.['referenceId'] ?? fallbackReferenceId ?? '';
  const productKey = extractProductKey(sub.metadata);
  const customerId =
    typeof sub.customer === 'string' ? sub.customer : (sub.customer?.id ?? undefined);
  const periodEndUnix = sub.items?.data?.[0]?.current_period_end ?? 0;
  const cancellationUnix = sub.cancel_at ?? null;
  const accessEndUnix = cancellationUnix ?? periodEndUnix;
  const { discountIds, couponIds } = extractDiscounts(sub.discounts);
  return {
    id: sub.id,
    ...(customerId ? { customerId } : {}),
    referenceId,
    ...(productKey ? { productKey } : {}),
    status: toStatus(sub.status),
    currentPeriodEnd: new Date(accessEndUnix * 1000).toISOString(),
    cancelAtPeriodEnd: (sub.cancel_at_period_end ?? false) || cancellationUnix !== null,
    ...(discountIds.length > 0 ? { discountIds } : {}),
    ...(couponIds.length > 0 ? { couponIds } : {}),
    ...(sub.trial_end ? { trialEnd: new Date(sub.trial_end * 1000).toISOString() } : {}),
  };
}

/**
 * Parse an `apiBase` override (e.g. for `stripe-mock`) into the SDK's host/port/protocol.
 *
 * @remarks
 * Returns an empty object for an absent/blank base so the SDK keeps its live defaults.
 *
 * @param apiBase - An absolute URL such as `http://localhost:12111`.
 * @throws {Error} When `apiBase` is present but not a valid absolute URL.
 */
export function parseApiBase(apiBase: string | undefined): {
  protocol?: 'http' | 'https';
  host?: string;
  port?: number;
} {
  if (!apiBase || apiBase.trim().length === 0) return {};
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    throw new Error(`RealStripeGateway: invalid apiBase override (not an absolute URL).`);
  }
  const protocol = url.protocol === 'http:' ? 'http' : 'https';
  const result: { protocol?: 'http' | 'https'; host?: string; port?: number } = {
    protocol,
    host: url.hostname,
  };
  if (url.port) result.port = Number(url.port);
  return result;
}

/**
 * Build the shared `subscription`-mode session params for a checkout (pure).
 *
 * @param input - The checkout input.
 * @param price - The resolved Stripe price id.
 * @param trialDays - The free-trial length in days.
 */
export function buildBaseCheckoutParams(
  input: CheckoutSessionInput,
  price: string,
  trialDays: number,
): Stripe.Checkout.SessionCreateParams {
  return {
    mode: 'subscription',
    line_items: [{ price, quantity: 1 }],
    client_reference_id: input.referenceId,
    ...(input.customerId
      ? {
          customer: input.customerId,
          customer_update: { address: 'auto', name: 'auto' },
        }
      : input.customerEmail
        ? { customer_email: input.customerEmail }
        : {}),
    automatic_tax: { enabled: true },
    billing_address_collection: 'required',
    tax_id_collection: { enabled: true },
    payment_method_collection: 'always',
    ...(input.couponId ? { discounts: [{ coupon: input.couponId }] } : {}),
    subscription_data: {
      ...((input.trialDays ?? trialDays) > 0
        ? { trial_period_days: input.trialDays ?? trialDays }
        : {}),
      metadata: {
        referenceId: input.referenceId,
        ...(input.productKey ? { productKey: input.productKey } : {}),
      },
    },
    metadata: {
      referenceId: input.referenceId,
      ...(input.productKey ? { productKey: input.productKey } : {}),
    },
  };
}

/**
 * Normalize a verified Stripe {@link Stripe.Event} into a port {@link BillingEvent}.
 *
 * @remarks
 * Pure. Returns `null` for event types Docket does not consume.
 *
 * @param event - A verified Stripe event.
 */
export function mapStripeEvent(event: StripeEventView): BillingEvent | null {
  const object = event.data.object;
  let subscription: Subscription | undefined;
  let referenceId: string;
  if (isSubscriptionObject(object)) {
    subscription = toSubscription(object);
    referenceId = subscription.referenceId;
  } else {
    referenceId =
      object.parent?.subscription_details?.metadata?.['referenceId'] ??
      object.metadata?.['referenceId'] ??
      object.client_reference_id ??
      '';
  }
  const type = mapEventType(event.type, subscription?.status);
  if (!type) return null;
  const customerId = providerId(object.customer);
  const subscriptionId = !isSubscriptionObject(object)
    ? providerId(object.parent?.subscription_details?.subscription ?? object.subscription)
    : undefined;
  return {
    id: event.id,
    type,
    referenceId,
    ...(customerId ? { customerId } : {}),
    ...(subscriptionId ? { subscriptionId } : {}),
    ...(subscription ? { subscription } : {}),
    createdAt: new Date(event.created * 1000).toISOString(),
  };
}

/** Read an id from a Stripe expandable field. */
function providerId(
  value: string | { readonly id?: string } | null | undefined,
): string | undefined {
  if (typeof value === 'string') return value;
  return value?.id;
}
