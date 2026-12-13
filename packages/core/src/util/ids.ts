/** Mongo ObjectId as a 24-char hex string. Single source of truth for id validation. */
export const OBJECT_ID_PATTERN = '[a-f0-9]{24}';
const OBJECT_ID_RE = new RegExp(`^${OBJECT_ID_PATTERN}$`, 'i');

export function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && OBJECT_ID_RE.test(value);
}
