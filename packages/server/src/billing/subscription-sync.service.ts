import { Inject, Injectable, Logger } from '@nestjs/common';
import { STRIPE, type StripeAccessor } from './stripe.provider.js';
import { subscriptionState } from './subscription-plan.js';
import { UserBillingRepository } from './user-billing.repository.js';

/** Pulls a subscription's CURRENT state from Stripe and mirrors it onto the user. */
@Injectable()
export class SubscriptionSyncService {
  private readonly logger = new Logger(SubscriptionSyncService.name);

  constructor(
    @Inject(STRIPE) private readonly stripe: StripeAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {}

  /** Re-reads from Stripe instead of trusting the event payload, so out-of-order events are harmless. */
  async sync(subscriptionId: string): Promise<void> {
    const { client, config } = this.stripe.get();
    const subscription = await client.subscriptions.retrieve(subscriptionId);
    const state = subscriptionState(subscription, config.proPriceId);
    const matched = await this.users.applySubscription(state);
    if (!matched) {
      this.logger.warn(`Subscription ${state.subscriptionId} (customer ${state.customerId}) matches no user`);
      return;
    }
    this.logger.log(`Subscription ${state.subscriptionId} is ${state.status} → plan ${state.plan}`);
  }
}
