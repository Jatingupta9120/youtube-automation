import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { PAYMENT_GATEWAY_LIST, type PaymentGateway } from './payment-gateway.js';
import { UserBillingRepository } from './user-billing.repository.js';
import { razorpayProvider } from './razorpay/razorpay.client.js';
import { RazorpayController } from './razorpay/razorpay.controller.js';
import { RazorpayGateway } from './razorpay/razorpay.gateway.js';
import { RazorpayPassJanitor } from './razorpay/razorpay-pass.janitor.js';
import { RazorpayPaymentsService } from './razorpay/razorpay-payments.service.js';
import { RazorpayWebhookService } from './razorpay/razorpay-webhook.service.js';
import { StripeGateway } from './stripe/stripe.gateway.js';
import { StripeSubscriptionSyncService } from './stripe/stripe-subscription-sync.service.js';
import { StripeWebhookService } from './stripe/stripe-webhook.service.js';
import { stripeProvider } from './stripe/stripe.provider.js';

@Module({
  controllers: [BillingController, RazorpayController],
  providers: [
    UserBillingRepository,
    // Stripe (international)
    stripeProvider,
    StripeSubscriptionSyncService,
    StripeWebhookService,
    StripeGateway,
    // Razorpay (India): prepaid Pro passes via Standard Checkout
    razorpayProvider,
    RazorpayPaymentsService,
    RazorpayWebhookService,
    RazorpayGateway,
    RazorpayPassJanitor,
    // Registry: add a gateway here and nowhere else.
    {
      provide: PAYMENT_GATEWAY_LIST,
      useFactory: (...gateways: PaymentGateway[]) => gateways,
      inject: [StripeGateway, RazorpayGateway],
    },
    BillingService,
  ],
})
export class BillingModule {}
