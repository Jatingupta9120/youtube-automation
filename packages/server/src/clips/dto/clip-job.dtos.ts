import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ClipSettingsDto } from './clip-settings.dto.js';

export class CreateClipJobDto {
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true }, { message: 'url must be an http(s) URL' })
  @MaxLength(2048)
  url!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => ClipSettingsDto)
  settings?: ClipSettingsDto;
}

export class ApproveClipDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];

  @IsOptional()
  @IsIn(['private', 'unlisted', 'public'])
  privacyStatus?: 'private' | 'unlisted' | 'public';

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reviewedBy!: string;
}

export class RejectClipDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  reviewedBy!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class RerenderClipDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  startSec?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  endSec?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  hook?: string;
}
