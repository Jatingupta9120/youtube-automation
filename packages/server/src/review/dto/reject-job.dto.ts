import { IsOptional, IsString, MinLength } from 'class-validator';

export class RejectJobDto {
  @IsString()
  @MinLength(1)
  reviewedBy!: string;

  @IsOptional()
  @IsString()
  notes?: string;
}
