import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { razorpayConfig } from '../billing.config.js';
import type { CheckoutResult, CheckoutUser, ManageResult, PaymentGateway } from '../payment-gateway.js';
import { UserBillingRepository } from '../user-billing.repository.js';
import { RAZORPAY, type RazorpayAccessor, type RazorpayOrder } from './razorpay.client.js';
import { PRO_PASS_PURPOSE, RazorpayPaymentsService, type ConfirmResult } from './razorpay-payments.service.js';
import { isValidPaymentSignature } from './razorpay-signature.js';
import { RazorpayWebhookService } from './razorpay-webhook.service.js';

/** An unpaid order is reused for this long (double-clicks, closing and reopening the window). */
const PENDING_REUSE_MS = 30 * 60_000;

/**
 * Razorpay Standard Checkout (UPI, Indian cards, netbanking; INR): each
 * payment buys a prepaid Pro pass that doesn't auto-renew; paying again extends it.
 */
@Injectable()
export class RazorpayGateway implements PaymentGateway {
  readonly id = 'razorpay' as const;
  readonly label = 'UPI / Indian cards (INR)';

  constructor(
    @Inject(RAZORPAY) private readonly razorpay: RazorpayAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
    @Inject(RazorpayPaymentsService) private readonly payments: RazorpayPaymentsService,
    @Inject(RazorpayWebhookService) private readonly webhooks: RazorpayWebhookService,
  ) {}

  isConfigured(): boolean {
    return razorpayConfig() !== null;
  }

  priceLabel(): string {
    return razorpayConfig()?.priceLabel ?? '';
  }

  /**
   * Razorpay orders have no idempotency key, so the natural key is "this
   * user's unpaid order": reuse it while fresh and at today's price;
   * otherwise create one and claim the slot with compare-and-set. A request
   * that loses the race returns the winner's order (an unused order simply expires).
   */
  async checkout(user: CheckoutUser): Promise<CheckoutResult> {
    const { client, config } = this.razorpay.get();
    const pending = (await this.users.getProfile(user.id))?.razorpayPending;
    if (pending && pending.amount === config.amountPaise && Date.now() - pending.createdAt.getTime() < PENDING_REUSE_MS) {
      const current = await client.fetchOrder(pending.orderId).catch(() => null);
      if (current && current.status !== 'paid') return this.window(current, user);
    }

    const order = await client.createOrder({
      amount: config.amountPaise,
      currency: config.currency,
      receipt: `pro-${user.id}-${Date.now().toString(36)}`.slice(0, 40),
      notes: { purpose: PRO_PASS_PURPOSE, userId: user.id, days: String(config.passDays) },
    });
    if (await this.users.setRazorpayPending(user.id, pending?.orderId, { orderId: order.id, amount: order.amount })) {
      return this.window(order, user);
    }
    const winner = (await this.users.getProfile(user.id))?.razorpayPending;
    return this.window(winner ? await client.fetchOrder(winner.orderId) : order, user);
  }

  /** The browser's report after a successful payment: check Razorpay's signature, then confirm from the API. */
  async verify(userId: string, p: { orderId: string; paymentId: string; signature: string }): Promise<ConfirmResult> {
    const { config } = this.razorpay.get();
    if (!isValidPaymentSignature(p.orderId, p.paymentId, p.signature, config.keySecret)) {
      throw new BadRequestException('Payment signature verification failed.');
    }
    return this.payments.confirm(p.paymentId, { orderId: p.orderId, userId });
  }

  /** A pass doesn't renew, so there is nothing to cancel. */
  async manage(): Promise<ManageResult> {
    throw new BadRequestException('Razorpay Pro passes do not renew automatically, so there is nothing to cancel.');
  }

  handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    return this.webhooks.handle(rawBody, headers);
  }

  private window(order: RazorpayOrder, user: CheckoutUser): CheckoutResult {
    const { config } = this.razorpay.get();
    return {
      razorpay: {
        keyId: config.keyId,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        description: `Pro for ${config.passDays} days`,
        prefill: { name: user.name, email: user.email },
      },
    };
  }
}
