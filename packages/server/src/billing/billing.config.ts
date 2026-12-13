import { loadEnv } from '@youtube-automation/core';

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  proPriceId: string;
  priceLabel: string;
}

export interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  proPlanId: string;
  priceLabel: string;
}

/** Stripe settings, or null when Stripe isn't set up. */
export function stripeConfig(): StripeConfig | null {
  const env = loadEnv();
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_PRO_PRICE_ID) return null;
  return {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
    proPriceId: env.STRIPE_PRO_PRICE_ID,
    priceLabel: env.PRO_PRICE_LABEL,
  };
}

/** Razorpay settings, or null when Razorpay isn't set up. */
export function razorpayConfig(): RazorpayConfig | null {
  const env = loadEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET || !env.RAZORPAY_WEBHOOK_SECRET || !env.RAZORPAY_PRO_PLAN_ID) return null;
  return {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    proPlanId: env.RAZORPAY_PRO_PLAN_ID,
    priceLabel: env.RAZORPAY_PRO_PRICE_LABEL,
  };
}

/** Payments are on when at least one gateway is configured; otherwise everyone stays on Free. */
export const isBillingConfigured = (): boolean => stripeConfig() !== null || razorpayConfig() !== null;
