import { BadRequestException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { razorpayConfig } from '../billing.config.js';
import type { CheckoutUser, ManageResult, PaymentGateway } from '../payment-gateway.js';
import { UserBillingRepository } from '../user-billing.repository.js';
import { RAZORPAY, type RazorpayAccessor } from './razorpay.client.js';
import { RazorpayWebhookService } from './razorpay-webhook.service.js';

/** An unpaid checkout link is reused for this long (double-clicks, back button). */
const PENDING_REUSE_MS = 30 * 60_000;
/** Monthly cycles before Razorpay ends the subscription (Razorpay requires a count). */
const TOTAL_CYCLES = 120;

/** Razorpay: UPI, Indian cards and netbanking, billed in INR. Hosted subscription link. */
@Injectable()
export class RazorpayGateway implements PaymentGateway {
  readonly id = 'razorpay' as const;
  readonly label = 'UPI / Indian cards (INR)';
  private readonly logger = new Logger(RazorpayGateway.name);

  constructor(
    @Inject(RAZORPAY) private readonly razorpay: RazorpayAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
    @Inject(RazorpayWebhookService) private readonly webhooks: RazorpayWebhookService,
  ) {}

  isConfigured(): boolean {
    return razorpayConfig() !== null;
  }

  priceLabel(): string {
    return razorpayConfig()?.priceLabel ?? '';
  }

  /**
   * Razorpay has no idempotency keys, so the natural key is "this user's
   * unpaid checkout": reuse it while fresh; otherwise create one and claim the
   * slot with compare-and-set. A request that loses the race cancels its own
   * subscription and returns the winner's link.
   */
  async checkout(user: CheckoutUser): Promise<{ url: string }> {
    const { client, config } = this.razorpay.get();
    const pending = (await this.users.getProfile(user.id))?.razorpayPending;
    if (pending && Date.now() - pending.createdAt.getTime() < PENDING_REUSE_MS) {
      const current = await client.fetchSubscription(pending.subscriptionId).catch(() => null);
      if (current?.status === 'created') return { url: pending.shortUrl };
    }

    const sub = await client.createSubscription({
      plan_id: config.proPlanId,
      total_count: TOTAL_CYCLES,
      quantity: 1,
      customer_notify: true,
      notes: { userId: user.id, email: user.email },
    });
    if (!sub.short_url) throw new ServiceUnavailableException('Razorpay did not return a payment link');

    const won = await this.users.setRazorpayPending(user.id, pending?.subscriptionId, { subscriptionId: sub.id, shortUrl: sub.short_url });
    if (won) return { url: sub.short_url };

    await client.cancelSubscription(sub.id, false).catch((err) => this.logger.warn(`Could not cancel duplicate ${sub.id}: ${err}`));
    const winner = (await this.users.getProfile(user.id))?.razorpayPending;
    if (!winner) throw new ServiceUnavailableException('Checkout is busy — try again.');
    return { url: winner.shortUrl };
  }

  /** Razorpay has no customer portal: cancel at the end of the paid period. Repeat-safe. */
  async manage(userId: string): Promise<ManageResult> {
    const { client } = this.razorpay.get();
    const profile = await this.users.getProfile(userId);
    if (!profile?.razorpaySubscriptionId) throw new BadRequestException('No Razorpay subscription found for this account.');
    const current = await client.fetchSubscription(profile.razorpaySubscriptionId);
    // Already scheduled (a repeat click) → nothing to do at Razorpay.
    if (!profile.cancelAtPeriodEnd && ['active', 'authenticated', 'pending'].includes(current.status)) {
      await client.cancelSubscription(current.id, true);
    }
    await this.users.markCancelAtPeriodEnd(userId);
    await this.webhooks.sync(current.id);
    return { cancelled: true, currentPeriodEnd: current.current_end ? new Date(current.current_end * 1000) : undefined };
  }

  handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    return this.webhooks.handle(rawBody, headers);
  }
}
