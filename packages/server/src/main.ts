import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { connectMongo, ensureDir, loadEnv, mediaPaths } from '@youtube-automation/core';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './middleware/errorHandler.js';
import { mediaAccess } from './auth/mediaAccess.js';
import { serveDashboard } from './common/dashboard.js';

async function bootstrap() {
  const env = loadEnv();
  await connectMongo();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true }); // rawBody: Stripe webhook signatures
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());

  // Rendered reels, thumbnails and sources (local storage driver) at /media/<storageKey>.
  // serve-static handles Range requests (video seeking), answers only GET/HEAD,
  // and rejects path traversal; dotfiles and directory indexes are disabled.
  const mediaRoot = await ensureDir(mediaPaths.root());
  app.use('/media', mediaAccess); // saas: only the job's owner may fetch its files
  app.useStaticAssets(mediaRoot, {
    prefix: '/media/',
    index: false,
    dotfiles: 'deny',
    redirect: false,
    maxAge: '1h',
  });

  if (env.DASHBOARD_DIR) serveDashboard(app, env.DASHBOARD_DIR);

  if (env.APP_MODE === 'saas') app.set('trust proxy', 1); // behind a TLS-terminating reverse proxy
  await app.listen(env.PORT);
  Logger.log(`Mode: ${env.APP_MODE}`, 'Bootstrap');
  Logger.log(`API server listening on http://localhost:${env.PORT}`, 'Bootstrap');
  Logger.log(`Serving media from ${mediaRoot} at /media`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
