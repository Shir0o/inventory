import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeForAi, sanitizeTextForAi } from './aiSanitizer';
import { sanitizeAuditLogRecord } from './auditPolicy';

test('AI sanitizer redacts emails and drops notes and identity fields', () => {
  const input = {
    title: 'Bible',
    notes: 'Left for Jane (jane@example.com)',
    recipient: 'Jane Doe',
    userEmail: 'jane@example.com',
    nested: {
      details: 'Contact bob@example.com',
      phone: '555-0100',
      recipient: 'Bob Smith',
      count: 12,
    },
    items: [{ title: 'Tract', note: 'ok' }],
  };

  assert.deepEqual(sanitizeForAi(input), {
    title: 'Bible',
    nested: { details: 'Contact [redacted-email]', count: 12 },
    items: [{ title: 'Tract' }],
  });
  assert.equal(sanitizeTextForAi('Order for alice@example.org\n100 Bibles'), 'Order for [redacted-email]\n100 Bibles');
  assert.equal(
    sanitizeTextForAi('{"recipient":"Jane","note":"Call 555","phone":"555-0100","title":"Bible"}'),
    '{"recipient":"[redacted]","note":"[redacted]","phone":"[redacted]","title":"Bible"}'
  );
});

test('AI sanitizer preserves non-plain values (timestamps) untouched', () => {
  class Timestamp {
    toMillis() {
      return 123;
    }
  }
  const timestamp = new Timestamp();
  const result = sanitizeForAi({ timestamp, details: 'x@y.com' });
  assert.equal(result.timestamp, timestamp);
  assert.equal(result.details, '[redacted-email]');
});

test('audit sanitizer removes raw userEmail and redacts details and metadata', () => {
  const record = {
    action: 'ROLE_UPDATE',
    targetId: 'u1',
    targetType: 'user',
    details: 'Authorized someone@example.com',
    userId: 'u1',
    userName: 'Admin',
    userEmail: 'owner@example.com',
    timestamp: { server: true },
    metadata: { changedFor: 'Someone <someone@example.com>', email: 'owner@example.com', nested: { phone: '555', count: 2 } },
  };

  const sanitized = sanitizeAuditLogRecord(record);
  assert.equal('userEmail' in sanitized, false);
  assert.equal(sanitized.details, 'Authorized [redacted-email]');
  assert.deepEqual(sanitized.metadata, { changedFor: 'Someone <[redacted-email]>', nested: { count: 2 } });
  assert.equal(sanitized.timestamp, record.timestamp);
});

test('audit sanitizer redacts email-shaped targetId values', () => {
  const sanitized = sanitizeAuditLogRecord({
    action: 'EMAIL_AUTHORIZED',
    targetId: 'Someone@Example.com',
    targetType: 'auth',
    details: 'Authorized email: Someone@Example.com',
  });

  assert.equal(sanitized.targetId, '[redacted-email]');
  assert.equal(sanitized.details, 'Authorized email: [redacted-email]');
});
