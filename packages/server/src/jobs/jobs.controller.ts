import { AdminOnly } from '../auth/auth.guard.js';
import { Body, Controller, Get, Inject, Param, Post, Query } from '@nestjs/common';
import type { VideoJobStatus } from '@youtube-automation/core';
import { JobsService } from './jobs.service.js';
import { CreateJobDto } from './dto/create-job.dto.js';

@AdminOnly()
@Controller('api/jobs')
export class JobsController {
  // Explicit @Inject token: tsx/esbuild (used for `dev`) doesn't emit TS's
  // decorator metadata that Nest normally uses to infer constructor
  // parameter types, so implicit type-based injection silently resolves to
  // undefined under `npm run dev`. Explicit tokens work under any transpiler.
  constructor(@Inject(JobsService) private readonly jobsService: JobsService) {}

  @Post()
  create(@Body() dto: CreateJobDto) {
    return this.jobsService.create(dto);
  }

  @Get()
  findAll(@Query('status') status?: VideoJobStatus) {
    return this.jobsService.findAll(status);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.jobsService.findOne(id);
  }
}
