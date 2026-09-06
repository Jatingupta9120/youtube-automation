import { Module } from '@nestjs/common';
import { JobsModule } from './jobs/jobs.module.js';
import { ReviewModule } from './review/review.module.js';

@Module({
  imports: [JobsModule, ReviewModule],
})
export class AppModule {}
