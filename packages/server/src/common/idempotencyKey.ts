import { BadRequestException } from '@nestjs/common';

/** Optional Idempotency-Key header: 8–128 URL-safe chars (a UUID is ideal). */
export function parseIdempotencyKey(raw?: string): string | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(raw)) {
    throw new BadRequestException('Idempotency-Key must be 8–128 characters of A–Z, a–z, 0–9, "-" or "_"');
  }
  return raw;
}
