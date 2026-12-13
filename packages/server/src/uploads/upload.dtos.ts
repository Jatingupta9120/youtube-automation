import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { ClipSettingsDto } from '../clips/dto/clip-settings.dto.js';

export class CreateUploadDto {
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename!: string;

  @IsInt()
  @Min(1)
  sizeBytes!: number;
}

export class CompleteUploadDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => ClipSettingsDto)
  settings?: ClipSettingsDto;
}
