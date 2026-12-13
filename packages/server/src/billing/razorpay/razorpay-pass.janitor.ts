import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { UserBillingRepository } from '../user-billing.repository.js';

const SWEEP_EVERY_MS = 10 * 60_000;

/**
 * Records expired Razorpay passes as Free. Quotas already treat an expired
 * pass as Free the moment it ends (isExpiredPass); this keeps the stored plan
 * in step. Safe on several servers at once (one conditional update).
 */
@Injectable()
export class RazorpayPassJanitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RazorpayPassJanitor.name);
  private timer?: NodeJS.Timeout;

  constructor(@Inject(UserBillingRepository) private readonly users: UserBillingRepository) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
    void this.sweep();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    try {
      const n = await this.users.expireProPasses();
      if (n) this.logger.log(`${n} Pro pass(es) ended → Free`);
    } catch (err) {
      this.logger.warn(`Pass sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
