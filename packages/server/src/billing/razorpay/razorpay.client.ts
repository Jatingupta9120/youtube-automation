import { ServiceUnavailableException, type Provider } from '@nestjs/common';
import { razorpayConfig, type RazorpayConfig } from '../billing.config.js';

const API = 'https://api.razorpay.com/v1';

/** The parts of a Razorpay subscription we read. */
export interface RazorpaySubscription {
  id: string;
  plan_id: string;
  status: string;
  current_end?: number | null;
  short_url?: string | null;
  notes?: Record<string, string> | unknown[];
}

export class RazorpayApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Minimal Razorpay REST client (Basic auth with key id + secret). */
export class RazorpayClient {
  constructor(private readonly config: RazorpayConfig) {}

  createSubscription(body: {
    plan_id: string;
    total_count: number;
    quantity: number;
    customer_notify: boolean;
    notes: Record<string, string>;
  }): Promise<RazorpaySubscription> {
    return this.call('POST', '/subscriptions', body);
  }

  fetchSubscription(id: string): Promise<RazorpaySubscription> {
    return this.call('GET', `/subscriptions/${encodeURIComponent(id)}`);
  }

  cancelSubscription(id: string, atCycleEnd: boolean): Promise<RazorpaySubscription> {
    return this.call('POST', `/subscriptions/${encodeURIComponent(id)}/cancel`, { cancel_at_cycle_end: atCycleEnd });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const auth = Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString('base64');
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } };
    if (!res.ok) throw new RazorpayApiError(res.status, `Razorpay: ${json.error?.description ?? `HTTP ${res.status}`}`);
    return json as T;
  }
}

/** Injection token for the configured Razorpay client (fakeable in tests). */
export const RAZORPAY = Symbol('RAZORPAY');

export interface RazorpayContext {
  client: RazorpayClient;
  config: RazorpayConfig;
}

/** Resolves the client lazily, so the server boots without Razorpay keys. */
export class RazorpayAccessor {
  private ctx?: RazorpayContext;

  get(): RazorpayContext {
    if (this.ctx) return this.ctx;
    const config = razorpayConfig();
    if (!config) throw new ServiceUnavailableException('Razorpay is not set up on this server');
    this.ctx = { client: new RazorpayClient(config), config };
    return this.ctx;
  }
}

export const razorpayProvider: Provider = { provide: RAZORPAY, useValue: new RazorpayAccessor() };
