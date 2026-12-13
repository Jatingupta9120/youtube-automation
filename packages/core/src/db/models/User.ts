import { Schema, model, type InferSchemaType } from 'mongoose';
import { PAYMENT_GATEWAYS, PLAN_IDS } from '../../saas/plans.js';

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, default: '' },
    avatarUrl: String,
    googleId: { type: String, index: true, sparse: true },
    role: { type: String, enum: ['user', 'admin'], default: 'user' },
    plan: { type: String, enum: PLAN_IDS, default: 'free' },
    /** Usage in the current billing period (calendar month for free users, subscription period for paid). */
    usage: {
      periodStart: { type: Date, default: () => startOfMonth(new Date()) },
      minutesUsed: { type: Number, default: 0 },
    },
    billing: {
      /** Gateway of the current/last payment: stripe = monthly subscription, razorpay = prepaid Pro pass. */
      provider: { type: String, enum: PAYMENT_GATEWAYS },
      stripeCustomerId: String,
      stripeSubscriptionId: String,
      /** Razorpay payments already turned into Pro time (claim-once: a payment is never counted twice). */
      razorpayPaymentIds: { type: [String], default: undefined },
      /** Razorpay order created for a checkout that hasn't been paid yet (reused on double-clicks). */
      razorpayPending: { orderId: String, amount: Number, createdAt: Date },
      status: String,
      /** Stripe: end of the paid period. Razorpay: when the Pro pass runs out. */
      currentPeriodEnd: Date,
      /** Pro ends at currentPeriodEnd instead of renewing (cancelled Stripe plan, or any Razorpay pass). */
      cancelAtPeriodEnd: Boolean,
    },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ 'billing.stripeCustomerId': 1 }, { sparse: true });
userSchema.index({ 'billing.provider': 1, 'billing.currentPeriodEnd': 1 }, { sparse: true });

/** A prepaid (Razorpay) Pro pass whose time is up: Pro no longer applies, even before the sweep records it. */
export function isExpiredPass(user: { plan?: string | null; billing?: { provider?: string | null; currentPeriodEnd?: Date | null } | null }, now = new Date()): boolean {
  const b = user.billing;
  return user.plan === 'pro' && b?.provider === 'razorpay' && !!b.currentPeriodEnd && b.currentPeriodEnd <= now;
}

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
