import { createHmac } from 'node:crypto';
import type { RazorpayConfig } from '../../src/billing/billing.config.js';
import type { RazorpayAccessor, RazorpayOrder, RazorpayPayment } from '../../src/billing/razorpay/razorpay.client.js';
import { RazorpayApiError } from '../../src/billing/razorpay/razorpay.client.js';
import { TEST_KEY_SECRET, TEST_WEBHOOK_SECRET } from './testEnv.js';

export const FAKE_CONFIG: RazorpayConfig = {
  keyId: 'rzp_test_fake',
  keySecret: TEST_KEY_SECRET,
  webhookSecret: TEST_WEBHOOK_SECRET,
  amountPaise: 79_900,
  passDays: 30,
  currency: 'INR',
  priceLabel: '₹799 for 30 days',
};

/** In-memory stand-in for Razorpay's orders/payments API. Never touches the network. */
export class FakeRazorpay {
  readonly orders = new Map<string, RazorpayOrder>();
  readonly payments = new Map<string, RazorpayPayment>();
  ordersCreated = 0;
  captures = 0;
  config: RazorpayConfig = { ...FAKE_CONFIG };

  readonly client = {
    createOrder: async (body: { amount: number; currency: string; receipt: string; notes: Record<string, string> }) => {
      await new Promise((r) => setTimeout(r, 20)); // widen the race window for concurrency tests
      const order: RazorpayOrder = { id: `order_${++this.ordersCreated}`, status: 'created', ...body };
      this.orders.set(order.id, order);
      return { ...order };
    },
    fetchOrder: async (id: string) => ({ ...this.must(this.orders.get(id), id) }),
    fetchPayment: async (id: string) => ({ ...this.must(this.payments.get(id), id) }),
    capturePayment: async (id: string) => {
      const p = this.must(this.payments.get(id), id);
      if (p.status !== 'authorized') throw new RazorpayApiError(400, 'Razorpay: This payment has already been captured');
      this.captures++;
      p.status = 'captured';
      return { ...p };
    },
  };

  readonly accessor = { get: () => ({ client: this.client, config: this.config }) } as unknown as RazorpayAccessor;

  /** The customer pays `orderId` in the window: returns what Razorpay hands the browser. */
  pay(orderId: string, opts: { status?: string; paymentId?: string; amount?: number } = {}) {
    const order = this.must(this.orders.get(orderId), orderId);
    const id = opts.paymentId ?? `pay_${this.payments.size + 1}`;
    this.payments.set(id, { id, order_id: orderId, amount: opts.amount ?? order.amount, currency: order.currency, status: opts.status ?? 'captured' });
    if ((opts.status ?? 'captured') === 'captured') order.status = 'paid';
    return {
      orderId,
      paymentId: id,
      signature: createHmac('sha256', this.config.keySecret).update(`${orderId}|${id}`).digest('hex'),
    };
  }

  private must<T>(v: T | undefined, id: string): T {
    if (!v) throw new RazorpayApiError(400, `Razorpay: ${id} does not exist`);
    return v;
  }
}

/** A webhook delivery exactly as Razorpay would send it (signed raw body + headers). */
export function signedWebhook(event: string, paymentId: string, eventId?: string, secret = TEST_WEBHOOK_SECRET) {
  const rawBody = Buffer.from(JSON.stringify({ event, payload: { payment: { entity: { id: paymentId } } } }));
  const headers: Record<string, string | undefined> = {
    'x-razorpay-signature': createHmac('sha256', secret).update(rawBody).digest('hex'),
    'x-razorpay-event-id': eventId,
  };
  return { rawBody, headers };
}
