import test from 'node:test';
import assert from 'node:assert/strict';
import { baselineUnits, estimateSupply, formatWeeks, supplyKey, weeklyUse } from './supplyUsage';
import type { ConsumableItem } from '../types';

const liquid: ConsumableItem = {
  id: 'toilet',
  sku: 'CLN-003',
  name: 'Toilet Bowl Cleaner',
  category: 'Cleaning Supply',
  unit: 'fl_oz',
  fullUnitsCount: 2,
  unitVolume: 32,
  partialRemainingVolume: 0,
  reorderThreshold: 1,
  lastAuditedDate: '2026-12-16',
};

const pack: ConsumableItem = {
  id: 'wipes',
  sku: 'CLN-006',
  name: 'Disinfecting Wipes',
  category: 'Cleaning Supply',
  unit: 'pack',
  fullUnitsCount: 6,
  reorderThreshold: 1,
  lastAuditedDate: '2026-10-07',
};

test('baseline counts full liquid volume plus the open bottle', () => {
  assert.equal(baselineUnits({ ...liquid, fullUnitsCount: 2, partialRemainingVolume: 7 }), 71);
  assert.equal(baselineUnits(pack), 6);
});

test('estimates remaining liquid from last audit and uses threshold for reorder date', () => {
  const settings = { weeklyUseBySku: { 'CLN-003': 6 } };
  const est = estimateSupply(liquid, settings, new Date('2026-12-23T00:00:00Z'));
  assert.ok(est);
  assert.equal(est.elapsedWeeks, 1);
  assert.equal(est.remainingUnits, 58);
  assert.equal(est.weeksToReorder, (58 - 32) / 6);
  assert.equal(formatWeeks(est.weeksToReorder), '4.3 wks');
});

test('non-volume packs subtract weekly pack use without a unit volume', () => {
  const settings = { weeklyUseBySku: { 'CLN-006': 0.3 } };
  const est = estimateSupply(pack, settings, new Date('2026-12-16T00:00:00Z'));
  assert.ok(est);
  assert.ok(Math.abs(est.remainingUnits - 3) < 1e-9);
  assert.ok(Math.abs((est.weeksToReorder ?? 0) - (3 - 1) / 0.3) < 1e-9);
});

test('weeks between reorders overrides the starting weekly-use guess', () => {
  const item = { ...liquid, fullUnitsCount: 1, reorderThreshold: 0 };
  const settings = {
    weeklyUseBySku: { 'CLN-003': 6 },
    reorderWeeksBySku: { 'CLN-003': 8 },
  };
  assert.equal(weeklyUse(item, settings), 4);
  const est = estimateSupply(item, settings, new Date('2026-12-30T00:00:00Z'));
  assert.ok(est);
  assert.equal(est.remainingUnits, 24);
  assert.equal(est.weeksToReorder, 6);
});

test('no usage setting means no estimate', () => {
  assert.equal(estimateSupply(liquid, undefined), null);
  assert.equal(weeklyUse(liquid, { weeklyUseBySku: {} }), null);
  assert.equal(supplyKey(liquid), 'CLN-003');
});
