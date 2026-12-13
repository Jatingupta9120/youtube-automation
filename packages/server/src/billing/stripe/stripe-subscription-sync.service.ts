import { Inject, Injectable, Logger } from '@nestjs/common';
import { STRIPE, type StripeAccessor } from './stripe.provider.js';
import { stripeSubscriptionState } from './stripe-subscription.js';
import { UserBillingRepository } from '../user-billing.repository.js';

/** Pulls a subscription's CURRENT state from Stripe and mirrors it onto the user. */
@Injectable()
export class StripeSubscriptionSyncService {
  private readonly logger = new Logger(StripeSubscriptionSyncService.name);

  constructor(
    @Inject(STRIPE) private readonly stripe: StripeAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {}

  /** Re-reads from Stripe instead of trusting the event payload, so out-of-order events are harmless. */
  async sync(subscriptionId: string): Promise<void> {
    const { client, config } = this.stripe.get();
    const subscription = await client.subscriptions.retrieve(subscriptionId);
    const state = stripeSubscriptionState(subscription, config.proPriceId);
    const result = await this.users.applySubscription(state);
    this.logger.log(`Stripe subscription ${state.subscriptionId} is ${state.status} → plan ${state.plan} (${result})`);
  }
}
