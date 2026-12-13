import { loadEnv } from '@youtube-automation/core';

/** Absolute URL on the public app origin (APP_URL). Single place that builds user-facing links. */
export function appUrl(path = '/'): string {
  return `${loadEnv().APP_URL.replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`;
}
