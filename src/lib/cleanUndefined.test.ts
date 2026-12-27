import assert from 'node:assert/strict';
import test from 'node:test';
import { serverTimestamp, Timestamp } from 'firebase/firestore';
import { cleanUndefined } from './cleanUndefined';

test('server timestamps, Timestamps and Dates are kept as they are', () => {
  const timestamp = serverTimestamp();
  const created = Timestamp.fromMillis(0);
  const date = new Date(0);
  const cleaned = cleanUndefined({ timestamp, metadata: { created, date } });
  assert.equal(cleaned.timestamp, timestamp);
  assert.equal(cleaned.metadata.created, created);
  assert.equal(cleaned.metadata.date, date);
});

test('undefined values are dropped at every level', () => {
  assert.deepEqual(cleanUndefined({ a: undefined, b: { c: undefined, d: 1 }, e: [undefined, 'x'] }), {
    b: { d: 1 },
    e: [null, 'x'],
  });
});
