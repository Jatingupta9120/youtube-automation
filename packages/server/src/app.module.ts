import { Module } from '@nestjs/common';
import { JobsModule } from './jobs/jobs.module.js';
import { ReviewModule } from './review/review.module.js';
import { ClipsModule } from './clips/clips.module.js';

@Module({
  imports: [JobsModule, ReviewModule, ClipsModule],
})
export class AppModule {}
