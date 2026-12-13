import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type Stripe from 'stripe';
import { processOnce } from '@youtube-automation/core';
import { STRIPE, type StripeAccessor } from './stripe.provider.js';
import { StripeSubscriptionSyncService } from './stripe-subscription-sync.service.js';

type EventHandler = (event: Stripe.Event) => Promise<void>;

/**
 * Verifies Stripe webhooks, dedupes them by event id, and dispatches to a
 * per-type handler. Add an event type by adding a registry entry (open/closed).
 */
@Injectable()
export class StripeWebhookService {
  private readonly handlers: Partial<Record<Stripe.Event['type'], EventHandler>>;

  constructor(
    @Inject(STRIPE) private readonly stripe: StripeAccessor,
    @Inject(StripeSubscriptionSyncService) private readonly subscriptions: StripeSubscriptionSyncService,
  ) {
    const syncFromSubscriptionEvent: EventHandler = (e) =>
      this.subscriptions.sync((e.data.object as Stripe.Subscription).id);
    this.handlers = {
      'checkout.session.completed': (e) => this.onCheckoutCompleted(e.data.object as Stripe.Checkout.Session),
      'customer.subscription.created': syncFromSubscriptionEvent,
      'customer.subscription.updated': syncFromSubscriptionEvent,
      'customer.subscription.deleted': syncFromSubscriptionEvent,
    };
  }

  async handle(rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    const event = this.verify(rawBody, signature);
    const handler = this.handlers[event.type];
    if (!handler) return; // not an event we act on
    await processOnce('stripe', event.id, event.type, () => handler(event));
  }

  private verify(rawBody: Buffer | undefined, signature: string | undefined): Stripe.Event {
    const { client, config } = this.stripe.get();
    if (!rawBody || !signature) throw new BadRequestException('Missing body or Stripe-Signature header');
    try {
      return client.webhooks.constructEvent(rawBody, signature, config.webhookSecret);
    } catch (err) {
      throw new BadRequestException(`Webhook signature verification failed: ${(err as Error).message}`);
    }
  }

  private async onCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
    const sub = session.subscription;
    const subscriptionId = typeof sub === 'string' ? sub : sub?.id;
    if (subscriptionId) await this.subscriptions.sync(subscriptionId);
  }
}
