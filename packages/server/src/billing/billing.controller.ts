import { Controller, Headers, HttpCode, Inject, Post, Req, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, Public, type AuthUser } from '../auth/auth.guard.js';
import { BillingService } from './billing.service.js';
import { StripeWebhookService } from './stripe-webhook.service.js';

@Controller('api/billing')
export class BillingController {
  constructor(
    @Inject(BillingService) private readonly billing: BillingService,
    @Inject(StripeWebhookService) private readonly webhooks: StripeWebhookService,
  ) {}

  @Post('checkout')
  @HttpCode(200)
  checkout(@CurrentUser() user: AuthUser) {
    return this.billing.createCheckout(user);
  }

  @Post('portal')
  @HttpCode(200)
  portal(@CurrentUser() user: AuthUser) {
    return this.billing.createPortal(user);
  }

  /** Stripe → us. Authenticated by the Stripe-Signature header, not a session. */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async webhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') signature?: string) {
    await this.webhooks.handle(req.rawBody, signature);
    return { received: true };
  }
}
