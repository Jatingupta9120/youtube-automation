import type Stripe from 'stripe';
import type { SubscriptionState } from '../subscription-state.js';

/** Subscription states that keep Pro features (past_due = Stripe is still retrying the card). */
const PRO_STATUSES: ReadonlySet<Stripe.Subscription.Status> = new Set(['active', 'trialing', 'past_due']);

/** Pure mapping from a Stripe subscription to what our User record should say. */
export function stripeSubscriptionState(sub: Stripe.Subscription, proPriceId: string): SubscriptionState {
  const hasProPrice = sub.items.data.some((item) => item.price.id === proPriceId);
  const periodEnd = sub.items.data[0]?.current_period_end;
  return {
    provider: 'stripe',
    plan: hasProPrice && PRO_STATUSES.has(sub.status) ? 'pro' : 'free',
    customerId: typeof sub.customer === 'string' ? sub.customer : sub.customer.id,
    subscriptionId: sub.id,
    status: sub.status,
    currentPeriodEnd: periodEnd ? new Date(periodEnd * 1000) : undefined,
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    userId: sub.metadata?.userId,
  };
}
