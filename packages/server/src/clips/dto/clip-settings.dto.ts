import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, Matches, Max, Min } from 'class-validator';
import { CAPTION_STYLES, CLIP_LIMITS, ZOOM_INTENSITIES, type CaptionStyle, type ZoomIntensity } from '@youtube-automation/core';

/** Every field optional — missing ones fall back to DEFAULT_CLIP_SETTINGS. */
export class ClipSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(CLIP_LIMITS.minClipCount)
  @Max(CLIP_LIMITS.maxClipCount)
  clipCount?: number;

  @IsOptional()
  @IsNumber()
  @Min(CLIP_LIMITS.absoluteMinClipSec)
  @Max(CLIP_LIMITS.absoluteMaxClipSec)
  minClipSec?: number;

  @IsOptional()
  @IsNumber()
  @Min(CLIP_LIMITS.absoluteMinClipSec)
  @Max(CLIP_LIMITS.absoluteMaxClipSec)
  maxClipSec?: number;

  /** ISO-639-1 code; omit for auto-detect. */
  @IsOptional()
  @Matches(/^[a-z]{2}$/, { message: 'language must be a 2-letter ISO-639-1 code' })
  language?: string;

  @IsOptional()
  @IsIn(CAPTION_STYLES)
  captionStyle?: CaptionStyle;

  @IsOptional()
  @IsIn(ZOOM_INTENSITIES)
  zoomIntensity?: ZoomIntensity;

  @IsOptional()
  @IsBoolean()
  showHook?: boolean;
}
