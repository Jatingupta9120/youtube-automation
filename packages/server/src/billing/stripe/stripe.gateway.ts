import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { stripeConfig } from '../billing.config.js';
import { appUrl } from '../../common/appUrl.js';
import type { CheckoutUser, ManageResult, PaymentGateway } from '../payment-gateway.js';
import { UserBillingRepository } from '../user-billing.repository.js';
import { STRIPE, type StripeAccessor } from './stripe.provider.js';
import { StripeWebhookService } from './stripe-webhook.service.js';

/** Double-clicks within this window reuse the same Checkout session (Stripe idempotency key). */
const CHECKOUT_DEDUPE_WINDOW_MS = 10 * 60_000;

/** Stripe: international cards, billed in USD. Hosted Checkout + Customer Portal. */
@Injectable()
export class StripeGateway implements PaymentGateway {
  readonly id = 'stripe' as const;
  readonly label = 'Card (international, USD)';

  constructor(
    @Inject(STRIPE) private readonly stripe: StripeAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
    @Inject(StripeWebhookService) private readonly webhooks: StripeWebhookService,
  ) {}

  isConfigured(): boolean {
    return stripeConfig() !== null;
  }

  priceLabel(): string {
    return stripeConfig()?.priceLabel ?? '';
  }

  async checkout(user: CheckoutUser): Promise<{ url: string }> {
    const { client, config } = this.stripe.get();
    const customerId = await this.ensureCustomer(user);
    const window = Math.floor(Date.now() / CHECKOUT_DEDUPE_WINDOW_MS);
    const session = await client.checkout.sessions.create(
      {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: user.id,
        line_items: [{ price: config.proPriceId, quantity: 1 }],
        subscription_data: { metadata: { userId: user.id } },
        allow_promotion_codes: true,
        success_url: appUrl('/billing?status=success'),
        cancel_url: appUrl('/billing?status=cancelled'),
      },
      { idempotencyKey: `checkout-${user.id}-${config.proPriceId}-${window}` },
    );
    if (!session.url) throw new ServiceUnavailableException('Stripe did not return a checkout URL');
    return { url: session.url };
  }

  async manage(userId: string): Promise<ManageResult> {
    const { client } = this.stripe.get();
    const profile = await this.users.getProfile(userId);
    if (!profile?.stripeCustomerId) throw new ServiceUnavailableException('No Stripe subscription found for this account.');
    const portal = await client.billingPortal.sessions.create({ customer: profile.stripeCustomerId, return_url: appUrl('/billing') });
    return { url: portal.url };
  }

  handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    return this.webhooks.handle(rawBody, headers['stripe-signature']);
  }

  /** One Stripe customer per user, even under concurrent checkouts (idempotency key + compare-and-set). */
  private async ensureCustomer(user: CheckoutUser): Promise<string> {
    const existing = (await this.users.getProfile(user.id))?.stripeCustomerId;
    if (existing) return existing;
    const { client } = this.stripe.get();
    const customer = await client.customers.create(
      { email: user.email, name: user.name || undefined, metadata: { userId: user.id } },
      { idempotencyKey: `customer-${user.id}` },
    );
    return this.users.attachStripeCustomer(user.id, customer.id);
  }
}
