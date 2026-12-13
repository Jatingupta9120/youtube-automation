import { Injectable } from '@nestjs/common';
import { User, isObjectId } from '@youtube-automation/core';
import type { SubscriptionState } from './subscription-plan.js';

export interface BillingProfile {
  email: string;
  name: string;
  plan: string;
  customerId?: string;
  subscriptionId?: string;
}

/** All User reads/writes billing needs — the only billing code that touches Mongo. */
@Injectable()
export class UserBillingRepository {
  async getProfile(userId: string): Promise<BillingProfile | null> {
    const user = await User.findById(userId, { email: 1, name: 1, plan: 1, billing: 1 }).lean().exec();
    if (!user) return null;
    return {
      email: user.email,
      name: user.name ?? '',
      plan: user.plan ?? 'free',
      customerId: user.billing?.stripeCustomerId ?? undefined,
      subscriptionId: user.billing?.stripeSubscriptionId ?? undefined,
    };
  }

  /**
   * Store the Stripe customer id only if none is set yet (compare-and-set),
   * then return whichever id is stored — concurrent checkouts converge on one customer.
   */
  async attachCustomer(userId: string, customerId: string): Promise<string> {
    await User.updateOne(
      { _id: userId, 'billing.stripeCustomerId': { $exists: false } },
      { $set: { 'billing.stripeCustomerId': customerId } },
    ).exec();
    const user = await User.findById(userId, { billing: 1 }).lean().exec();
    return user?.billing?.stripeCustomerId ?? customerId;
  }

  /** Apply a subscription's current state. Idempotent: same state in → same record out. Returns false if no user matched. */
  async applySubscription(state: SubscriptionState): Promise<boolean> {
    const filter = isObjectId(state.userId)
      ? { _id: state.userId }
      : { 'billing.stripeCustomerId': state.customerId };
    const result = await User.updateOne(filter, {
      $set: {
        plan: state.plan,
        'billing.stripeCustomerId': state.customerId,
        'billing.stripeSubscriptionId': state.subscriptionId,
        'billing.status': state.status,
        ...(state.currentPeriodEnd ? { 'billing.currentPeriodEnd': state.currentPeriodEnd } : {}),
      },
    }).exec();
    return result.matchedCount > 0;
  }
}
