/**
 * Import FIRST in every test file: fixes the settings before anything reads them,
 * so a developer's own .env (real keys, real database) never leaks into tests.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TEST_WEBHOOK_SECRET = 'whsec_test_secret';
export const TEST_KEY_SECRET = 'rzp_test_key_secret';

const mongoBase = process.env.TEST_MONGODB_URI ?? 'mongodb://127.0.0.1:27018';
/** Each test file runs in its own process, so it gets its own throwaway database. */
export const TEST_DB_URI = `${mongoBase.replace(/\/$/, '')}/yta_test_${process.pid}`;

Object.assign(process.env, {
  APP_MODE: 'local',
  MONGODB_URI: TEST_DB_URI,
  MEDIA_DIR: mkdtempSync(join(tmpdir(), 'yta-test-media-')),
  RAZORPAY_KEY_ID: 'rzp_test_key',
  RAZORPAY_KEY_SECRET: TEST_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
  RAZORPAY_PRO_AMOUNT_PAISE: '79900',
  RAZORPAY_PRO_DAYS: '30',
  RAZORPAY_PRO_PRICE_LABEL: '₹799 for 30 days',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  STRIPE_PRO_PRICE_ID: '',
  UPLOAD_CHUNK_BYTES: String(1024 * 1024),
});
