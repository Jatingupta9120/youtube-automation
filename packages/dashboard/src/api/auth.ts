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
  subscription?: { status?: string; currentPeriodEnd?: string } | null;
}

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
  checkout: () => getJson<{ url: string }>('/api/billing/checkout', { method: 'POST' }),
  portal: () => getJson<{ url: string }>('/api/billing/portal', { method: 'POST' }),
  devLogin: (email: string) =>
    getJson<{ ok: true }>('/api/auth/dev-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
};
