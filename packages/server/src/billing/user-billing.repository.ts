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
  razorpayPending?: { orderId: string; amount: number; createdAt: Date };
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd: boolean;
  /** True while a recurring (Stripe) subscription is live. Razorpay passes don't count: they can be extended. */
  hasSubscription: boolean;
}

export type ApplyResult = 'applied' | 'stale' | 'no_user';
export type GrantResult = { granted: true; until: Date } | { granted: false; reason: 'already_counted' | 'no_user' };

const DAY_MS = 86_400_000;

/** All User reads/writes billing needs — the only billing code that touches Mongo. */
@Injectable()
export class UserBillingRepository {
  async getProfile(userId: string): Promise<BillingProfile | null> {
    if (!isObjectId(userId)) return null;
    const user = await User.findById(userId, { email: 1, name: 1, plan: 1, billing: 1 }).lean().exec();
    if (!user) return null;
    const b = user.billing;
    const provider = (b?.provider as PaymentGatewayId | undefined) ?? (b?.stripeSubscriptionId ? 'stripe' : undefined);
    const pending = b?.razorpayPending;
    return {
      email: user.email,
      name: user.name ?? '',
      plan: user.plan ?? 'free',
      provider,
      stripeCustomerId: b?.stripeCustomerId ?? undefined,
      stripeSubscriptionId: b?.stripeSubscriptionId ?? undefined,
      razorpayPending:
        pending?.orderId && pending.amount && pending.createdAt
          ? { orderId: pending.orderId, amount: pending.amount, createdAt: pending.createdAt }
          : undefined,
      currentPeriodEnd: b?.currentPeriodEnd ?? undefined,
      cancelAtPeriodEnd: Boolean(b?.cancelAtPeriodEnd),
      hasSubscription: user.plan === 'pro' && provider === 'stripe' && Boolean(b?.stripeSubscriptionId),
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
   * Apply a Stripe subscription's current state. Idempotent: same state in →
   * same record out. A non-Pro state only downgrades the user if it is about
   * the subscription they currently have, so a late event for an old
   * subscription (or one replaced by a Razorpay pass) can't take away Pro.
   */
  async applySubscription(state: SubscriptionState): Promise<ApplyResult> {
    const who = isObjectId(state.userId)
      ? { _id: state.userId }
      : state.customerId
        ? { 'billing.stripeCustomerId': state.customerId }
        : { 'billing.stripeSubscriptionId': state.subscriptionId };
    if (!(await User.exists(who))) return 'no_user';

    const guard =
      state.plan === 'pro'
        ? {}
        : {
            $or: [
              { 'billing.stripeSubscriptionId': state.subscriptionId, 'billing.provider': { $ne: 'razorpay' } },
              { 'billing.stripeSubscriptionId': { $exists: false }, 'billing.provider': { $ne: 'razorpay' } },
            ],
          };

    const set: Record<string, unknown> = {
      plan: state.plan,
      'billing.provider': state.provider,
      'billing.stripeSubscriptionId': state.subscriptionId,
      'billing.status': state.status,
    };
    if (state.customerId) set['billing.stripeCustomerId'] = state.customerId;
    if (state.currentPeriodEnd) set['billing.currentPeriodEnd'] = state.currentPeriodEnd;
    if (state.cancelAtPeriodEnd !== undefined) set['billing.cancelAtPeriodEnd'] = state.cancelAtPeriodEnd;
    else if (state.plan === 'free') set['billing.cancelAtPeriodEnd'] = false;

    const res = await User.updateOne({ ...who, ...guard }, { $set: set }).exec();
    return res.matchedCount > 0 ? 'applied' : 'stale';
  }

  /**
   * Record an unpaid Razorpay order, only if the pending slot still holds
   * `expectedOrderId` (compare-and-set). False = another request won the race.
   */
  async setRazorpayPending(userId: string, expectedOrderId: string | undefined, pending: { orderId: string; amount: number }): Promise<boolean> {
    const res = await User.updateOne(
      { _id: userId, 'billing.razorpayPending.orderId': expectedOrderId ?? { $exists: false } },
      { $set: { 'billing.razorpayPending': { ...pending, createdAt: new Date() } } },
    ).exec();
    return res.modifiedCount > 0;
  }

  /**
   * Turn one captured Razorpay payment into `days` of Pro, at most once per
   * payment id (claim-once, in the same atomic update). Time is added to an
   * unexpired pass, so paying early never loses days.
   */
  async grantProPass(userId: string, paymentId: string, orderId: string, days: number): Promise<GrantResult> {
    if (!isObjectId(userId)) return { granted: false, reason: 'no_user' };
    const activePassEnd = {
      $cond: [
        {
          $and: [
            { $eq: ['$plan', 'pro'] },
            { $eq: ['$billing.provider', 'razorpay'] },
            { $gt: [{ $ifNull: ['$billing.currentPeriodEnd', new Date(0)] }, '$$NOW'] },
          ],
        },
        '$billing.currentPeriodEnd',
        '$$NOW',
      ],
    };
    const updated = await User.findOneAndUpdate(
      { _id: userId, 'billing.razorpayPaymentIds': { $ne: paymentId } },
      [
        {
          $set: {
            plan: 'pro',
            billing: {
              $mergeObjects: [
                { $ifNull: ['$billing', {}] },
                {
                  provider: 'razorpay',
                  status: 'active',
                  cancelAtPeriodEnd: true,
                  currentPeriodEnd: { $add: [activePassEnd, days * DAY_MS] },
                  razorpayPaymentIds: { $concatArrays: [{ $ifNull: ['$billing.razorpayPaymentIds', []] }, [paymentId]] },
                },
              ],
            },
          },
        },
      ],
      { new: true, projection: { billing: 1 } },
    )
      .lean()
      .exec();
    // That order is paid now: stop offering it (only if it's still the pending one).
    await User.updateOne({ _id: userId, 'billing.razorpayPending.orderId': orderId }, { $unset: { 'billing.razorpayPending': 1 } }).exec();
    if (updated?.billing?.currentPeriodEnd) return { granted: true, until: updated.billing.currentPeriodEnd };
    return { granted: false, reason: (await User.exists({ _id: userId })) ? 'already_counted' : 'no_user' };
  }

  /** Move users whose Razorpay pass has run out back to Free. Idempotent. */
  async expireProPasses(now = new Date()): Promise<number> {
    const res = await User.updateMany(
      { plan: 'pro', 'billing.provider': 'razorpay', 'billing.currentPeriodEnd': { $lte: now } },
      { $set: { plan: 'free', 'billing.status': 'expired' } },
    ).exec();
    return res.modifiedCount;
  }
}
