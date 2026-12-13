import type { PaymentGatewayId } from '@youtube-automation/core';

export interface CheckoutUser {
  id: string;
  email: string;
  name: string;
}

export type ManageResult = { url: string } | { cancelled: true; currentPeriodEnd?: Date };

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
  /** Returns a hosted payment page to send the user to. Safe to call repeatedly. */
  checkout(user: CheckoutUser): Promise<{ url: string }>;
  /** Self-service: a portal URL, or a cancellation at the end of the paid period. */
  manage(userId: string): Promise<ManageResult>;
  /** Verifies, dedupes and applies one webhook delivery. */
  handleWebhook(rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void>;
}

export const PAYMENT_GATEWAY_LIST = Symbol('PAYMENT_GATEWAY_LIST');
