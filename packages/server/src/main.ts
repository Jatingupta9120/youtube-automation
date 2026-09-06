import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { connectMongo, loadEnv } from '@youtube-automation/core';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './middleware/errorHandler.js';

async function bootstrap() {
  const env = loadEnv();
  await connectMongo();

  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());

  await app.listen(env.PORT);
  Logger.log(`API server listening on http://localhost:${env.PORT}`, 'Bootstrap');
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
