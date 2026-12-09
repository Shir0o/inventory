import type { ActiveTab } from '../types';

// Firestore collections the app can stream. `settings` is loaded for every
// signed-in user because the navigation rail renders the hall name, and
// `notifications` has no consumer yet, so neither appears in a view plan.
export type DataCollection =
  | 'inventory'
  | 'events'
  | 'orders'
  | 'settings'
  | 'notifications'
  | 'users'
  | 'authorizedEmails'
  | 'auditLogs';

export type AppView = ActiveTab | 'count';

const VIEW_COLLECTIONS: Record<AppView, DataCollection[]> = {
  overview: ['inventory', 'events', 'orders', 'auditLogs'],
  inventory: ['inventory', 'events', 'auditLogs'],
  consumables: ['inventory'],
  events: ['inventory', 'events'],
  order: ['inventory', 'orders'],
  history: ['inventory', 'events', 'orders', 'auditLogs'],
  settings: ['inventory'],
  count: ['inventory', 'events'],
};

const ADMIN_ONLY: DataCollection[] = ['users', 'authorizedEmails', 'auditLogs'];

/**
 * The collections a view needs to render, so the app can open listeners as
 * views are visited instead of hydrating every collection at login.
 */
export function collectionsForView(view: AppView, options: { isAdmin: boolean }): DataCollection[] {
  return VIEW_COLLECTIONS[view].filter(
    (collection) => options.isAdmin || !ADMIN_ONLY.includes(collection)
  );
}
