import type { PaymentGatewayId } from '@youtube-automation/core';

export interface CheckoutUser {
  id: string;
  email: string;
  name: string;
}

export type ManageResult = { url: string } | { cancelled: true; currentPeriodEnd?: Date };

/** What the browser needs to open Razorpay's payment window (the key id is public; the secret never leaves the server). */
export interface RazorpayCheckout {
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
  description: string;
  prefill: { name: string; email: string };
}

/** Either a hosted page to send the user to (Stripe), or an in-page payment window (Razorpay). */
export type CheckoutResult = { url: string } | { razorpay: RazorpayCheckout };

/**
 * One payment provider. Add a gateway by implementing this and registering it
 * in billing.module.ts; nothing else changes (open/closed).
 */
export interface PaymentGateway {
  readonly id: PaymentGatewayId;
  /** Shown to users choosing how to pay. */
  readonly label: string;
  isConfigured(): boolean;
  priceLabel(): string;
  /** Starts a payment. Safe to call repeatedly (double-clicks get the same payment). */
  checkout(user: CheckoutUser): Promise<CheckoutResult>;
  /** Self-service: a portal URL, or a cancellation at the end of the paid period. */
  manage(userId: string): Promise<ManageResult>;
  /** Verifies, dedupes and applies one webhook delivery. */
  handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void>;
}

export const PAYMENT_GATEWAY_LIST = Symbol('PAYMENT_GATEWAY_LIST');
