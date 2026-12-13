import type { SubscriptionState } from '../subscription-state.js';
import type { RazorpaySubscription } from './razorpay.client.js';

/**
 * Razorpay statuses that keep Pro: authenticated (mandate set, first charge
 * due), active, and pending (a renewal charge is being retried).
 */
const PRO_STATUSES: ReadonlySet<string> = new Set(['authenticated', 'active', 'pending']);

/** Pure mapping from a Razorpay subscription to what our User record should say. */
export function razorpaySubscriptionState(sub: RazorpaySubscription, proPlanId: string): SubscriptionState {
  const notes = sub.notes && !Array.isArray(sub.notes) ? sub.notes : {};
  return {
    provider: 'razorpay',
    plan: sub.plan_id === proPlanId && PRO_STATUSES.has(sub.status) ? 'pro' : 'free',
    subscriptionId: sub.id,
    status: sub.status,
    currentPeriodEnd: sub.current_end ? new Date(sub.current_end * 1000) : undefined,
    userId: typeof notes.userId === 'string' ? notes.userId : undefined,
  };
}
