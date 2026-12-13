import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { processOnce } from '@youtube-automation/core';
import { UserBillingRepository } from '../user-billing.repository.js';
import { RAZORPAY, type RazorpayAccessor } from './razorpay.client.js';
import { razorpaySubscriptionState } from './razorpay-subscription.js';

interface RazorpayEvent {
  event: string;
  payload?: { subscription?: { entity?: { id?: string } } };
}

/** Every subscription lifecycle event is handled the same way: re-read and apply. */
const SUBSCRIPTION_EVENTS = new Set([
  'subscription.authenticated',
  'subscription.activated',
  'subscription.charged',
  'subscription.pending',
  'subscription.halted',
  'subscription.cancelled',
  'subscription.completed',
  'subscription.paused',
  'subscription.resumed',
  'subscription.updated',
]);

/**
 * Verifies Razorpay webhooks (HMAC-SHA256 of the raw body), dedupes them by
 * event id, and mirrors the subscription's CURRENT state (fetched from the
 * API, so order and repeats don't matter) onto the user.
 */
@Injectable()
export class RazorpayWebhookService {
  private readonly logger = new Logger(RazorpayWebhookService.name);

  constructor(
    @Inject(RAZORPAY) private readonly razorpay: RazorpayAccessor,
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {}

  async handle(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    const { config } = this.razorpay.get();
    const signature = headers['x-razorpay-signature'];
    if (!rawBody || !signature) throw new BadRequestException('Missing body or X-Razorpay-Signature header');
    if (!signatureMatches(rawBody, signature, config.webhookSecret)) {
      throw new BadRequestException('Webhook signature verification failed');
    }

    let event: RazorpayEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as RazorpayEvent;
    } catch {
      throw new BadRequestException('Webhook body is not JSON');
    }
    const subscriptionId = event.payload?.subscription?.entity?.id;
    if (!SUBSCRIPTION_EVENTS.has(event.event) || !subscriptionId) return; // not an event we act on

    // Razorpay sends X-Razorpay-Event-Id; fall back to the body hash (same delivery → same id).
    const eventId = headers['x-razorpay-event-id'] || createHash('sha256').update(rawBody).digest('hex');
    await processOnce('razorpay', eventId, event.event, () => this.sync(subscriptionId));
  }

  async sync(subscriptionId: string): Promise<void> {
    const { client, config } = this.razorpay.get();
    const state = razorpaySubscriptionState(await client.fetchSubscription(subscriptionId), config.proPlanId);
    const result = await this.users.applySubscription(state);
    this.logger.log(`Razorpay subscription ${state.subscriptionId} is ${state.status} → plan ${state.plan} (${result})`);
  }
}

function signatureMatches(rawBody: Buffer, signature: string, secret: string): boolean {
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
