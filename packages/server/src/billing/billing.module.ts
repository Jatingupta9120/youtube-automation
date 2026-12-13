import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { StripeWebhookService } from './stripe-webhook.service.js';
import { SubscriptionSyncService } from './subscription-sync.service.js';
import { UserBillingRepository } from './user-billing.repository.js';
import { stripeProvider } from './stripe.provider.js';

@Module({
  controllers: [BillingController],
  providers: [stripeProvider, UserBillingRepository, SubscriptionSyncService, StripeWebhookService, BillingService],
})
export class BillingModule {}
