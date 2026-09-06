import { IsInt, IsOptional, IsString, Min, MinLength } from 'class-validator';

export class CreateJobDto {
  @IsString()
  @MinLength(3)
  topic!: string;

  @IsOptional()
  @IsInt()
  @Min(10)
  targetLengthSec?: number;

  @IsOptional()
  @IsString()
  style?: string;
}
