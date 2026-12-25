import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectionsForView, type AppView, type DataCollection } from './collectionLoadPlan';

const ALL_VIEWS: AppView[] = ['overview', 'inventory', 'consumables', 'events', 'order', 'history', 'settings', 'count'];
const ADMIN_ONLY: DataCollection[] = ['privateSettings', 'users', 'authorizedEmails', 'auditLogs'];

test('every view asks for its own data and nothing else', () => {
  assert.deepEqual(collectionsForView('consumables', { isAdmin: true }), ['inventory']);
  assert.deepEqual(collectionsForView('order', { isAdmin: true }), ['inventory', 'orders']);
  assert.deepEqual(collectionsForView('settings', { isAdmin: true }), ['inventory']);
});

test('the overview asks for the four collections it renders, not the admin user list', () => {
  assert.deepEqual(collectionsForView('overview', { isAdmin: true }), [
    'inventory',
    'events',
    'orders',
    'auditLogs',
  ]);
});

test('the full-collection user lists are never requested for a non-admin', () => {
  for (const view of ALL_VIEWS) {
    const plan = collectionsForView(view, { isAdmin: false });
    for (const adminOnly of ADMIN_ONLY) {
      assert.ok(!plan.includes(adminOnly), `${view} requested ${adminOnly} for a non-admin`);
    }
  }
});

test('settings and notifications never sit in a view plan because they are loaded globally or unused', () => {
  for (const view of ALL_VIEWS) {
    const plan = collectionsForView(view, { isAdmin: true });
    assert.ok(!plan.includes('settings'), `${view} duplicated the always-on settings listener`);
    assert.ok(!plan.includes('notifications'), `${view} requested an unused notifications listener`);
  }
});

test('a view plan lists each collection at most once', () => {
  for (const view of ALL_VIEWS) {
    const plan = collectionsForView(view, { isAdmin: true });
    assert.equal(new Set(plan).size, plan.length, `${view} has duplicates`);
  }
});

test('the count flow needs shelf stock and events', () => {
  assert.deepEqual(collectionsForView('count', { isAdmin: false }), ['inventory', 'events']);
});
