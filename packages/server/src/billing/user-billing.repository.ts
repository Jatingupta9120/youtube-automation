import { Injectable } from '@nestjs/common';
import { User, isObjectId, type PaymentGatewayId } from '@youtube-automation/core';
import type { SubscriptionState } from './subscription-state.js';

export interface BillingProfile {
  email: string;
  name: string;
  plan: string;
  provider?: PaymentGatewayId;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  razorpaySubscriptionId?: string;
  razorpayPending?: { subscriptionId: string; shortUrl: string; createdAt: Date };
  cancelAtPeriodEnd: boolean;
  /** True while a subscription (any gateway) is in a live state. */
  hasSubscription: boolean;
}

export type ApplyResult = 'applied' | 'stale' | 'no_user';

/** Subscription id field per gateway. */
const SUBSCRIPTION_FIELD: Record<PaymentGatewayId, string> = {
  stripe: 'billing.stripeSubscriptionId',
  razorpay: 'billing.razorpaySubscriptionId',
};

/** All User reads/writes billing needs — the only billing code that touches Mongo. */
@Injectable()
export class UserBillingRepository {
  async getProfile(userId: string): Promise<BillingProfile | null> {
    const user = await User.findById(userId, { email: 1, name: 1, plan: 1, billing: 1 }).lean().exec();
    if (!user) return null;
    const b = user.billing;
    const pending = b?.razorpayPending;
    return {
      email: user.email,
      name: user.name ?? '',
      plan: user.plan ?? 'free',
      provider: (b?.provider as PaymentGatewayId | undefined) ?? (b?.stripeSubscriptionId ? 'stripe' : undefined),
      stripeCustomerId: b?.stripeCustomerId ?? undefined,
      stripeSubscriptionId: b?.stripeSubscriptionId ?? undefined,
      razorpaySubscriptionId: b?.razorpaySubscriptionId ?? undefined,
      razorpayPending:
        pending?.subscriptionId && pending.shortUrl && pending.createdAt
          ? { subscriptionId: pending.subscriptionId, shortUrl: pending.shortUrl, createdAt: pending.createdAt }
          : undefined,
      cancelAtPeriodEnd: Boolean(b?.cancelAtPeriodEnd),
      hasSubscription: user.plan === 'pro' && Boolean(b?.stripeSubscriptionId || b?.razorpaySubscriptionId),
    };
  }

  /**
   * Store the Stripe customer id only if none is set yet (compare-and-set),
   * then return whichever id is stored — concurrent checkouts converge on one customer.
   */
  async attachStripeCustomer(userId: string, customerId: string): Promise<string> {
    await User.updateOne(
      { _id: userId, 'billing.stripeCustomerId': { $exists: false } },
      { $set: { 'billing.stripeCustomerId': customerId } },
    ).exec();
    const user = await User.findById(userId, { billing: 1 }).lean().exec();
    return user?.billing?.stripeCustomerId ?? customerId;
  }

  /**
   * Record a not-yet-paid Razorpay subscription, only if the pending slot still
   * holds `expectedPendingId` (compare-and-set). False = another request won.
   */
  async setRazorpayPending(
    userId: string,
    expectedPendingId: string | undefined,
    pending: { subscriptionId: string; shortUrl: string },
  ): Promise<boolean> {
    const res = await User.updateOne(
      {
        _id: userId,
        'billing.razorpayPending.subscriptionId': expectedPendingId ?? { $exists: false },
      },
      { $set: { 'billing.razorpayPending': { ...pending, createdAt: new Date() } } },
    ).exec();
    return res.modifiedCount > 0;
  }

  async markCancelAtPeriodEnd(userId: string): Promise<void> {
    await User.updateOne({ _id: userId }, { $set: { 'billing.cancelAtPeriodEnd': true } }).exec();
  }

  /**
   * Apply a subscription's current state. Idempotent: same state in → same
   * record out. A non-Pro state only downgrades the user if it is about the
   * subscription they currently have, so a late event for an old or other
   * gateway's subscription can't take away Pro.
   */
  async applySubscription(state: SubscriptionState): Promise<ApplyResult> {
    const field = SUBSCRIPTION_FIELD[state.provider];
    const who = isObjectId(state.userId)
      ? { _id: state.userId }
      : state.customerId
        ? { 'billing.stripeCustomerId': state.customerId }
        : { [field]: state.subscriptionId };
    if (!(await User.exists(who))) return 'no_user';

    const guard =
      state.plan === 'pro'
        ? {}
        : { $or: [{ [field]: state.subscriptionId }, { [field]: { $exists: false }, 'billing.provider': { $ne: otherProviderOf(state) } }] };

    const set: Record<string, unknown> = {
      plan: state.plan,
      'billing.provider': state.provider,
      [field]: state.subscriptionId,
      'billing.status': state.status,
    };
    if (state.customerId) set['billing.stripeCustomerId'] = state.customerId;
    if (state.currentPeriodEnd) set['billing.currentPeriodEnd'] = state.currentPeriodEnd;
    if (state.cancelAtPeriodEnd !== undefined) set['billing.cancelAtPeriodEnd'] = state.cancelAtPeriodEnd;
    else if (state.plan === 'free') set['billing.cancelAtPeriodEnd'] = false;

    const res = await User.updateOne({ ...who, ...guard }, { $set: set }).exec();
    if (state.provider === 'razorpay') {
      // That pending checkout has now been acted on: clear it (only if it is this one).
      await User.updateOne({ ...who, 'billing.razorpayPending.subscriptionId': state.subscriptionId }, { $unset: { 'billing.razorpayPending': 1 } }).exec();
    }
    return res.matchedCount > 0 ? 'applied' : 'stale';
  }
}

function otherProviderOf(state: SubscriptionState): PaymentGatewayId {
  return state.provider === 'stripe' ? 'razorpay' : 'stripe';
}
