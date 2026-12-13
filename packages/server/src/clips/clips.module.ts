import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { ClipsController } from './clips.controller.js';
import { ClipsService } from './clips.service.js';
import { buildUploadOptions } from './upload.config.js';

@Module({
  // Factory (not static options) so env is read at boot, after validation in main.ts.
  imports: [MulterModule.registerAsync({ useFactory: buildUploadOptions })],
  controllers: [ClipsController],
  providers: [ClipsService],
  exports: [ClipsService],
})
export class ClipsModule {}
