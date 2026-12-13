import { Module } from '@nestjs/common';
import { JobsModule } from './jobs/jobs.module.js';
import { ReviewModule } from './review/review.module.js';
import { ClipsModule } from './clips/clips.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BillingModule } from './billing/billing.module.js';

@Module({
  imports: [AuthModule, BillingModule, JobsModule, ReviewModule, ClipsModule],
})
export class AppModule {}
