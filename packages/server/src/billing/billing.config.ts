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
  /** Optional: without it webhooks are refused, and passes are granted from the browser's verify call alone. */
  webhookSecret: string;
  /** One Pro pass: this many paise buys this many days. */
  amountPaise: number;
  passDays: number;
  currency: 'INR';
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
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) return null;
  return {
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
    amountPaise: env.RAZORPAY_PRO_AMOUNT_PAISE,
    passDays: env.RAZORPAY_PRO_DAYS,
    currency: 'INR',
    priceLabel: env.RAZORPAY_PRO_PRICE_LABEL,
  };
}

/** Payments are on when at least one gateway is configured; otherwise everyone stays on Free. */
export const isBillingConfigured = (): boolean => stripeConfig() !== null || razorpayConfig() !== null;
