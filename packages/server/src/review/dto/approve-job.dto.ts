import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MinLength } from 'class-validator';

export class ApproveJobDto {
  @IsString()
  @MinLength(1)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsIn(['private', 'unlisted', 'public'])
  privacyStatus?: 'private' | 'unlisted' | 'public';

  @IsString()
  @MinLength(1)
  reviewedBy!: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
