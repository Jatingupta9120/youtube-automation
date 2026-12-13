import { Body, Controller, Get, Headers, HttpCode, Inject, Param, ParseIntPipe, Post, Put, Req, ValidationPipe } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser, type AuthUser } from '../auth/auth.guard.js';
import { parseIdempotencyKey } from '../common/idempotencyKey.js';
import { CompleteUploadDto, CreateUploadDto } from './upload.dtos.js';
import { UploadsService } from './uploads.service.js';

const body = (expectedType: new () => object) =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, expectedType });

/**
 * Resumable chunked upload:
 *   POST /api/uploads                     { filename, sizeBytes } → session (chunkBytes, received[])
 *   PUT  /api/uploads/:id/chunks/:index   raw bytes (application/octet-stream)
 *   GET  /api/uploads/:id                 which chunks the server has (resume)
 *   POST /api/uploads/:id/complete        { settings } → the clip job
 */
@Controller('api/uploads')
export class UploadsController {
  constructor(@Inject(UploadsService) private readonly uploads: UploadsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthUser | null,
    @Body(body(CreateUploadDto)) dto: CreateUploadDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.uploads.create(user, dto.filename, dto.sizeBytes, parseIdempotencyKey(idempotencyKey));
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser | null, @Param('id') id: string) {
    return this.uploads.get(user, id);
  }

  /** The body is streamed straight to disk; no body parser runs for application/octet-stream. */
  @Put(':id/chunks/:index')
  @HttpCode(200)
  putChunk(
    @CurrentUser() user: AuthUser | null,
    @Param('id') id: string,
    @Param('index', ParseIntPipe) index: number,
    @Req() req: Request,
  ) {
    return this.uploads.putChunk(user, id, index, Number(req.headers['content-length'] ?? -1), req);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: AuthUser | null, @Param('id') id: string, @Body(body(CompleteUploadDto)) dto: CompleteUploadDto) {
    return this.uploads.complete(user, id, dto.settings);
  }
}
