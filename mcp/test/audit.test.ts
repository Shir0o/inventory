import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactEmailsDeep, sanitizePromptForAi } from '../src/audit.ts';

test('AI prompt sanitizer redacts emails and structured PII fields', () => {
  const prompt = [
    'Data:',
    '{"title":"Bible","recipient":"Jane Doe","note":"Call me","email":"jane@example.com",',
    ' "userEmail":"bob@example.com","nested":{"phone":"555-0100","details":"mail a@b.com"}}',
  ].join('\n');

  const sanitized = sanitizePromptForAi(prompt);

  assert.equal(sanitized.includes('jane@example.com'), false);
  assert.equal(sanitized.includes('bob@example.com'), false);
  assert.equal(sanitized.includes('a@b.com'), false);
  assert.equal(sanitized.includes('Jane Doe'), false);
  assert.equal(sanitized.includes('Call me'), false);
  assert.equal(sanitized.includes('555-0100'), false);
  assert.match(sanitized, /"title":"Bible"/);
});

test('deep email redaction walks nested objects and arrays', () => {
  const redacted = redactEmailsDeep({
    note: 'mail jane@example.com',
    changes: [{ field: 'title', from: 'a@b.com', to: 'nested (bob@example.com)' }],
    count: 2,
    flags: [true, null, { contact: 'c@d.org' }],
  });

  assert.equal(JSON.stringify(redacted).includes('@'), false);
  assert.deepEqual(redacted, {
    note: 'mail [redacted-email]',
    changes: [{ field: 'title', from: '[redacted-email]', to: 'nested ([redacted-email])' }],
    count: 2,
    flags: [true, null, { contact: '[redacted-email]' }],
  });
});
