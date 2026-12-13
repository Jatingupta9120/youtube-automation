import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

const API_PREFIXES = ['/api/', '/media/'];

/**
 * Serve the built single-page dashboard from the API server (production), so
 * one origin serves UI + API + media and cookies/OAuth just work. Unknown
 * non-API GETs fall back to index.html for client-side routing.
 */
export function serveDashboard(app: NestExpressApplication, dir: string): void {
  const root = resolve(dir);
  const indexHtml = join(root, 'index.html');
  if (!existsSync(indexHtml)) {
    Logger.warn(`DASHBOARD_DIR=${root} has no index.html — dashboard not served`, 'Dashboard');
    return;
  }
  // Hashed asset files never change; index.html must always be revalidated.
  app.useStaticAssets(root, {
    index: false,
    setHeaders: (res, path) =>
      res.setHeader('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    const isPageRequest =
      (req.method === 'GET' || req.method === 'HEAD') &&
      !API_PREFIXES.some((p) => req.path.startsWith(p)) &&
      req.accepts('html') === 'html';
    if (!isPageRequest) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
  Logger.log(`Serving dashboard from ${root}`, 'Dashboard');
}
