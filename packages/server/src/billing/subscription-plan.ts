import type Stripe from 'stripe';
import type { PlanId } from '@youtube-automation/core';

/** Subscription states that keep Pro features (past_due = Stripe is still retrying the card). */
const PRO_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set(['active', 'trialing', 'past_due']);

export interface SubscriptionState {
  plan: PlanId;
  customerId: string;
  subscriptionId: string;
  status: Stripe.Subscription.Status;
  currentPeriodEnd?: Date;
  /** userId we stamped into subscription metadata at checkout, if present. */
  userId?: string;
}

/** Pure mapping from a Stripe subscription to what our User record should say. */
export function subscriptionState(sub: Stripe.Subscription, proPriceId: string): SubscriptionState {
  const hasProPrice = sub.items.data.some((item) => item.price.id === proPriceId);
  const periodEnd = sub.items.data[0]?.current_period_end;
  return {
    plan: hasProPrice && PRO_STATUSES.has(sub.status) ? 'pro' : 'free',
    customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscriptionId: sub.id,
    status: sub.status,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : undefined,
    userId: sub.metadata?.userId,
  };
}
