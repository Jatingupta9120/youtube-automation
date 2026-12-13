import { Body, Controller, HttpCode, Inject, Post, ValidationPipe } from '@nestjs/common';
import { IsString, Matches } from 'class-validator';
import { CurrentUser, type AuthUser } from '../../auth/auth.guard.js';
import { RazorpayGateway } from './razorpay.gateway.js';

class VerifyPaymentDto {
  @IsString()
  @Matches(/^order_[A-Za-z0-9]+$/)
  razorpay_order_id!: string;

  @IsString()
  @Matches(/^pay_[A-Za-z0-9]+$/)
  razorpay_payment_id!: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  razorpay_signature!: string;
}

/** Razorpay-only step: the payment window reports success here (field names as Razorpay sends them). */
@Controller('api/billing/razorpay')
export class RazorpayController {
  constructor(@Inject(RazorpayGateway) private readonly razorpay: RazorpayGateway) {}

  @Post('verify')
  @HttpCode(200)
  async verify(
    @CurrentUser() user: AuthUser,
    @Body(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, expectedType: VerifyPaymentDto })) dto: VerifyPaymentDto,
  ) {
    const result = await this.razorpay.verify(user.id, {
      orderId: dto.razorpay_order_id,
      paymentId: dto.razorpay_payment_id,
      signature: dto.razorpay_signature,
    });
    // A repeat of an already-counted payment is still a success for the browser.
    if (result.granted || result.reason === 'already_counted') return { ok: true, ...(result.granted ? { proUntil: result.until } : {}) };
    return { ok: false, reason: result.reason };
  }
}
