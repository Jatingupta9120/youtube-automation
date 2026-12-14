import type { RazorpayCheckoutOptions, RazorpaySuccess } from './razorpayCheckout';
import type { PrivacyStatus } from './clips';
export interface PlanInfo {
  id: 'free' | 'pro';
  label: string;
  monthlyMinutes: number;
  maxSourceMinutes: number;
  maxClips: number;
  maxActiveJobs: number;
}

export interface AppConfig {
  mode: 'local' | 'saas';
  googleLogin: boolean;
  devLogin: boolean;
  billing: boolean;
  proPriceLabel: string;
  plans: PlanInfo[];
  youtubeDefaultPrivacy: PrivacyStatus;
  legal: LegalInfo;
}

/** Who runs the service; filled from server settings into the legal pages. */
export interface LegalInfo {
  businessName: string;
  supportEmail: string;
  country: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  avatarUrl?: string;
  role: 'user' | 'admin';
  plan: string;
}

export interface Session {
  mode: 'local' | 'saas';
  user: SessionUser | null;
  usage?: { plan: PlanInfo; minutesUsed: number; minutesRemaining: number };
  subscription?: {
    provider: PaymentGatewayId;
    status?: string;
    currentPeriodEnd?: string;
    cancelAtPeriodEnd?: boolean;
  } | null;
}

export type PaymentGatewayId = 'stripe' | 'razorpay';

export interface GatewayOption {
  id: PaymentGatewayId;
  label: string;
  priceLabel: string;
  recommended: boolean;
}

export type ManageResult = { url: string } | { cancelled: true; currentPeriodEnd?: string };

export type CheckoutResult = { url: string } | { razorpay: RazorpayCheckoutOptions };

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin', ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { message?: string }).message ?? `Request failed (${res.status})`);
  return body as T;
}

export const authApi = {
  config: () => getJson<AppConfig>('/api/config'),
  me: () => getJson<Session>('/api/auth/me'),
  logout: () => getJson<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  billingOptions: () => getJson<{ gateways: GatewayOption[] }>('/api/billing/options'),
  checkout: (gateway: PaymentGatewayId) =>
    getJson<CheckoutResult>('/api/billing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gateway }),
    }),
  manage: () => getJson<ManageResult>('/api/billing/manage', { method: 'POST' }),
  verifyRazorpay: (payment: RazorpaySuccess) =>
    getJson<{ ok: boolean; proUntil?: string; reason?: string }>('/api/billing/razorpay/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payment),
    }),
  devLogin: (email: string) =>
    getJson<{ ok: true }>('/api/auth/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
};
