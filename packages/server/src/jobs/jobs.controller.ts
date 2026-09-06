import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import type { VideoJobStatus } from '@youtube-automation/core';
import { JobsService } from './jobs.service.js';
import { CreateJobDto } from './dto/create-job.dto.js';

@Controller('api/jobs')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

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
