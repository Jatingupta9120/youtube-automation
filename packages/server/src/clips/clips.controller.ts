import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { unlink } from 'node:fs/promises';
import { ClipsService } from './clips.service.js';
import { CurrentUser, type AuthUser } from '../auth/auth.guard.js';
import { ClipSettingsDto } from './dto/clip-settings.dto.js';
import { ApproveClipDto, CreateClipJobDto, RejectClipDto, RerenderClipDto } from './dto/clip-job.dtos.js';

/**
 * Explicit DTO type per body: tsx/esbuild (used by `npm run dev`) emits no
 * `design:paramtypes` metadata, so the global ValidationPipe can't see the
 * DTO class and would silently skip validation. `expectedType` makes
 * validation independent of the transpiler.
 */
const body = (expectedType: new () => object) =>
  new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, expectedType });

@Controller('api/clip-jobs')
export class ClipsController {
  constructor(@Inject(ClipsService) private readonly clips: ClipsService) {}

  @Post()
  create(
    @CurrentUser() user: AuthUser | null,
    @Body(body(CreateClipJobDto)) dto: CreateClipJobDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.clips.createFromUrl(user, dto.url, dto.settings, parseIdempotencyKey(idempotencyKey));
  }

  /** multipart/form-data: `file` (video) + optional `settings` (JSON string). */
  @Post('upload')
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @CurrentUser() user: AuthUser | null,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('settings') settingsRaw?: string,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    if (!file) throw new BadRequestException('Missing "file" field with a video');
    let settings: ClipSettingsDto | undefined;
    let key: string | undefined;
    try {
      settings = await parseSettings(settingsRaw);
      key = parseIdempotencyKey(idempotencyKey);
    } catch (err) {
      await unlink(file.path).catch(() => undefined);
      throw err;
    }
    return this.clips.createFromUpload(user, file, settings, key);
  }

  @Get()
  findAll(@CurrentUser() user: AuthUser | null) {
    return this.clips.findAll(user);
  }

  @Get(':id')
  findOne(@CurrentUser() user: AuthUser | null, @Param('id') id: string) {
    return this.clips.findOne(user, id);
  }

  @Post(':id/retry')
  @HttpCode(200)
  retry(@CurrentUser() user: AuthUser | null, @Param('id') id: string) {
    return this.clips.retry(user, id);
  }

  @Post(':id/clips/:index/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser | null, @Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Body(body(ApproveClipDto)) dto: ApproveClipDto) {
    return this.clips.approveClip(user, id, index, dto);
  }

  @Post(':id/clips/:index/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser | null, @Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Body(body(RejectClipDto)) dto: RejectClipDto) {
    return this.clips.rejectClip(user, id, index, dto);
  }

  @Post(':id/clips/:index/rerender')
  @HttpCode(200)
  rerender(@CurrentUser() user: AuthUser | null, @Param('id') id: string, @Param('index', ParseIntPipe) index: number, @Body(body(RerenderClipDto)) dto: RerenderClipDto) {
    return this.clips.rerenderClip(user, id, index, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser | null, @Param('id') id: string) {
    return this.clips.remove(user, id);
  }
}

async function parseSettings(raw?: string): Promise<ClipSettingsDto | undefined> {
  if (raw === undefined || raw === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new BadRequestException('settings must be a JSON object string');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new BadRequestException('settings must be a JSON object');
  }
  const dto = plainToInstance(ClipSettingsDto, parsed);
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  if (errors.length > 0) {
    const messages = errors.flatMap((e) => Object.values(e.constraints ?? {}).map((m) => `settings.${m}`));
    throw new BadRequestException(messages);
  }
  return dto;
}

/** Optional Idempotency-Key header: 8–128 URL-safe chars (a UUID is ideal). */
function parseIdempotencyKey(raw?: string): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(raw)) {
    throw new BadRequestException('Idempotency-Key must be 8–128 characters of A–Z, a–z, 0–9, "-" or "_"');
  }
  return raw;
}
