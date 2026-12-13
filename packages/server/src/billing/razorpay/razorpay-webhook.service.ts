import { BadRequestException, Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { processOnce } from '@youtube-automation/core';
import { RAZORPAY, type RazorpayAccessor } from './razorpay.client.js';
import { RazorpayPaymentsService } from './razorpay-payments.service.js';
import { isValidWebhookSignature } from './razorpay-signature.js';

interface RazorpayEvent {
  event: string;
  payload?: { payment?: { entity?: { id?: string } } };
}

/** Events that can mean "a Pro pass was paid"; both are re-checked against the API. */
const PAYMENT_EVENTS = new Set(['payment.captured', 'payment.authorized', 'order.paid']);

/**
 * Backup path for when the browser closes before it reports the payment:
 * verifies the signature, dedupes by event id, then confirms the payment from
 * Razorpay's API (so a repeat or out-of-order delivery changes nothing).
 */
@Injectable()
export class RazorpayWebhookService {
  constructor(
    @Inject(RAZORPAY) private readonly razorpay: RazorpayAccessor,
    @Inject(RazorpayPaymentsService) private readonly payments: RazorpayPaymentsService,
  ) {}

  async handle(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    const { config } = this.razorpay.get();
    if (!config.webhookSecret) throw new ServiceUnavailableException('Razorpay webhooks are not set up on this server');
    const signature = headers['x-razorpay-signature'];
    if (!rawBody || !signature) throw new BadRequestException('Missing body or X-Razorpay-Signature header');
    if (!isValidWebhookSignature(rawBody, signature, config.webhookSecret)) {
      throw new BadRequestException('Webhook signature verification failed');
    }

    let event: RazorpayEvent;
    try {
      event = JSON.parse(rawBody.toString('utf8')) as RazorpayEvent;
    } catch {
      throw new BadRequestException('Webhook body is not JSON');
    }
    const paymentId = event.payload?.payment?.entity?.id;
    if (!PAYMENT_EVENTS.has(event.event) || !paymentId) return; // not an event we act on

    // Razorpay sends X-Razorpay-Event-Id; fall back to the body hash (same delivery → same id).
    const eventId = headers['x-razorpay-event-id'] || createHash('sha256').update(rawBody).digest('hex');
    await processOnce('razorpay', eventId, event.event, async () => {
      await this.payments.confirm(paymentId);
    });
  }
}
