import { loadEnv } from '@youtube-automation/core';

export interface BillingConfig {
  secretKey: string;
  webhookSecret: string;
  proPriceId: string;
}

/** Stripe settings, or null when payments aren't configured (everyone stays on Free). */
export function billingConfig(): BillingConfig | null {
  const env = loadEnv();
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET || !env.STRIPE_PRO_PRICE_ID) return null;
  return { secretKey: env.STRIPE_SECRET_KEY, webhookSecret: env.STRIPE_WEBHOOK_SECRET, proPriceId: env.STRIPE_PRO_PRICE_ID };
}

export const isBillingConfigured = (): boolean => billingConfig() !== null;
