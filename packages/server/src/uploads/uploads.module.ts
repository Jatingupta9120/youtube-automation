import { Module } from '@nestjs/common';
import { ClipsModule } from '../clips/clips.module.js';
import { UploadsController } from './uploads.controller.js';
import { UploadsJanitor } from './uploads.janitor.js';
import { UploadsService } from './uploads.service.js';

@Module({
  imports: [ClipsModule],
  controllers: [UploadsController],
  providers: [UploadsService, UploadsJanitor],
})
export class UploadsModule {}
