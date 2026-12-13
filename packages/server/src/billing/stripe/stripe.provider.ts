import { ServiceUnavailableException, type Provider } from '@nestjs/common';
import Stripe from 'stripe';
import { stripeConfig, type StripeConfig } from '../billing.config.js';

/** Injection token for the configured Stripe client (fakeable in tests). */
export const STRIPE = Symbol('STRIPE');

export interface StripeContext {
  client: Stripe;
  config: StripeConfig;
}

/** Resolves the Stripe client lazily, so the server boots without payment keys. */
export class StripeAccessor {
  private ctx?: StripeContext;

  get(): StripeContext {
    if (this.ctx) return this.ctx;
    const config = stripeConfig();
    if (!config) throw new ServiceUnavailableException('Stripe is not set up on this server');
    this.ctx = { client: new Stripe(config.secretKey), config };
    return this.ctx;
  }
}

export const stripeProvider: Provider = { provide: STRIPE, useValue: new StripeAccessor() };
