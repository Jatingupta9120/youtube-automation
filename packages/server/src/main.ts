import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { connectMongo, ensureDir, loadEnv, mediaPaths } from '@youtube-automation/core';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './middleware/errorHandler.js';

async function bootstrap() {
  const env = loadEnv();
  await connectMongo();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());

  // Rendered reels, thumbnails and sources (local storage driver) at /media/<storageKey>.
  // serve-static handles Range requests (video seeking), answers only GET/HEAD,
  // and rejects path traversal; dotfiles and directory indexes are disabled.
  const mediaRoot = await ensureDir(mediaPaths.root());
  app.useStaticAssets(mediaRoot, {
    prefix: '/media/',
    index: false,
    dotfiles: 'deny',
    redirect: false,
    maxAge: '1h',
  });

  await app.listen(env.PORT);
  Logger.log(`API server listening on http://localhost:${env.PORT}`, 'Bootstrap');
  Logger.log(`Serving media from ${mediaRoot} at /media`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
