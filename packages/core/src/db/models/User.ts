import { Schema, model, type InferSchemaType } from 'mongoose';
import { PLAN_IDS } from '../../saas/plans.js';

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
      stripeCustomerId: String,
      stripeSubscriptionId: String,
      status: String,
      currentPeriodEnd: Date,
    },
    lastLoginAt: Date,
  },
  { timestamps: true },
);

userSchema.index({ 'billing.stripeCustomerId': 1 }, { sparse: true });

export function startOfMonth(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
}

export type UserDocument = InferSchemaType<typeof userSchema>;
export const User = model('User', userSchema);
