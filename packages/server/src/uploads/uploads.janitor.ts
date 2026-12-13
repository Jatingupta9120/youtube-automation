import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { unlink } from 'node:fs/promises';
import { UploadSession } from '@youtube-automation/core';

const SWEEP_EVERY_MS = 60 * 60_000;

/**
 * Deletes uploads abandoned for a day (file + session). A completed session's
 * file belongs to its job, so only the session record goes. Safe to run on
 * several servers at once: each delete is conditional and repeat-safe.
 */
@Injectable()
export class UploadsJanitor implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UploadsJanitor.name);
  private timer?: NodeJS.Timeout;

  onModuleInit() {
    this.timer = setInterval(() => void this.sweep(), SWEEP_EVERY_MS);
    this.timer.unref();
    void this.sweep();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async sweep(): Promise<void> {
    try {
      const expired = await UploadSession.find({ expiresAt: { $lt: new Date() } }, { path: 1, status: 1 }).limit(500).lean().exec();
      for (const s of expired) {
        if (s.status !== 'completed') await unlink(s.path).catch(() => undefined);
        await UploadSession.deleteOne({ _id: s._id, expiresAt: { $lt: new Date() } }).exec();
      }
      if (expired.length) this.logger.log(`Removed ${expired.length} expired upload(s)`);
    } catch (err) {
      this.logger.warn(`Upload sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
