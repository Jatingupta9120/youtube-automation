import { BadRequestException, ConflictException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { appUrl } from '../common/appUrl.js';
import type { AuthUser } from '../auth/auth.guard.js';
import { STRIPE, type StripeAccessor } from './stripe.provider.js';
import { UserBillingRepository } from './user-billing.repository.js';

/** Double-clicks within this window reuse the same Checkout session (Stripe idempotency key). */
const CHECKOUT_DEDUPE_WINDOW_MS = 10 * 60_000;

/** User-initiated billing actions: start a Pro checkout, open the self-service portal. */
@Injectable()
export class BillingService {
  constructor(
    @Inject(STRIPE) private readonly stripe: StripeAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {}

  async createCheckout(actor: AuthUser): Promise<{ url: string }> {
    const { client, config } = this.stripe.get();
    const profile = await this.users.getProfile(actor.id);
    if (!profile) throw new BadRequestException('User not found');
    if (profile.plan === 'pro' && profile.subscriptionId) {
      throw new ConflictException('You are already on Pro — use "Manage subscription" to change it.');
    }

    const customerId = await this.ensureCustomer(actor.id, profile.email, profile.name);
    const window = Math.floor(Date.now() / CHECKOUT_DEDUPE_WINDOW_MS);
    const session = await client.checkout.sessions.create(
      {
        mode: 'subscription',
        customer: customerId,
        client_reference_id: actor.id,
        line_items: [{ price: config.proPriceId, quantity: 1 }],
        subscription_data: { metadata: { userId: actor.id } },
        allow_promotion_codes: true,
        success_url: appUrl('/billing?status=success'),
        cancel_url: appUrl('/billing?status=cancelled'),
      },
      { idempotencyKey: `checkout-${actor.id}-${config.proPriceId}-${window}` },
    );
    if (!session.url) throw new ServiceUnavailableException('Stripe did not return a checkout URL');
    return { url: session.url };
  }

  async createPortal(actor: AuthUser): Promise<{ url: string }> {
    const { client } = this.stripe.get();
    const profile = await this.users.getProfile(actor.id);
    if (!profile?.customerId) throw new BadRequestException('No subscription yet — upgrade first.');
    const portal = await client.billingPortal.sessions.create({ customer: profile.customerId, return_url: appUrl('/billing') });
    return { url: portal.url };
  }

  /** One Stripe customer per user, even under concurrent checkouts (idempotency key + compare-and-set). */
  private async ensureCustomer(userId: string, email: string, name: string): Promise<string> {
    const existing = (await this.users.getProfile(userId))?.customerId;
    if (existing) return existing;
    const { client } = this.stripe.get();
    const customer = await client.customers.create(
      { email, name: name || undefined, metadata: { userId } },
      { idempotencyKey: `customer-${userId}` },
    );
    return this.users.attachCustomer(userId, customer.id);
  }
}
