import { Schema, model } from 'mongoose';

/**
 * Idempotency ledger for externally delivered events (Stripe webhooks, …).
 * The unique (source, eventId) index makes "claim this event" atomic;
 * entries expire after 30 days, longer than any provider's retry window.
 */
const processedEventSchema = new Schema({
  source: { type: String, required: true },
  eventId: { type: String, required: true },
  type: String,
  createdAt: { type: Date, default: Date.now, expires: 30 * 24 * 3600 },
});
processedEventSchema.index({ source: 1, eventId: 1 }, { unique: true });

export const ProcessedEvent = model('ProcessedEvent', processedEventSchema);

const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

/**
 * Run `handler` at most once per (source, eventId). A concurrent or repeated
 * delivery is skipped (returns false). If the handler throws, the claim is
 * released so the provider's retry can process it again.
 */
export async function processOnce(
  source: string,
  eventId: string,
  type: string,
  handler: () => Promise<void>,
): Promise<boolean> {
  try {
    await ProcessedEvent.create({ source, eventId, type });
  } catch (err) {
    if (isDuplicateKey(err)) return false;
    throw err;
  }
  try {
    await handler();
    return true;
  } catch (err) {
    await ProcessedEvent.deleteOne({ source, eventId }).exec();
    throw err;
  }
}
