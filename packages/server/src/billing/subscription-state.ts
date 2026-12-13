import type { PlanId } from '@youtube-automation/core';

/** A recurring (Stripe) subscription's current state, in our terms. Razorpay sells prepaid passes instead. */
export interface SubscriptionState {
  provider: 'stripe';
  plan: PlanId;
  subscriptionId: string;
  /** Stripe only. */
  customerId?: string;
  status: string;
  currentPeriodEnd?: Date;
  /** Undefined when the gateway doesn't report it. */
  cancelAtPeriodEnd?: boolean;
  /** userId we stamped into the subscription at checkout, if present. */
  userId?: string;
}
