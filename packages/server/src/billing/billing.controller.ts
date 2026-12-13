import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Req, ValidationPipe, type RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { IsIn, IsOptional } from 'class-validator';
import { PAYMENT_GATEWAYS, type PaymentGatewayId } from '@youtube-automation/core';
import { CurrentUser, Public, type AuthUser } from '../auth/auth.guard.js';
import { BillingService } from './billing.service.js';

class CheckoutDto {
  @IsOptional()
  @IsIn(PAYMENT_GATEWAYS)
  gateway?: PaymentGatewayId;
}

/** Visitor country from Cloudflare (absent when not behind Cloudflare). */
const countryOf = (req: Request) => req.header('cf-ipcountry') ?? undefined;

const headerMap = (req: Request): Record<string, string | undefined> =>
  Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]));

@Controller('api/billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}

  @Get('options')
  options(@Req() req: Request) {
    return { gateways: this.billing.options(countryOf(req)) };
  }

  @Post('checkout')
  @HttpCode(200)
  checkout(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, expectedType: CheckoutDto })) dto: CheckoutDto,
  ) {
    return this.billing.checkout(user, dto.gateway, countryOf(req));
  }

  /** Stripe: portal URL. Razorpay: cancels at the end of the paid period. */
  @Post('manage')
  @HttpCode(200)
  manage(@CurrentUser() user: AuthUser) {
    return this.billing.manage(user);
  }

  /** Kept for existing clients; same as manage. */
  @Post('portal')
  @HttpCode(200)
  portal(@CurrentUser() user: AuthUser) {
    return this.billing.manage(user);
  }

  /** Stripe → us (the URL already registered in Stripe). Authenticated by signature, not a session. */
  @Public()
  @Post('webhook')
  @HttpCode(200)
  async stripeWebhook(@Req() req: RawBodyRequest<Request>, @Headers('stripe-signature') _sig?: string) {
    await this.billing.handleWebhook('stripe', req.rawBody, headerMap(req));
    return { received: true };
  }

  /** /api/billing/webhook/razorpay (and /stripe). Authenticated by signature, not a session. */
  @Public()
  @Post('webhook/:gateway')
  @HttpCode(200)
  async webhook(@Param('gateway') gateway: string, @Req() req: RawBodyRequest<Request>) {
    await this.billing.handleWebhook(gateway, req.rawBody, headerMap(req));
    return { received: true };
  }
}
