import { loadEnv } from '../config/env.js';

export const PLAN_IDS = ['free', 'pro'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export interface PlanLimits {
  id: PlanId;
  label: string;
  /** Source-video minutes a user can process per billing period. */
  monthlyMinutes: number;
  /** Longest single source video accepted. */
  maxSourceMinutes: number;
  /** Most reels per job. */
  maxClips: number;
  /** Jobs that may be in progress at once. */
  maxActiveJobs: number;
  /** Highlight provider name for this plan's jobs (see resolveHighlightProvider). */
  highlightProvider: string;
}

/** Plan limits for hosted (APP_MODE=saas) users. Local mode has no plans. */
export function getPlan(id: PlanId | string | undefined): PlanLimits {
  const env = loadEnv();
  if (id === 'pro') {
    return {
      id: 'pro',
      label: 'Pro',
      monthlyMinutes: 600,
      maxSourceMinutes: 180,
      maxClips: 20,
      maxActiveJobs: 3,
      highlightProvider: env.PLAN_PRO_HIGHLIGHT,
    };
  }
  return {
    id: 'free',
    label: 'Free',
    monthlyMinutes: 60,
    maxSourceMinutes: 30,
    maxClips: 5,
    maxActiveJobs: 1,
    highlightProvider: env.PLAN_FREE_HIGHLIGHT,
  };
}

export const isSaas = (): boolean => loadEnv().APP_MODE === 'saas';

/** Payment gateways a subscription can come from. Razorpay serves India, Stripe everyone else. */
export const PAYMENT_GATEWAYS = ['stripe', 'razorpay'] as const;
export type PaymentGatewayId = (typeof PAYMENT_GATEWAYS)[number];
