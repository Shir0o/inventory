import { redactEmails, scrubStrings, isPlainObject } from './pii';

// Fields that may carry personal data or free-form notes. The AI helpers do not
// need them, so they are removed before anything is sent to the proxy.
const PII_KEYS = new Set([
  'email',
  'useremail',
  'displayname',
  'username',
  'phone',
  'phonenumber',
  'address',
  'contact',
  'notes',
  'note',
]);

export function sanitizeTextForAi(text: string): string {
  return redactEmails(text);
}

export function sanitizeForAi<T>(value: T): T {
  if (typeof value === 'string') return redactEmails(value) as T;
  if (Array.isArray(value)) return value.map((item) => sanitizeForAi(item)) as T;
  if (isPlainObject(value)) {
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      if (PII_KEYS.has(key.toLowerCase())) continue;
      result[key] = sanitizeForAi(nested);
    }
    return result as T;
  }
  if (value === null || typeof value !== 'object') return value;
  return scrubStrings(value);
}
