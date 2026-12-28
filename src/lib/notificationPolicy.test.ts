import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTIFICATION_RETENTION_DAYS,
  isStockNotificationType,
  notificationRetentionCutoff,
  stockNotificationId,
} from './notificationPolicy';

test('stock notifications are retained for 30 days', () => {
  assert.equal(NOTIFICATION_RETENTION_DAYS, 30);
  const now = Date.UTC(2026, 0, 31, 12, 0, 0);
  assert.equal(notificationRetentionCutoff(now).toISOString(), '2026-01-01T12:00:00.000Z');
});

test('a stock notification id is deterministic per type and item', () => {
  assert.equal(stockNotificationId('LOW_STOCK', 'item-abc'), 'LOW_STOCK_item-abc');
  assert.equal(stockNotificationId('LOW_STOCK', 'item-abc'), stockNotificationId('LOW_STOCK', 'item-abc'));
  assert.notEqual(stockNotificationId('LOW_STOCK', 'item-abc'), stockNotificationId('CRITICAL_STOCK', 'item-abc'));
  assert.notEqual(stockNotificationId('LOW_STOCK', 'item-abc'), stockNotificationId('LOW_STOCK', 'item-def'));
});

test('a stock notification id never exceeds the document id limit', () => {
  assert.equal(stockNotificationId('CRITICAL_STOCK', 'x'.repeat(200)).length, 128);
});

test('only low and critical stock types are deduplicated stock alerts', () => {
  assert.equal(isStockNotificationType('LOW_STOCK'), true);
  assert.equal(isStockNotificationType('CRITICAL_STOCK'), true);
  assert.equal(isStockNotificationType('SYSTEM'), false);
  assert.equal(isStockNotificationType('EVENT'), false);
});
