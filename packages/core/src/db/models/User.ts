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
      /** Gateway of the current/last subscription. */
      provider: { type: String, enum: PAYMENT_GATEWAYS },
      stripeCustomerId: String,
      stripeSubscriptionId: String,
      razorpaySubscriptionId: String,
      /** Razorpay subscription created for a checkout that hasn't been paid yet (reused on double-clicks). */
      razorpayPending: { subscriptionId: String, shortUrl: String, createdAt: Date },
      status: String,
      currentPeriodEnd: Date,
      /** The user cancelled; Pro stays until currentPeriodEnd. */
      cancelAtPeriodEnd: Boolean,
    },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ 'billing.stripeCustomerId': 1 }, { sparse: true });
userSchema.index({ 'billing.razorpaySubscriptionId': 1 }, { sparse: true });

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
