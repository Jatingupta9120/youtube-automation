import '../helpers/testEnv.js';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { isValidPaymentSignature, isValidWebhookSignature } from '../../src/billing/razorpay/razorpay-signature.js';

const hmac = (data: string | Buffer, secret: string) => createHmac('sha256', secret).update(data).digest('hex');

describe('Razorpay signatures', () => {
  it('accepts HMAC-SHA256(order_id|payment_id) made with the key secret', () => {
    assert.equal(isValidPaymentSignature('order_A', 'pay_B', hmac('order_A|pay_B', 'secret'), 'secret'), true);
  });

  it('rejects a signature for another payment, order, secret, or in the wrong order', () => {
    const sig = hmac('order_A|pay_B', 'secret');
    assert.equal(isValidPaymentSignature('order_A', 'pay_C', sig, 'secret'), false);
    assert.equal(isValidPaymentSignature('order_X', 'pay_B', sig, 'secret'), false);
    assert.equal(isValidPaymentSignature('order_A', 'pay_B', sig, 'other'), false);
    assert.equal(isValidPaymentSignature('order_A', 'pay_B', hmac('pay_B|order_A', 'secret'), 'secret'), false);
  });

  it('rejects malformed signatures without throwing', () => {
    for (const bad of ['', 'abc', 'z'.repeat(64), hmac('order_A|pay_B', 'secret').toUpperCase()]) {
      assert.equal(isValidPaymentSignature('order_A', 'pay_B', bad, 'secret'), false);
    }
  });

  it('checks webhooks against the exact raw body', () => {
    const body = Buffer.from('{"event":"payment.captured"}');
    assert.equal(isValidWebhookSignature(body, hmac(body, 'wh'), 'wh'), true);
    assert.equal(isValidWebhookSignature(Buffer.from('{"event": "payment.captured"}'), hmac(body, 'wh'), 'wh'), false);
  });
});
