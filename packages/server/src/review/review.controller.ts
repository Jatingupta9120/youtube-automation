import { AdminOnly } from '../auth/auth.guard.js';
import { Body, Controller, Inject, Param, Post } from '@nestjs/common';
import { ReviewService } from './review.service.js';
import { ApproveJobDto } from './dto/approve-job.dto.js';
import { RejectJobDto } from './dto/reject-job.dto.js';

@AdminOnly()
@Controller('api/jobs')
export class ReviewController {
  constructor(@Inject(ReviewService) private readonly reviewService: ReviewService) {}

  @Post(':id/approve')
  approve(@Param('id') id: string, @Body() dto: ApproveJobDto) {
    return this.reviewService.approve(id, dto);
  }

  @Post(':id/reject')
  reject(@Param('id') id: string, @Body() dto: RejectJobDto) {
    return this.reviewService.reject(id, dto);
  }
}
