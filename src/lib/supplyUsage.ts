import type { ConsumableItem, SupplyUsageSettings } from '../types';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export interface SupplyEstimate {
  weeklyUse: number;
  baselineUnits: number;
  remainingUnits: number;
  elapsedWeeks: number;
  thresholdUnits: number;
  weeksToReorder: number | null;
  weeksToEmpty: number | null;
  overdue: boolean;
}

export function supplyKey(item: Pick<ConsumableItem, 'sku' | 'name'>): string {
  return (item.sku || item.name || '').trim();
}

/** Size of one container/box/pack in the item's estimated units. */
export function unitSize(item: ConsumableItem): number {
  return item.unitVolume && item.unitVolume > 0 ? item.unitVolume : 1;
}

/** Full amount on hand at the last audited count, in useable units. */
export function baselineUnits(item: ConsumableItem): number {
  const full = item.fullUnitsCount || 0;
  const partial = item.partialRemainingVolume || 0;
  if (item.unitVolume && item.unitVolume > 0) return full * item.unitVolume + partial;
  return full;
}

/**
 * Weekly use in the item's units. A reorder interval (one container per
 * interval) takes precedence over the starting baseline guess.
 */
export function weeklyUse(item: ConsumableItem, settings: SupplyUsageSettings | undefined): number | null {
  if (!settings) return null;
  const key = supplyKey(item);
  const weeks = settings.reorderWeeksBySku?.[key];
  if (weeks && weeks > 0) return unitSize(item) / weeks;
  const guess = settings.weeklyUseBySku?.[key];
  return guess && guess > 0 ? guess : null;
}

/**
 * Current estimate: count at the last audit minus estimated use since
 * `lastAuditedDate`. The stored inventory count is not rewritten; the estimate
 * is displayed separately and recalculates whenever a count/reorder arrives.
 */
export function estimateSupply(
  item: ConsumableItem,
  settings: SupplyUsageSettings | undefined,
  now: Date = new Date(),
): SupplyEstimate | null {
  const weeklyUse = weeklyUseFor(item, settings);
  if (weeklyUse === null) return null;

  const baseline = baselineUnits(item);
  const last = Date.parse(`${item.lastAuditedDate}T00:00:00Z`);
  const elapsedWeeks = Number.isFinite(last) ? Math.max(0, (now.getTime() - last) / WEEK_MS) : 0;
  const used = elapsedWeeks * weeklyUse;
  const remaining = Math.max(0, baseline - used);
  const threshold = (item.reorderThreshold ?? 1) * unitSize(item);
  const weeksToReorder = Math.max(0, (remaining - threshold) / weeklyUse);
  const weeksToEmpty = remaining / weeklyUse;

  return {
    weeklyUse,
    baselineUnits: baseline,
    remainingUnits: remaining,
    elapsedWeeks,
    thresholdUnits: threshold,
    weeksToReorder,
    weeksToEmpty,
    overdue: used > baseline,
  };
}

function weeklyUseFor(item: ConsumableItem, settings: SupplyUsageSettings | undefined): number | null {
  return weeklyUse(item, settings);
}

export function formatEstimatedRemaining(item: ConsumableItem, estimate: SupplyEstimate): string {
  const isVolume = Boolean(item.unitVolume && item.unitVolume > 0);
  if (isVolume) {
    const unit = item.unit === 'oz' ? 'oz' : 'fl oz';
    if (estimate.remainingUnits >= item.unitVolume!) {
      const full = Math.floor(estimate.remainingUnits / item.unitVolume!);
      const remainder = Math.round(estimate.remainingUnits - full * item.unitVolume!);
      return remainder > 0 ? `~${full} + ${remainder} ${unit}` : `~${full} ${unit === 'oz' ? 'can' : 'bottle'}${full === 1 ? '' : 's'}`;
    }
    return `~${Math.round(estimate.remainingUnits)} ${unit}`;
  }
  const unit = item.unit === 'box' ? 'box' : item.unit === 'pack' ? 'pack' : '';
  return `~${estimate.remainingUnits.toFixed(estimate.remainingUnits < 10 ? 1 : 0)}${unit ? ` ${unit}${estimate.remainingUnits === 1 ? '' : 's'}` : ''}`;
}

export function formatWeeks(weeks: number | null): string {
  if (weeks === null) return '—';
  if (weeks <= 0) return 'now';
  if (weeks < 1) return '<1 wk';
  if (weeks < 10) return `${weeks.toFixed(1)} wks`;
  return `${Math.round(weeks)} wks`;
}
