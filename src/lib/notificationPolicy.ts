/** Low/critical stock notifications are retained for 30 days, then pruned by an administrator. */
export const NOTIFICATION_RETENTION_DAYS = 30;

export type StockNotificationType = 'LOW_STOCK' | 'CRITICAL_STOCK';

export function isStockNotificationType(type: string): type is StockNotificationType {
  return type === 'LOW_STOCK' || type === 'CRITICAL_STOCK';
}

/**
 * Deterministic Firestore document id for a stock alert, so repeated stock
 * updates for the same item and alert type collapse into one notification.
 */
export function stockNotificationId(type: StockNotificationType, itemId: string): string {
  return `${type}_${itemId}`.slice(0, 128);
}

export function notificationRetentionCutoff(now = Date.now()): Date {
  return new Date(now - NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000);
}
