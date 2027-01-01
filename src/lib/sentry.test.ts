import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBeforeSendTransaction } from './sentry';

type TransactionEvent = Parameters<ReturnType<typeof createBeforeSendTransaction>>[0];

test('transactions scrub emails and user paths from spans, request, tags and contexts', () => {
  const event = {
    type: 'transaction',
    transaction: '/users/secret-uid/profile',
    request: { url: 'https://app.example/users/secret-uid?email=jane@example.com' },
    spans: [
      {
        description: 'GET /users/secret-uid/profile?email=jane@example.com',
        op: 'http.client',
        origin: 'auto.http.browser',
        data: {
          url: 'https://app.example/users/secret-uid/profile',
          email: 'jane@example.com',
        },
        span_id: 'span-1',
        trace_id: 'trace-1',
        start_timestamp: 0,
        status: 'ok',
      },
    ],
    tags: { owner: 'jane@example.com' },
    extra: { note: 'jane@example.com' },
    contexts: { custom: { path: '/users/secret-uid/profile' } },
    user: { id: 'internal-id', email: 'jane@example.com', username: 'jane', ip_address: '203.0.113.4' },
  } as unknown as TransactionEvent;

  const result = createBeforeSendTransaction()(event);
  assert.ok(result);
  assert.equal(result.transaction, '/users/[uid]/profile');
  assert.equal(result.request?.url, 'https://app.example/users/[uid]');
  assert.match(result.spans?.[0].description ?? '', /users\/\[uid\]/);
  assert.equal(String(result.spans?.[0].data.url).includes('secret-uid'), false);
  assert.equal(result.spans?.[0].data.email, '[redacted-email]');
  assert.equal(result.tags?.owner, '[redacted-email]');
  assert.equal(result.user?.email, undefined);
  assert.equal(result.user?.username, undefined);
  assert.equal(result.user?.ip_address, undefined);
  assert.equal(JSON.stringify(result).includes('jane@example.com'), false);
  assert.equal(JSON.stringify(result).includes('secret-uid'), false);
});
