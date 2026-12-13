import { ServiceUnavailableException, type Provider } from '@nestjs/common';
import Stripe from 'stripe';
import { billingConfig, type BillingConfig } from './billing.config.js';

/** Injection token for the configured Stripe client (fakeable in tests). */
export const STRIPE = Symbol('STRIPE');

export interface StripeContext {
  client: Stripe;
  config: BillingConfig;
}

/** Resolves the Stripe client lazily, so the server boots without payment keys. */
export class StripeAccessor {
  private ctx?: StripeContext;

  get(): StripeContext {
    if (this.ctx) return this.ctx;
    const config = billingConfig();
    if (!config) throw new ServiceUnavailableException('Payments are not set up on this server');
    this.ctx = { client: new Stripe(config.secretKey), config };
    return this.ctx;
  }
}

export const stripeProvider: Provider = { provide: STRIPE, useValue: new StripeAccessor() };
