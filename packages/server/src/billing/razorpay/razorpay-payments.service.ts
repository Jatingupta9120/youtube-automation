import { BadRequestException, ForbiddenException, Inject, Injectable, Logger } from '@nestjs/common';
import { UserBillingRepository, type GrantResult } from '../user-billing.repository.js';
import { RAZORPAY, RazorpayApiError, notesOf, type RazorpayAccessor, type RazorpayPayment } from './razorpay.client.js';

/** Notes value marking orders created for a Pro pass (other orders on the account are ignored). */
export const PRO_PASS_PURPOSE = 'pro_pass';

export type ConfirmResult = GrantResult | { granted: false; reason: 'not_captured'; status: string } | { granted: false; reason: 'not_ours' };

/**
 * Turns a Razorpay payment into Pro time. Both the browser's verify call and
 * the webhook land here, in any order and any number of times: everything is
 * re-read from Razorpay (the source of truth) and the grant is claim-once per
 * payment id.
 */
@Injectable()
export class RazorpayPaymentsService {
  private readonly logger = new Logger(RazorpayPaymentsService.name);

  constructor(
    @Inject(RAZORPAY) private readonly razorpay: RazorpayAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {}

  /**
   * @param expect when the browser reports a payment: the order it paid and who is signed in.
   */
  async confirm(paymentId: string, expect?: { orderId: string; userId: string }): Promise<ConfirmResult> {
    const { client } = this.razorpay.get();
    let payment = await client.fetchPayment(paymentId);
    if (!payment.order_id) return { granted: false, reason: 'not_ours' };
    if (expect && payment.order_id !== expect.orderId) throw new BadRequestException('Payment does not belong to this order.');

    const order = await client.fetchOrder(payment.order_id);
    const notes = notesOf(order);
    if (notes.purpose !== PRO_PASS_PURPOSE || !notes.userId) return { granted: false, reason: 'not_ours' };
    if (expect && notes.userId !== expect.userId) throw new ForbiddenException('This payment belongs to another account.');
    if (payment.amount !== order.amount || payment.currency !== order.currency) {
      throw new BadRequestException('Payment amount does not match the order.');
    }

    if (payment.status === 'authorized') payment = await this.capture(payment);
    if (payment.status !== 'captured') return { granted: false, reason: 'not_captured', status: payment.status };

    // Days are read from the order, so changing the price later never changes what was already paid for.
    const days = Number(notes.days);
    if (!Number.isInteger(days) || days < 1) throw new BadRequestException('Order has no valid pass length.');
    const result = await this.users.grantProPass(notes.userId, payment.id, order.id, days);
    if (result.granted) this.logger.log(`Razorpay payment ${payment.id}: +${days} days Pro for user ${notes.userId} (until ${result.until.toISOString()})`);
    return result;
  }

  /** Accounts set to manual capture leave payments "authorized"; capture them. Repeat-safe. */
  private async capture(payment: RazorpayPayment): Promise<RazorpayPayment> {
    const { client } = this.razorpay.get();
    try {
      return await client.capturePayment(payment.id, payment.amount, payment.currency);
    } catch (err) {
      if (err instanceof RazorpayApiError && err.status === 400) return client.fetchPayment(payment.id); // already captured by a concurrent call
      throw err;
    }
  }
}
