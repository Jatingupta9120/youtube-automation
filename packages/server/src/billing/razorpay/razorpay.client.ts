import { ServiceUnavailableException, type Provider } from '@nestjs/common';
import { razorpayConfig, type RazorpayConfig } from '../billing.config.js';

const API = 'https://api.razorpay.com/v1';

type Notes = Record<string, string> | unknown[];

/** The parts of a Razorpay order we read. status: created → attempted → paid. */
export interface RazorpayOrder {
  id: string;
  amount: number;
  currency: string;
  status: string;
  receipt?: string | null;
  notes?: Notes;
}

/** The parts of a Razorpay payment we read. status: created → authorized → captured (or failed/refunded). */
export interface RazorpayPayment {
  id: string;
  order_id?: string | null;
  amount: number;
  currency: string;
  status: string;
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
  constructor(private readonly config: Pick<RazorpayConfig, 'keyId' | 'keySecret'>) {}

  createOrder(body: { amount: number; currency: string; receipt: string; notes: Record<string, string> }): Promise<RazorpayOrder> {
    return this.call('POST', '/orders', body);
  }

  fetchOrder(id: string): Promise<RazorpayOrder> {
    return this.call('GET', `/orders/${encodeURIComponent(id)}`);
  }

  fetchPayment(id: string): Promise<RazorpayPayment> {
    return this.call('GET', `/payments/${encodeURIComponent(id)}`);
  }

  capturePayment(id: string, amount: number, currency: string): Promise<RazorpayPayment> {
    return this.call('POST', `/payments/${encodeURIComponent(id)}/capture`, { amount, currency });
  }

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const auth = Buffer.from(`${this.config.keyId}:${this.config.keySecret}`).toString('base64');
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: { description?: string } | string };
    if (!res.ok) {
      const detail = typeof json.error === 'string' ? json.error : json.error?.description;
      throw new RazorpayApiError(res.status, `Razorpay: ${detail ?? `HTTP ${res.status}`}`);
    }
    return json as T;
  }
}

/** Read the string notes we stamped on an order (Razorpay returns [] when there are none). */
export function notesOf(entity: { notes?: Notes }): Record<string, string> {
  return entity.notes && !Array.isArray(entity.notes) ? entity.notes : {};
}

/** Injection token for the configured Razorpay client (fakeable in tests). */
export const RAZORPAY = Symbol('RAZORPAY');

export interface RazorpayContext {
  client: Pick<RazorpayClient, 'createOrder' | 'fetchOrder' | 'fetchPayment' | 'capturePayment'>;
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
