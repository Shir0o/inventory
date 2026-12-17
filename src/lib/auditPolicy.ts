import { redactEmails } from './pii';

/** Audit logs are retained for one year, then pruned by an administrator. */
export const AUDIT_LOG_RETENTION_DAYS = 365;

const PII_KEYS = new Set(['email', 'useremail', 'phone', 'address']);

function scrubMetadata(value: unknown): unknown {
  if (typeof value === 'string') return redactEmails(value);
  if (Array.isArray(value)) return value.map(scrubMetadata);
  if (value !== null && typeof value === 'object') {
    if (value instanceof Date) return value;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return value;
    const result: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (PII_KEYS.has(key.toLowerCase())) continue;
      result[key] = scrubMetadata(nested);
    }
    return result;
  }
  return value;
}

/**
 * Removes raw email fields and redacts email addresses from audit text/metadata
 * before a record is written. Non-plain values (server timestamps, Dates) are
 * preserved untouched.
 */
export function sanitizeAuditLogRecord<T extends Record<string, unknown>>(record: T): T {
  const { userEmail: _removed, ...rest } = record;
  const result: Record<string, unknown> = { ...rest };
  if (typeof result.targetId === 'string') {
    result.targetId = redactEmails(result.targetId);
  }
  if (typeof result.details === 'string') {
    result.details = redactEmails(result.details);
  }
  if (result.metadata !== undefined) {
    result.metadata = scrubMetadata(result.metadata);
  }
  return result as T;
}
