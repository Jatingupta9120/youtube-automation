import type { PaymentGatewayId, PlanId } from '@youtube-automation/core';

/** A subscription's current state as any gateway reports it, in our terms. */
export interface SubscriptionState {
  provider: PaymentGatewayId;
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
