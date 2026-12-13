import { Module } from '@nestjs/common';
import { JobsModule } from './jobs/jobs.module.js';
import { ReviewModule } from './review/review.module.js';
import { ClipsModule } from './clips/clips.module.js';
import { AuthModule } from './auth/auth.module.js';

@Module({
  imports: [AuthModule, JobsModule, ReviewModule, ClipsModule],
})
export class AppModule {}
