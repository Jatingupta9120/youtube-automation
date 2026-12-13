import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { PAYMENT_GATEWAYS, type PaymentGatewayId } from '@youtube-automation/core';
import type { AuthUser } from '../auth/auth.guard.js';
import { PAYMENT_GATEWAY_LIST, type CheckoutResult, type ManageResult, type PaymentGateway } from './payment-gateway.js';
import { UserBillingRepository } from './user-billing.repository.js';

/** Visitors from these countries are offered Razorpay first (UPI, INR). */
const RAZORPAY_COUNTRIES = new Set(['IN']);

export interface GatewayOption {
  id: PaymentGatewayId;
  label: string;
  priceLabel: string;
  recommended: boolean;
}

/** Picks the right gateway for each user action; the gateways do the provider-specific work. */
@Injectable()
export class BillingService {
  private readonly gateways: Map<PaymentGatewayId, PaymentGateway>;

  constructor(
    @Inject(PAYMENT_GATEWAY_LIST) gateways: PaymentGateway[],
    @Inject(UserBillingRepository) private readonly users: UserBillingRepository,
  ) {
    this.gateways = new Map(gateways.map((g) => [g.id, g]));
  }

  /** Configured gateways, the one suited to the visitor's country first. */
  options(country?: string): GatewayOption[] {
    const preferred = this.preferredFor(country);
    return [...this.gateways.values()]
      .filter((g) => g.isConfigured())
      .map((g) => ({ id: g.id, label: g.label, priceLabel: g.priceLabel(), recommended: g.id === preferred }))
      .sort((a, b) => Number(b.recommended) - Number(a.recommended));
  }

  async checkout(actor: AuthUser, requested: PaymentGatewayId | undefined, country?: string): Promise<CheckoutResult> {
    const profile = await this.users.getProfile(actor.id);
    if (!profile) throw new NotFoundException('User not found');
    if (profile.hasSubscription) {
      throw new ConflictException('You already have a Pro subscription — use "Manage subscription" to change it.');
    }
    const gateway = this.configured(requested ?? this.preferredFor(country));
    return gateway.checkout({ id: actor.id, email: profile.email, name: profile.name });
  }

  async manage(actor: AuthUser): Promise<ManageResult> {
    const profile = await this.users.getProfile(actor.id);
    if (!profile?.provider) throw new BadRequestException('No subscription yet — upgrade first.');
    return this.configured(profile.provider).manage(actor.id);
  }

  async handleWebhook(gatewayId: string, rawBody: Buffer | undefined, headers: Record<string, string | undefined>): Promise<void> {
    if (!(PAYMENT_GATEWAYS as readonly string[]).includes(gatewayId)) throw new NotFoundException('Unknown payment gateway');
    return this.configured(gatewayId as PaymentGatewayId).handleWebhook(rawBody, headers);
  }

  /** Razorpay for India when it's set up; otherwise whichever gateway is configured, Stripe first. */
  private preferredFor(country?: string): PaymentGatewayId {
    const razorpay = this.gateways.get('razorpay')?.isConfigured();
    const stripe = this.gateways.get('stripe')?.isConfigured();
    if (razorpay && (RAZORPAY_COUNTRIES.has((country ?? '').toUpperCase()) || !stripe)) return 'razorpay';
    return 'stripe';
  }

  private configured(id: PaymentGatewayId): PaymentGateway {
    const gateway = this.gateways.get(id);
    if (!gateway?.isConfigured()) throw new ServiceUnavailableException('That payment method is not available right now.');
    return gateway;
  }
}
