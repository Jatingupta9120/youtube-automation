import { createHmac, timingSafeEqual } from 'node:crypto';

/** Constant-time check that `signature` is the hex HMAC-SHA256 of `payload` under `secret`. */
function hmacMatches(payload: string | Buffer, signature: string, secret: string): boolean {
  const expected = Buffer.from(createHmac('sha256', secret).update(payload).digest('hex'));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Checkout success: Razorpay signs `order_id|payment_id` with the key secret. */
export const isValidPaymentSignature = (orderId: string, paymentId: string, signature: string, keySecret: string): boolean =>
  hmacMatches(`${orderId}|${paymentId}`, signature, keySecret);

/** Webhooks: Razorpay signs the raw request body with the webhook secret. */
export const isValidWebhookSignature = (rawBody: Buffer, signature: string, webhookSecret: string): boolean =>
  hmacMatches(rawBody, signature, webhookSecret);
