import React, { useState, useMemo, useEffect, useRef } from 'react';
import { 
  Title, 
  EventItem, 
  Movement, 
  OrderItem, 
  SettingsData, 
  ActiveTab, 
  EventLine,
  Category,
  Language,
  Edition,
  ConsumableItem,
  SupplyUsageSettings
} from './types';
import { useFirebase } from './context/FirebaseContext';
import { 
  updateInventoryItem, 
  addInventoryItem, 
  deleteInventoryItem,
  addEvent, 
  deleteEvent,
  updateSettings as saveSystemSettings,
  addOrderItem,
  updateOrderItem,
  deleteOrderItem,
  createAuditLog,
  pruneExpiredAuditLogs,
  pruneExpiredNotifications,
  batchApplyCountStockUpdates
} from './services/firestoreService';
import { 
  extractBaseCode, 
  normalizeLang, 
  normalizeCategory, 
  generateProgrammaticCode, 
  generateEditionSku, 
  resolveHumanTitle,
  isCodeLikeTitle,
  findMatchingInventoryItem,
  calculateCategoryStatsFromLines
} from './services/inventoryCleanupService';
import { doc, updateDoc, Timestamp, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { Sidebar } from './components/Sidebar';
import { TopNav } from './components/TopNav';
import { OverviewView } from './components/OverviewView';
import { InventoryView } from './components/InventoryView';
import { ConsumablesView } from './components/ConsumablesView';
import { EventsView } from './components/EventsView';
import { OrderListView } from './components/OrderListView';
import { HistoryView } from './components/HistoryView';
import { SettingsView } from './components/SettingsView';
import { CountEventFlow } from './components/CountEventFlow';
import { INITIAL_CONSUMABLES } from './data/initialData';
import { humanizeAuditLog } from './lib/humanizeHistory';
import { collectionsForView } from './lib/collectionLoadPlan';
import { buildCountStockUpdates } from './lib/countPosting';
import { isSept18DeliveryReconciled, reconcileSept18Delivery } from './services/historyReconciliationService';
import { AlertTriangle, Database, RefreshCw, ShieldAlert, PlusCircle } from 'lucide-react';
import { PrivacyConsentBanner } from './components/PrivacyConsentBanner';

export function App() {
  const { 
    user, 
    inventory: rawInventory, 
    inventoryLoaded,
    events: rawEvents, 
    orders: rawOrders, 
    auditLogs: rawLogs, 
    settings: rawSettings,
    ensureLoaded,
    login, 
    logout, 
    isAdmin, 
    isAuthorized,
    loading,
    isLoggingIn,
    loginStage,
    loginStatusMessage,
    loginError,
    dismissLoginError
  } = useFirebase();

  // Navigation State
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
    return window.matchMedia('(min-width: 1024px)').matches;
  });
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = menuButtonRef;
  const [reconciliationStatus, setReconciliationStatus] = useState<{ checked: boolean; reconciling: boolean; message?: string }>({ checked: false, reconciling: false });

  // Track the desktop breakpoint so the drawer can switch between rail and modal modes.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 1024px)');
    const handleChange = (event: MediaQueryListEvent) => {
      setIsDesktop(event.matches);
      if (event.matches) setMobileNavOpen(false);
    };
    setIsDesktop(query.matches);
    if (query.matches) setMobileNavOpen(false);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  // Active Count Flow State - loads saved count session if one was in progress
  const [isCounting, setIsCounting] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lit_ledger_is_counting') === 'true';
    } catch {
      return false;
    }
  });
  const [activeCountEvent, setActiveCountEvent] = useState<{ name: string; date: string; id?: string } | null>(() => {
    try {
      const saved = localStorage.getItem('lit_ledger_active_count_event');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [selectedEventIdForRecord, setSelectedEventIdForRecord] = useState<string | null>(null);

  // Open the Firestore listeners this view needs, and only those.
  useEffect(() => {
    ensureLoaded(collectionsForView(isCounting ? 'count' : activeTab, { isAdmin }));
  }, [activeTab, isCounting, isAdmin, ensureLoaded, user?.uid]);

  // Enforce the audit-log and notification retention windows when an admin signs in.
  useEffect(() => {
    if (!isAdmin) return;
    pruneExpiredAuditLogs().catch((err) => {
      console.warn('Automatic audit log retention prune failed:', err instanceof Error ? err.message : String(err));
    });
    pruneExpiredNotifications().catch((err) => {
      console.warn('Automatic notification retention prune failed:', err instanceof Error ? err.message : String(err));
    });
  }, [isAdmin, user?.uid]);

  // Consumables state: loaded from localStorage, pre-seeded with INITIAL_CONSUMABLES (15 Keep items)
  const [consumables, setConsumables] = useState<ConsumableItem[]>(() => {
    try {
      const saved = localStorage.getItem('lit_ledger_consumables');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Failed to parse saved consumables:', e);
    }
    return INITIAL_CONSUMABLES;
  });

  // Save consumables to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('lit_ledger_consumables', JSON.stringify(consumables));
    } catch (e) {
      console.warn('Failed to persist consumables to localStorage:', e);
    }
  }, [consumables]);

  // Synchronize with Firestore rawInventory items with category 'Cleaning Supply' or 'Consumable'
  useEffect(() => {
    if (!rawInventory || rawInventory.length === 0) return;
    const firestoreConsumables = rawInventory.filter(
      i => (i.category === 'Cleaning Supply' || i.category === 'Consumable' || i.cat === 'Cleaning Supply' || i.cat === 'Consumable')
    );
    if (firestoreConsumables.length === 0) return;

    setConsumables(prev => {
      let changed = false;
      const updated = [...prev];
      firestoreConsumables.forEach(fItem => {
        const idx = updated.findIndex(u => u.id === fItem.id || u.id === fItem.sku || u.name?.toLowerCase() === (fItem.name || fItem.title || '').toLowerCase());
        const mapped: ConsumableItem = {
          id: fItem.id || fItem.sku || `cs-${Date.now()}`,
          sku: fItem.sku || undefined,
          name: fItem.name || fItem.title || 'Unknown Supply',
          category: fItem.category === 'Consumable' ? 'Consumable' : 'Cleaning Supply',
          unit: fItem.unit || 'fl_oz',
          fullUnitsCount: Number(fItem.fullUnitsCount ?? fItem.stockLevel ?? fItem.stock ?? 0),
          unitVolume: fItem.unitVolume ? Number(fItem.unitVolume) : undefined,
          partialRemainingVolume: fItem.partialRemainingVolume ? Number(fItem.partialRemainingVolume) : 0,
          totalVolumeEquivalent: Number(fItem.totalVolumeEquivalent ?? fItem.stockLevel ?? 0),
          reorderThreshold: Number(fItem.reorderThreshold ?? fItem.reorder ?? 1),
          location: fItem.location || undefined,
          notes: fItem.notes || undefined,
          lastAuditedDate: fItem.lastAuditedDate || new Date().toISOString().slice(0, 10)
        };
        if (idx >= 0) {
          updated[idx] = { ...updated[idx], ...mapped };
          changed = true;
        } else {
          updated.push(mapped);
          changed = true;
        }
      });
      return changed ? updated : prev;
    });
  }, [rawInventory]);

  const handleUpdateConsumable = async (updatedItem: ConsumableItem) => {
    const unitVol = updatedItem.unitVolume || 0;
    const full = updatedItem.fullUnitsCount || 0;
    const partial = updatedItem.partialRemainingVolume || 0;
    const totalVolumeEquivalent = unitVol > 0 ? (full * unitVol) + partial : full;
    const itemWithTotal: ConsumableItem = {
      ...updatedItem,
      totalVolumeEquivalent,
      lastAuditedDate: new Date().toISOString().slice(0, 10)
    };

    setConsumables(prev => prev.map(c => c.id === itemWithTotal.id ? itemWithTotal : c));

    try {
      await updateInventoryItem(itemWithTotal.id, {
        sku: itemWithTotal.id,
        code: itemWithTotal.id,
        name: itemWithTotal.name,
        title: itemWithTotal.name,
        category: itemWithTotal.category,
        stockLevel: itemWithTotal.fullUnitsCount,
        stock: itemWithTotal.fullUnitsCount,
        unit: itemWithTotal.unit,
        unitVolume: itemWithTotal.unitVolume,
        partialRemainingVolume: itemWithTotal.partialRemainingVolume,
        totalVolumeEquivalent: itemWithTotal.totalVolumeEquivalent,
        reorderThreshold: itemWithTotal.reorderThreshold,
        reorder: itemWithTotal.reorderThreshold,
        notes: itemWithTotal.notes,
        location: itemWithTotal.location,
        status: itemWithTotal.fullUnitsCount <= itemWithTotal.reorderThreshold ? 'Low' : 'Healthy',
        updatedAt: serverTimestamp()
      });
    } catch (e) {
      console.info('Consumable updated locally:', e);
    }
  };

  const handleAddConsumable = async (newItem: Omit<ConsumableItem, 'id'>) => {
    const id = `cs-${Date.now()}`;
    const unitVol = newItem.unitVolume || 0;
    const full = newItem.fullUnitsCount || 0;
    const partial = newItem.partialRemainingVolume || 0;
    const totalVolumeEquivalent = unitVol > 0 ? (full * unitVol) + partial : full;
    const itemWithId: ConsumableItem = {
      ...newItem,
      id,
      totalVolumeEquivalent,
      lastAuditedDate: new Date().toISOString().slice(0, 10)
    };

    setConsumables(prev => [itemWithId, ...prev]);

    try {
      await addInventoryItem({
        sku: id,
        code: id,
        name: itemWithId.name,
        title: itemWithId.name,
        category: itemWithId.category,
        stockLevel: itemWithId.fullUnitsCount,
        stock: itemWithId.fullUnitsCount,
        unit: itemWithId.unit,
        unitVolume: itemWithId.unitVolume,
        partialRemainingVolume: itemWithId.partialRemainingVolume,
        totalVolumeEquivalent: itemWithId.totalVolumeEquivalent,
        reorderThreshold: itemWithId.reorderThreshold,
        reorder: itemWithId.reorderThreshold,
        notes: itemWithId.notes,
        location: itemWithId.location,
        status: itemWithId.fullUnitsCount <= itemWithId.reorderThreshold ? 'Low' : 'Healthy',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
    } catch (e) {
      console.info('Consumable created locally:', e);
    }
  };

  const handleDeleteConsumable = async (id: string) => {
    setConsumables(prev => prev.filter(c => c.id !== id));
    try {
      await deleteInventoryItem(id);
    } catch (e) {
      console.info('Consumable deleted locally:', e);
    }
  };

  const handleResetConsumables = () => {
    setConsumables(INITIAL_CONSUMABLES);
    localStorage.setItem('lit_ledger_consumables', JSON.stringify(INITIAL_CONSUMABLES));
  };

  const lowConsumablesCount = useMemo(() => {
    return consumables.filter(c => {
      const full = c.fullUnitsCount ?? 0;
      const threshold = c.reorderThreshold ?? 1;
      return full <= threshold;
    }).length;
  }, [consumables]);

  // Map real Firestore settings
  const settings: SettingsData = useMemo(() => {
    const defaultReorder = { Bible: 20, Booklet: 60, Tract: 200, 'Cleaning Supply': 1, Consumable: 1 };
    const defaultPack = { Bible: 20, Booklet: 50, Tract: 100, 'Cleaning Supply': 1, Consumable: 1 };
    return {
      hallName: rawSettings?.hallName || rawSettings?.orgName || 'CISA Inventory',
      reorder: rawSettings?.reorder || defaultReorder,
      pack: rawSettings?.pack || defaultPack,
      people: rawSettings?.people || [
        { id: 'p1', name: user?.displayName || 'Signed-in user', email: user?.email || '', role: 'Admin', self: true }
      ],
      supplyUsage: rawSettings?.supplyUsage || undefined
    };
  }, [rawSettings, user]);

  // Map real Firestore inventory into structured Titles with EN/ES Editions
  const titles: Title[] = useMemo(() => {
    if (!rawInventory || rawInventory.length === 0) {
      return [];
    }

    // Check if items are already full title documents with an `editions` array
    const hasCompositeEditions = rawInventory.some(i => Array.isArray(i.editions) && i.editions.length > 0);
    if (hasCompositeEditions) {
      return rawInventory
        .filter(i => (i.cat || i.category) !== 'Cleaning Supply' && (i.cat || i.category) !== 'Consumable')
        .map(i => {
        const catNorm = (i.cat || i.category || 'Tract').replace(/s$/, '') as Category;
        const { baseCode, baseName } = extractBaseCode(i);
        const resolvedName = resolveHumanTitle(i.name || i.title, 'EN', baseName, baseCode);
        return {
          code: baseCode || i.code || i.sku || i.id,
          name: resolvedName,
          cat: (catNorm === 'Bible' || catNorm === 'Booklet' || catNorm === 'Tract') ? catNorm : 'Tract',
          reorder: Number(i.reorder) || (settings.reorder[catNorm] || 100),
          pack: Number(i.pack) || (settings.pack[catNorm] || 50),
          aliases: i.aliases || [],
          editions: (i.editions || []).map((ed: any) => {
            const edLang = ((ed.lang || 'EN').toUpperCase().includes('ES') ? 'ES' : 'EN') as Language;
            const edTitle = resolveHumanTitle(ed.title || i.title, edLang, resolvedName, baseCode);
            const edCode = generateEditionSku(baseCode || i.code || i.sku, edLang);
            return {
              lang: edLang,
              title: edTitle,
              stock: Number(ed.stock ?? ed.stockLevel ?? 0),
              code: edCode,
              id: i.id
            };
          })
        };
      });
    }

    // Group individual inventory item documents by baseCode / title
    const groups: Record<string, Title> = {};

    rawInventory.forEach(item => {
      const rawCat = String(item.category || item.cat || '').trim();
      if (rawCat === 'Cleaning Supply' || rawCat === 'Consumable') {
        return;
      }
      const { baseCode, baseName, category } = extractBaseCode(item);
      const lang = normalizeLang(item);
      const cleanCat = category;
      const resolvedBaseName = (cleanCat === 'Bible' && (baseName.toLowerCase().includes('bible') || baseName.toLowerCase().includes('biblia')))
        ? 'Bible'
        : resolveHumanTitle(baseName, 'EN', baseName, baseCode);

      if (!groups[baseCode]) {
        groups[baseCode] = {
          code: baseCode,
          name: resolvedBaseName,
          cat: cleanCat,
          reorder: Number(item.reorder) || (settings.reorder[cleanCat] || 100),
          pack: Number(item.pack) || (settings.pack[cleanCat] || 50),
          aliases: Array.isArray(item.aliases) ? [...item.aliases] : (item.alias ? [item.alias] : []),
          editions: []
        };
      } else {
        const itemAliases = Array.isArray(item.aliases) ? item.aliases : (item.alias ? [item.alias] : []);
        if (itemAliases.length > 0) {
          const mergedAliases = Array.from(new Set([...(groups[baseCode].aliases || []), ...itemAliases]));
          groups[baseCode].aliases = mergedAliases;
        }
      }

      const editionTitle = resolveHumanTitle(item.title, lang, resolvedBaseName, baseCode);
      const editionCode = generateEditionSku(item.sku || baseCode, lang);
      const stock = Number(item.stockLevel ?? item.stock ?? 0);
      const existingEdIndex = groups[baseCode].editions.findIndex(e => e.lang === lang);

      if (existingEdIndex >= 0) {
        // Consolidate stock from duplicate documents in UI mapping
        groups[baseCode].editions[existingEdIndex].stock += stock;
        if (!groups[baseCode].editions[existingEdIndex].id) {
          groups[baseCode].editions[existingEdIndex].id = item.id;
        }
        const currentTitle = groups[baseCode].editions[existingEdIndex].title || '';
        const isBadTitle = !currentTitle || 
          isCodeLikeTitle(currentTitle) || 
          currentTitle.toLowerCase().includes('(spanish)') || 
          currentTitle.toLowerCase().includes('(english)');
        if (isBadTitle && editionTitle && !editionTitle.toLowerCase().includes('(spanish)') && !editionTitle.toLowerCase().includes('(english)')) {
          groups[baseCode].editions[existingEdIndex].title = editionTitle;
        }
      } else {
        groups[baseCode].editions.push({
          lang,
          title: editionTitle,
          stock,
          code: editionCode,
          id: item.id
        });
      }
    });

    // Ensure balanced EN & ES pairs where appropriate
    return Object.values(groups).map(g => {
      if (g.editions.length === 1 && g.editions[0].lang === 'EN') {
        g.editions.push({
          lang: 'ES',
          title: resolveHumanTitle('', 'ES', g.name, g.code),
          stock: 0,
          code: generateEditionSku(g.code, 'ES')
        });
      } else if (g.editions.length === 1 && g.editions[0].lang === 'ES') {
        g.editions.unshift({
          lang: 'EN',
          title: resolveHumanTitle('', 'EN', g.name, g.code),
          stock: 0,
          code: generateEditionSku(g.code, 'EN')
        });
      }
      g.editions.sort((a, b) => (a.lang === 'EN' ? -1 : 1));
      return g;
    });
  }, [rawInventory, settings]);

  // Legacy default locations to exclude and clean up
  const legacyDefaults = useMemo(() => new Set([
    'campus gate',
    'downtown farmers market',
    'cisa — open house',
    'cisa open house',
    'eastside park'
  ]), []);

  // Map real Firestore events, excluding legacy defaults
  const events: EventItem[] = useMemo(() => {
    if (!rawEvents || rawEvents.length === 0) return [];
    return rawEvents
      .filter(ev => {
        const loc = (ev.location || ev.name || '').trim().toLowerCase();
        return !legacyDefaults.has(loc);
      })
      .map(ev => {
      let dateStr = '';
      if (ev.date && typeof ev.date.toDate === 'function') {
        dateStr = ev.date.toDate().toISOString().slice(0, 10);
      } else if (ev.date && ev.date.seconds) {
        dateStr = new Date(ev.date.seconds * 1000).toISOString().slice(0, 10);
      } else if (typeof ev.date === 'string') {
        dateStr = ev.date.slice(0, 10);
      } else {
        dateStr = new Date().toISOString().slice(0, 10);
      }

      const lines = Array.isArray(ev.lines) ? ev.lines : [];
      const computedStats = calculateCategoryStatsFromLines(lines, rawInventory);
      const distributed = typeof ev.materialsDistributed === 'number' 
        ? ev.materialsDistributed 
        : (typeof ev.totalPassed === 'number' ? ev.totalPassed : computedStats.total);

      const isCompleted = ev.status === 'Completed' || ev.planned === false;
      const isPlanned = !isCompleted && (ev.planned === true || ev.status === 'Scheduled' || ev.status === 'Drafting');

      // Use stored categoryStats if valid and detailed, or fallback to accurately computed stats from lines
      const categoryStats = (ev.categoryStats && (ev.categoryStats.bibles > 0 || ev.categoryStats.booklets > 0 || lines.length === 0))
        ? ev.categoryStats
        : (lines.length > 0 ? computedStats : ev.categoryStats);

      return {
        id: ev.id,
        date: dateStr,
        location: ev.location || ev.name || 'Outreach Event',
        planned: isPlanned,
        lines,
        materialsDistributed: distributed,
        totalPassed: distributed,
        corrections: Array.isArray(ev.corrections) ? ev.corrections : [],
        categoryStats
      };
    });
  }, [rawEvents, rawInventory, legacyDefaults]);

  // Check whether a valid, uncompleted in-progress count draft exists in localStorage
  const hasActiveCountDraft = useMemo(() => {
    try {
      const plannedEventIds = new Set(events.filter(e => e.planned).map(e => e.id));
      const completedEventIds = new Set(events.filter(e => !e.planned).map(e => e.id));

      let foundValid = false;
      const keysToRemove: string[] = [];

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith('lit_ledger_count_draft_')) {
          const raw = localStorage.getItem(key);
          if (raw) {
            try {
              const parsed = JSON.parse(raw);
              if (parsed && parsed.itemsData && Object.values(parsed.itemsData).some((v: any) => v.took > 0)) {
                // If draft belongs to an event that is now completed, mark it for pruning
                if (parsed.eventId && completedEventIds.has(parsed.eventId)) {
                  keysToRemove.push(key);
                } else if (parsed.eventId && !plannedEventIds.has(parsed.eventId)) {
                  // Draft belongs to an event ID that no longer exists or isn't planned
                  keysToRemove.push(key);
                } else if (!parsed.eventId && events.length > 0 && !events.some(e => e.planned)) {
                  // No planned events exist anywhere, so any unnamed drafts are stale
                  keysToRemove.push(key);
                } else {
                  foundValid = true;
                }
              }
            } catch {
              keysToRemove.push(key);
            }
          }
        }
      }

      // Automatically prune dead drafts
      keysToRemove.forEach(k => {
        try { localStorage.removeItem(k); } catch {}
      });

      // Also verify activeCountEvent
      const savedActiveRaw = localStorage.getItem('lit_ledger_active_count_event');
      if (savedActiveRaw) {
        try {
          const parsed = JSON.parse(savedActiveRaw);
          if (parsed?.id && completedEventIds.has(parsed.id)) {
            localStorage.removeItem('lit_ledger_active_count_event');
            localStorage.setItem('lit_ledger_is_counting', 'false');
          }
        } catch {}
      }

      return foundValid;
    } catch {}
    return false;
  }, [events, isCounting]);

  const activeEventItem = useMemo(() => {
    if (activeCountEvent?.id) {
      return events.find(e => e.id === activeCountEvent.id);
    }
    return events.find(e => e.planned);
  }, [events, activeCountEvent]);

  // Clean up any legacy default events from Firestore if present
  useEffect(() => {
    if (!rawEvents || rawEvents.length === 0 || !isAdmin) return;
    const toDelete = rawEvents.filter(ev => {
      const loc = (ev.location || ev.name || '').trim().toLowerCase();
      return legacyDefaults.has(loc);
    });
    if (toDelete.length > 0) {
      toDelete.forEach(ev => {
        deleteEvent(ev.id, ev.location || ev.name).catch(err => {
          console.warn('Could not delete legacy default event:', ev.id, err);
        });
      });
    }
  }, [rawEvents, isAdmin, legacyDefaults]);

  // Map real Firestore orders
  const orders: OrderItem[] = useMemo(() => {
    if (!rawOrders || rawOrders.length === 0) return [];
    return rawOrders.map(o => ({
      key: o.key || o.id || `${o.code}-${o.lang || 'EN'}`,
      bundle: o.bundle,
      lang: o.lang,
      title: o.title,
      code: o.code,
      qty: Number(o.qty) || 0,
      packs: o.packs ? Number(o.packs) : undefined,
      orderedDate: o.orderedDate || new Date().toISOString().slice(0, 10),
      shortOf: o.shortOf,
      received: o.received
    }));
  }, [rawOrders]);

  // Map real Firestore audit logs to Movements ledger
  const movements: Movement[] = useMemo(() => {
    if (!rawLogs || rawLogs.length === 0) return [];

    const humanizeOptions = {
      inventoryItems: rawInventory || [],
      events: rawEvents || [],
      orders: rawOrders || []
    };

    return rawLogs.map(log => {
      let dateStr = '';
      let isoStr = '';
      const effectiveDate = log.metadata?.occurredAt;
      if (effectiveDate && typeof effectiveDate === 'string' && effectiveDate.length >= 10) {
        isoStr = effectiveDate.slice(0, 10);
        try {
          const [y, m, d] = isoStr.split('-').map(Number);
          const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          dateStr = (d && m) ? `${d} ${months[m - 1]}` : isoStr;
        } catch {
          dateStr = isoStr;
        }
      } else if (log.timestamp && typeof log.timestamp.toDate === 'function') {
        const d = log.timestamp.toDate();
        isoStr = d.toISOString().slice(0, 10);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        dateStr = `${d.getDate()} ${months[d.getMonth()]}`;
      } else {
        const d = new Date();
        isoStr = d.toISOString().slice(0, 10);
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        dateStr = `${d.getDate()} ${months[d.getMonth()]}`;
      }

      const humanized = humanizeAuditLog(log, humanizeOptions);

      return {
        id: log.id,
        iso: isoStr,
        date: dateStr,
        kind: humanized.kind,
        what: humanized.what,
        detail: humanized.detail,
        delta: humanized.delta
      };
    }).sort((a, b) => {
      if (a.iso && b.iso && a.iso !== b.iso) {
        return b.iso.localeCompare(a.iso);
      }
      return 0;
    });
  }, [rawLogs, rawInventory, rawEvents, rawOrders]);

  // Helper date formatter
  const getTodayFormatted = () => {
    const d = new Date();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${d.getDate()} ${months[d.getMonth()]}`;
  };

  const getTodayIso = () => new Date().toISOString().slice(0, 10);

  // Auto-reconciliation check for the 9/18/26 delivery (32 Bible EN, 32 Bible ES, 30 Basic Elements EN, 30 Basic Elements ES)
  useEffect(() => {
    if (!isAuthorized || !rawInventory || rawInventory.length === 0 || !rawLogs) {
      return;
    }

    const sessionKey = 'has_checked_sept18_reconciliation_v2';
    if (sessionStorage.getItem(sessionKey)) {
      return;
    }

    if (!isSept18DeliveryReconciled(rawInventory, rawLogs)) {
      setReconciliationStatus(prev => ({ ...prev, reconciling: true }));
      reconcileSept18Delivery(rawInventory, rawLogs)
        .then(res => {
          sessionStorage.setItem(sessionKey, 'true');
          setReconciliationStatus({ checked: true, reconciling: false, message: res.message });
        })
        .catch(err => {
          console.warn('Auto reconciliation check error:', err);
          setReconciliationStatus({ checked: true, reconciling: false });
        });
    } else {
      sessionStorage.setItem(sessionKey, 'true');
      setReconciliationStatus({ checked: true, reconciling: false });
    }
  }, [isAuthorized, rawInventory, rawLogs]);

  const handleManualReconcileSept18 = async () => {
    setReconciliationStatus(prev => ({ ...prev, reconciling: true }));
    try {
      const res = await reconcileSept18Delivery(rawInventory, rawLogs);
      setReconciliationStatus({ checked: true, reconciling: false, message: res.message });
    } catch (err: any) {
      setReconciliationStatus({ checked: true, reconciling: false, message: err?.message || 'Reconciliation failed' });
    }
  };

  // Calculate flagged items count for Sidebar badge
  const flaggedOrderCount = useMemo(() => {
    return titles.reduce((acc, t) => {
      const threshold = settings.reorder[t.cat] || t.reorder;
      const lowEds = t.editions.filter(ed => ed.stock < threshold);
      return acc + lowEds.length;
    }, 0);
  }, [titles, settings]);

  // Handlers for Stock Adjustments - writes directly to Firestore
  const handleAdjustStock = async (
    codeKey: string, 
    newStock: number, 
    note: string, 
    date?: string,
    langHint?: Language,
    targetDocId?: string
  ) => {
    try {
      const occurredAt = date || getTodayIso();
      const codeUpper = codeKey.toUpperCase();
      let lang: Language = 'EN';
      if (langHint) {
        lang = langHint;
      } else if (
        codeUpper.endsWith('-EN') || 
        codeUpper.endsWith('_EN') || 
        codeUpper.includes('-001-EN') || 
        codeUpper.includes('-ENGLISH') ||
        codeUpper.includes('(EN)')
      ) {
        lang = 'EN';
      } else if (
        codeUpper.endsWith('-ES') || 
        codeUpper.endsWith('_ES') || 
        codeUpper.includes('-002-ES') || 
        codeUpper.includes('-SPANISH') ||
        codeUpper.includes('(ES)')
      ) {
        lang = 'ES';
      }

      const cleanBaseCode = codeKey
        .replace(/-(001|002)-(EN|ES)$/i, '')
        .replace(/-(EN|ES)$/i, '')
        .trim();

      let item = targetDocId ? rawInventory.find(i => i.id === targetDocId) : undefined;
      if (!item) {
        item = findMatchingInventoryItem(rawInventory, codeKey, lang);
      }

      if (item) {
        let prevStock = Number(item.stockLevel ?? item.stock ?? 0);
        const hasEditions = Array.isArray(item.editions) && item.editions.length > 0;
        const reorderThreshold = Number(item.reorder) || 50;

        let updatePayload: any = {
          stockLevel: newStock,
          stock: newStock,
          status: newStock === 0 ? 'Out' : newStock < reorderThreshold ? 'Low' : 'Healthy'
        };

        if (hasEditions) {
          const matchedEd = item.editions.find((e: any) => {
            const edLang = String(e.lang || '').toUpperCase().includes('ES') ? 'ES' : 'EN';
            return edLang === lang;
          });
          if (matchedEd) {
            prevStock = Number(matchedEd.stock ?? matchedEd.stockLevel ?? prevStock);
          }

          const updatedEditions = item.editions.map((ed: any) => {
            const edLang = String(ed.lang || '').toUpperCase().includes('ES') ? 'ES' : 'EN';
            if (edLang === lang) {
              return { ...ed, stock: newStock, stockLevel: newStock };
            }
            return ed;
          });
          updatePayload.editions = updatedEditions;
          const totalStock = updatedEditions.reduce((sum: number, ed: any) => sum + (Number(ed.stock) || 0), 0);
          updatePayload.stockLevel = totalStock;
          updatePayload.stock = totalStock;
          updatePayload.status = totalStock === 0 ? 'Out' : totalStock < reorderThreshold ? 'Low' : 'Healthy';
        }

        const diff = newStock - prevStock;

        await updateInventoryItem(item.id, updatePayload, undefined, note, occurredAt);
        await createAuditLog('STOCK_ADJUSTED', item.id, 'inventory', note || `Stock adjusted from ${prevStock} to ${newStock} (${lang})`, {
          delta: diff,
          previousStock: prevStock,
          newStock,
          sku: item.sku || codeKey,
          lang,
          occurredAt,
          note: note?.trim() || undefined
        });
      } else {
        // Create new item in Firestore if not existing
        const targetTitle = titles.find(t => t.code === cleanBaseCode);
        const titleName = targetTitle 
          ? (lang === 'ES' 
              ? (targetTitle.editions.find(e => e.lang === 'ES')?.title || resolveHumanTitle('', 'ES', targetTitle.name, cleanBaseCode))
              : (targetTitle.editions.find(e => e.lang === 'EN')?.title || targetTitle.name))
          : resolveHumanTitle(codeKey, lang, undefined, cleanBaseCode);
        const cat = targetTitle?.cat || 'Tract';
        const docRef = await addInventoryItem({
          sku: codeKey,
          title: titleName,
          category: cat === 'Bible' ? 'Bibles' : cat === 'Booklet' ? 'Booklets' : 'Tracts',
          language: lang === 'ES' ? 'Spanish' : 'English',
          stockLevel: newStock,
          stock: newStock,
          status: newStock === 0 ? 'Out' : newStock < 100 ? 'Low' : 'Healthy',
          unitPrice: 0,
          baseCode: cleanBaseCode,
          baseName: targetTitle?.name || titleName
        });
        if (docRef) {
          await createAuditLog('STOCK_ADJUSTED', docRef.id, 'inventory', `Initial stock set to ${newStock} (${lang})`, {
            delta: newStock,
            newStock,
            sku: codeKey,
            lang,
            occurredAt,
            note: note?.trim() || undefined
          });
        }
      }
    } catch (err) {
      console.error('Failed to adjust stock in database:', err);
      throw err;
    }
  };

  // Handlers for Saving Titles (Add / Edit) - writes directly to Firestore
  const handleSaveTitle = async (originalCode: string | null, nextTitle: Title) => {
    try {
      let codeToUse = nextTitle.code?.trim();
      if (!codeToUse || codeToUse.endsWith('-') || codeToUse === 'TR' || codeToUse === 'BIB' || codeToUse === 'BKL') {
        codeToUse = generateProgrammaticCode(nextTitle.cat, titles);
      }
      const aliasesToSave = nextTitle.aliases || [];

      // 1. Identify all related inventory items in rawInventory
      const allRelated = rawInventory.filter(i => {
        const { baseCode } = extractBaseCode(i);
        return (
          baseCode === codeToUse || 
          (originalCode && baseCode === originalCode) || 
          i.baseCode === codeToUse || 
          (originalCode && i.baseCode === originalCode) ||
          i.sku === codeToUse ||
          (originalCode && i.sku === originalCode) ||
          (originalCode && i.sku?.startsWith(`${originalCode}-`)) ||
          i.sku?.startsWith(`${codeToUse}-`)
        );
      });

      // 2. Save each edition
      for (const ed of nextTitle.editions) {
        const sku = generateEditionSku(codeToUse, ed.lang);
        const humanTitle = resolveHumanTitle(ed.title || nextTitle.name, ed.lang, nextTitle.name, codeToUse);
        const existing = findMatchingInventoryItem(rawInventory, sku, ed.lang) || 
          rawInventory.find(i => 
            i.sku === sku || 
            i.sku === `${codeToUse}-${ed.lang}` || 
            (originalCode && (i.baseCode === originalCode || i.sku?.startsWith(`${originalCode}-`)) && normalizeLang(i) === ed.lang)
          );
        
        const catStr = nextTitle.cat === 'Bible' ? 'Bibles' : nextTitle.cat === 'Booklet' ? 'Booklets' : 'Tracts';
        const payload = {
          sku,
          title: humanTitle,
          category: catStr,
          language: ed.lang === 'ES' ? 'Spanish' : 'English',
          lang: ed.lang,
          stockLevel: ed.stock,
          status: ed.stock === 0 ? 'Out' : ed.stock < nextTitle.reorder ? 'Low' : 'Healthy',
          unitPrice: 0,
          pack: nextTitle.pack,
          reorder: nextTitle.reorder,
          baseCode: codeToUse,
          baseName: nextTitle.name,
          aliases: aliasesToSave
        };

        if (existing) {
          await updateInventoryItem(existing.id, payload);
        } else {
          const docRef = await addInventoryItem(payload);
          if (docRef && ed.stock > 0) {
            await createAuditLog('STARTING_STOCK', docRef.id, 'inventory', `Starting stock of ${ed.stock} units for ${humanTitle}`, {
              delta: ed.stock,
              sku
            });
          }
        }
      }

      // 3. Update aliases and metadata on any other related documents in Firestore
      for (const relItem of allRelated) {
        if (!nextTitle.editions.some(ed => generateEditionSku(codeToUse, ed.lang) === relItem.sku)) {
          await updateInventoryItem(relItem.id, {
            aliases: aliasesToSave,
            baseCode: codeToUse,
            baseName: nextTitle.name,
            reorder: nextTitle.reorder,
            pack: nextTitle.pack
          });
        }
      }
    } catch (err) {
      console.error('Failed to save title in database:', err);
      throw err;
    }
  };

  // Handlers for Count Flow - updates Firestore stock atomically & logs event
  const handleSaveDraft = async (lines: EventLine[], currentStep: number) => {
    const targetEventId = activeCountEvent?.id;
    if (targetEventId) {
      try {
        const eventRef = doc(db, 'events', targetEventId);
        const totalTook = lines.reduce((sum, l) => sum + (l.took || 0), 0);
        await updateDoc(eventRef, {
          lines,
          materialsDistributed: totalTook,
          updatedAt: serverTimestamp()
        });
      } catch (err) {
        console.warn('Could not auto-sync draft lines to Firestore:', err);
      }
    }
  };

  const handleStartCount = (eventItem?: EventItem) => {
    let nextEvent: { name: string; date: string; id?: string };
    if (eventItem) {
      nextEvent = {
        name: eventItem.location,
        date: eventItem.date,
        id: eventItem.id
      };
    } else {
      // If we already have an activeCountEvent saved from a draft, prioritize restoring it
      const savedEventRaw = localStorage.getItem('lit_ledger_active_count_event');
      let restoredFromSaved = false;
      if (savedEventRaw) {
        try {
          const parsed = JSON.parse(savedEventRaw);
          if (parsed && (parsed.name || parsed.id)) {
            nextEvent = parsed;
            restoredFromSaved = true;
          }
        } catch {}
      }

      if (!restoredFromSaved) {
        const nextPlanned = events.find(e => e.planned);
        if (nextPlanned) {
          nextEvent = {
            name: nextPlanned.location,
            date: nextPlanned.date,
            id: nextPlanned.id
          };
        } else {
          nextEvent = {
            name: 'CISA outreach distribution',
            date: getTodayIso(),
            id: undefined
          };
        }
      }
    }
    setActiveCountEvent(nextEvent!);
    setIsCounting(true);
    try {
      localStorage.setItem('lit_ledger_is_counting', 'true');
      localStorage.setItem('lit_ledger_active_count_event', JSON.stringify(nextEvent!));
    } catch {}
  };

  const handlePostCount = async (lines: EventLine[]) => {
    try {
      // 1. Prepare shelf stocks in Firestore
      const updates = buildCountStockUpdates(lines, rawInventory, findMatchingInventoryItem);
      const totalPassed = lines.reduce((sum, l) => sum + Math.max(0, (l.took || 0) - (l.back || 0)), 0);

      const eventName = activeCountEvent?.name || 'Outreach event';
      const eventDate = activeCountEvent?.date || getTodayIso();
      const eventId = activeCountEvent?.id;

      // Safely parse date
      let eventDateTimestamp: Timestamp;
      try {
        const parsed = new Date(eventDate);
        if (isNaN(parsed.getTime())) {
          eventDateTimestamp = Timestamp.fromDate(new Date());
        } else {
          eventDateTimestamp = Timestamp.fromDate(parsed);
        }
      } catch {
        eventDateTimestamp = Timestamp.fromDate(new Date());
      }

      // Calculate category breakdown accurately
      const categoryStats = calculateCategoryStatsFromLines(lines, rawInventory);
      if (totalPassed > 0 && categoryStats.total === 0) {
        categoryStats.total = totalPassed;
      }

      // 2. Prepare event payload
      const eventData: any = {
        planned: false,
        status: 'Completed',
        materialsDistributed: totalPassed,
        lines,
        categoryStats,
        updatedAt: serverTimestamp()
      };

      if (!eventId) {
        eventData.name = eventName;
        eventData.location = eventName;
        eventData.date = eventDateTimestamp;
        eventData.createdAt = serverTimestamp();
      }

      // 3. Atomically update shelf stocks, notifications, audit log, and event in a single batch
      const { savedEventId } = await batchApplyCountStockUpdates(updates, {
        event: {
          id: eventId,
          data: eventData
        },
        auditLog: {
          targetId: eventId || 'event',
          details: `Count posted — ${eventName}. ${totalPassed} items passed out.`,
          metadata: {
            delta: -totalPassed,
            linesCount: lines.length,
            materialsDistributed: totalPassed
          }
        }
      });

      if (savedEventId) {
        setSelectedEventIdForRecord(savedEventId);
      }

      // 4. Clean up active count session storage
      try {
        localStorage.removeItem('lit_ledger_is_counting');
        localStorage.removeItem('lit_ledger_active_count_event');
      } catch {}
    } catch (err) {
      console.error('Failed to post count to database:', err);
      throw err;
    }
  };

  const handleCompleteEvent = async (eventId: string) => {
    try {
      const eventRef = doc(db, 'events', eventId);
      await updateDoc(eventRef, {
        planned: false,
        status: 'Completed',
        updatedAt: serverTimestamp()
      });
      await createAuditLog('EVENT_UPDATED', eventId, 'event', `Completed event`);
    } catch (err) {
      console.error('Failed to complete event:', err);
    }
  };

  // Handlers for Additive Corrections
  const handlePostCorrection = async (
    eventId: string,
    note: string,
    changes: { key: string; from: number; to: number }[]
  ) => {
    try {
      let netDelta = 0;

      // Update lines and corrections in Firestore event
      const targetEvent = events.find(e => e.id === eventId);
      if (targetEvent) {
        const updatedLines = targetEvent.lines.map(l => {
          const ch = changes.find(c => c.key === l.key || c.key === l.code);
          return ch ? { ...l, back: ch.to } : l;
        });

        const newCorrection = {
          id: `c-${Date.now()}`,
          when: getTodayFormatted(),
          by: user?.displayName || 'Admin',
          note,
          changes
        };

        const totalPassed = updatedLines.reduce((sum, l) => sum + Math.max(0, (l.took || 0) - (l.back || 0)), 0);

        const eventRef = doc(db, 'events', eventId);
        await updateDoc(eventRef, {
          lines: updatedLines,
          corrections: [...(targetEvent.corrections || []), newCorrection],
          materialsDistributed: totalPassed,
          updatedAt: serverTimestamp()
        });
      }

      // Adjust shelf stocks in Firestore
      for (const ch of changes) {
        const delta = ch.to - ch.from;
        netDelta += delta;

        const isEnglish = ch.key.endsWith('-EN') || ch.key.includes('-001-EN') || ch.key.includes('_EN');
        const isSpanish = !isEnglish && (ch.key.endsWith('-ES') || ch.key.includes('-002-ES') || ch.key.includes('_ES') || ch.key.includes('-SPANISH'));
        const lang: Language = isSpanish ? 'ES' : 'EN';

        const item = findMatchingInventoryItem(rawInventory, ch.key, lang);
        if (item) {
          const currentStock = Number(item.stockLevel ?? item.stock ?? 0);
          const newStock = Math.max(0, currentStock + delta);
          const reorderThreshold = Number(item.reorder) || 50;
          const status = newStock === 0 ? 'Out' : newStock < reorderThreshold ? 'Low' : 'Healthy';
          const updatePayload: any = { 
            stockLevel: newStock, 
            stock: newStock,
            status
          };

          if (Array.isArray(item.editions) && item.editions.length > 0) {
            updatePayload.editions = item.editions.map((ed: any) => {
              const edLang = String(ed.lang || '').toUpperCase().includes('ES') ? 'ES' : 'EN';
              if (edLang === lang) {
                const currentEdStock = Number(ed.stock ?? ed.stockLevel ?? 0);
                const nextEdStock = Math.max(0, currentEdStock + delta);
                return { ...ed, stock: nextEdStock, stockLevel: nextEdStock };
              }
              return ed;
            });
            const totalStock = updatePayload.editions.reduce((sum: number, ed: any) => sum + (Number(ed.stock) || 0), 0);
            updatePayload.stockLevel = totalStock;
            updatePayload.stock = totalStock;
            updatePayload.status = totalStock === 0 ? 'Out' : totalStock < reorderThreshold ? 'Low' : 'Healthy';
          }
          await updateInventoryItem(item.id, updatePayload);
        }
      }

      await createAuditLog('CORRECTION_FILED', eventId, 'event', `Correction filed: ${note}`, {
        delta: netDelta,
        changes
      });
    } catch (err) {
      console.error('Failed to post correction to database:', err);
      throw err;
    }
  };

  // Handlers for Ordering & Receiving Deliveries - writes directly to Firestore
  const handleMarkOrdered = async (
    toOrder: { code: string; title: string; lang?: string; qty: number; packs?: number; bundle?: string }[]
  ) => {
    try {
      for (const item of toOrder) {
        const key = item.bundle ? `BND-${item.bundle}` : item.code;
        await addOrderItem({
          key,
          bundle: item.bundle || '',
          title: item.title,
          code: item.code,
          lang: item.lang || 'EN',
          qty: item.qty,
          packs: item.packs || 1,
          orderedDate: getTodayFormatted(),
          status: 'ordered'
        });
      }
      setActiveTab('order');
    } catch (err) {
      console.error('Failed to mark orders in database:', err);
    }
  };

  const handleReceiveDelivery = async (
    receipts: { code: string; title: string; lang: 'EN' | 'ES'; qty: number }[],
    remainingOrders: OrderItem[],
    checkInDate?: string
  ) => {
    try {
      const effectiveDate = checkInDate || getTodayIso();
      let totalReceived = 0;

      // Increment stocks in Firestore
      for (const r of receipts) {
        totalReceived += r.qty;
        let item = findMatchingInventoryItem(rawInventory, r.code, r.lang, r.title);

        if (item) {
          const currentStock = Number(item.stockLevel ?? item.stock ?? 0);
          const newStock = currentStock + r.qty;
          const updatePayload: any = { stockLevel: newStock, stock: newStock, lang: r.lang };

          if (Array.isArray(item.editions) && item.editions.length > 0) {
            updatePayload.editions = item.editions.map((ed: any) => {
              const edLang = String(ed.lang || '').toUpperCase().includes('ES') ? 'ES' : 'EN';
              if (edLang === r.lang) {
                const currentEdStock = Number(ed.stock ?? ed.stockLevel ?? 0);
                return { ...ed, stock: currentEdStock + r.qty, stockLevel: currentEdStock + r.qty };
              }
              return ed;
            });
          }
          await updateInventoryItem(item.id, updatePayload);

          await createAuditLog('STOCK_UPDATE', item.id, 'inventory', `Delivery check-in: +${r.qty} units received (${r.title})`, {
            delta: r.qty,
            previousStock: currentStock,
            newStock: newStock,
            sku: item.sku || r.code,
            title: r.title,
            lang: r.lang,
            occurredAt: effectiveDate,
            note: `Delivery check-in received on ${effectiveDate}`
          });
        } else {
          // If not existing yet in Firestore, create it
          const { baseCode: cleanBaseCode, baseName, category } = extractBaseCode({
            sku: r.code,
            title: r.title,
            category: r.code.startsWith('BIB') ? 'Bible' : (r.code.startsWith('BKL') || (r.title && r.title.toLowerCase().includes('element'))) ? 'Booklet' : undefined
          });

          const targetTitle = titles.find(t => t.code === cleanBaseCode);
          const titleName = r.title || 
            (targetTitle 
              ? (r.lang === 'ES' 
                  ? (targetTitle.editions.find(e => e.lang === 'ES')?.title || resolveHumanTitle('', 'ES', targetTitle.name, cleanBaseCode))
                  : (targetTitle.editions.find(e => e.lang === 'EN')?.title || targetTitle.name))
              : resolveHumanTitle(r.code, r.lang, undefined, cleanBaseCode));

          const cat = targetTitle?.cat || category || 'Booklet';
          const canonicalSku = generateEditionSku(cleanBaseCode, r.lang);

          const docRef = await addInventoryItem({
            sku: canonicalSku,
            title: titleName,
            category: cat === 'Bible' ? 'Bibles' : cat === 'Booklet' ? 'Booklets' : 'Tracts',
            language: r.lang === 'ES' ? 'Spanish' : 'English',
            stockLevel: r.qty,
            stock: r.qty,
            status: r.qty === 0 ? 'Out' : r.qty < 100 ? 'Low' : 'Healthy',
            unitPrice: 0,
            baseCode: cleanBaseCode,
            baseName: targetTitle?.name || baseName || titleName
          });

          if (docRef) {
            await createAuditLog('STOCK_UPDATE', docRef.id, 'inventory', `Initial stock received via delivery check-in: +${r.qty} units (${titleName})`, {
              delta: r.qty,
              previousStock: 0,
              newStock: r.qty,
              sku: canonicalSku,
              title: titleName,
              lang: r.lang,
              occurredAt: effectiveDate,
              note: `Delivery check-in received on ${effectiveDate}`
            });
          }
        }
      }

      // Update remaining orders in Firestore
      for (const r of receipts) {
        const orderDoc = rawOrders.find(o => 
          o.code === r.code || 
          o.key === r.code || 
          o.key === `${r.code}-${r.lang}` ||
          (o.code && `${o.code}-${o.lang || 'EN'}` === r.code) ||
          (o.title === r.title && (o.lang === r.lang || !o.lang))
        );
        if (orderDoc) {
          const remaining = remainingOrders.find(o => 
            o.code === r.code || 
            o.key === orderDoc.key || 
            o.key === `${r.code}-${r.lang}` ||
            (o.code && `${o.code}-${o.lang || 'EN'}` === r.code)
          );
          if (!remaining) {
            await deleteOrderItem(orderDoc.id);
          } else {
            await updateOrderItem(orderDoc.id, { qty: remaining.qty });
          }
        }
      }

      const itemsSummary = receipts.map(r => `${r.qty} ${r.title} (${r.lang})`).join(', ');
      await createAuditLog('DELIVERY_RECEIVED', 'delivery', 'inventory', `Delivery check-in: ${totalReceived} units received into inventory (${itemsSummary})`, {
        delta: totalReceived,
        receiptsCount: receipts.length,
        occurredAt: effectiveDate,
        orderTitle: `Literature delivery (${effectiveDate})`,
        itemsSummary,
        items: receipts.map(r => ({ ...r }))
      });
    } catch (err) {
      console.error('Failed to receive delivery in database:', err);
    }
  };

  const handleCancelOrder = async (orderKey: string) => {
    try {
      const orderDoc = rawOrders.find(o => o.key === orderKey || o.id === orderKey);
      if (orderDoc) {
        await deleteOrderItem(orderDoc.id);
      }
    } catch (err) {
      console.error('Failed to cancel order in database:', err);
    }
  };

  const handleSaveSettings = async (nextSettings: SettingsData) => {
    try {
      const payload: Record<string, any> = {
        hallName: nextSettings.hallName,
        reorder: nextSettings.reorder,
        pack: nextSettings.pack
      };
      if (isAdmin) payload.people = nextSettings.people;
      await saveSystemSettings(payload);
    } catch (err) {
      console.error('Failed to save settings in database:', err);
    }
  };

  const handleSaveSupplyUsage = async (supplyUsage: SupplyUsageSettings) => {
    try {
      await saveSystemSettings({ supplyUsage });
    } catch (err) {
      console.error('Failed to save supply usage settings:', err);
    }
  };

  const handleAddAllToOrderList = () => {
    setActiveTab('order');
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#191c20] font-sans antialiased">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:rounded focus:bg-white focus:px-4 focus:py-2 focus:text-[13px] focus:font-semibold focus:text-[#1f5f8b] focus:shadow-lg focus:outline-2 focus:outline-offset-2 focus:outline-[#1f5f8b]"
      >
        Skip to main content
      </a>

      {/* Navigation Rail */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={(tab) => {
          setActiveTab(tab);
          setSelectedEventIdForRecord(null);
        }}
        hallName={settings.hallName}
        flaggedOrderCount={flaggedOrderCount}
        lowConsumablesCount={lowConsumablesCount}
        onStartCount={() => handleStartCount()}
        isOpen={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        isDesktop={isDesktop}
        returnFocusRef={returnFocusRef}
        user={user}
        onLogin={login}
        onLogout={logout}
        isAdmin={isAdmin}
        hasActiveCountDraft={hasActiveCountDraft}
        isLoggingIn={isLoggingIn}
        loginStatusMessage={loginStatusMessage}
        loginError={loginError}
        onDismissLoginError={dismissLoginError}
      />

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64 min-h-0 bg-white">
        {/* Mobile Top Navigation */}
        <TopNav
          onOpenMobileNav={() => setMobileNavOpen(true)}
          isMobileNavOpen={mobileNavOpen}
          menuButtonRef={menuButtonRef}
          hallName={settings.hallName}
          user={user}
          onLogin={login}
          onLogout={logout}
          isLoggingIn={isLoggingIn}
        />

        <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col min-w-0 min-h-0 outline-none">

        {/* Login UX Reassurance Overlay Mask */}
        {isLoggingIn && (
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-2xl border border-[#dcdee3] max-w-sm w-full p-6 text-center space-y-4 animate-in fade-in zoom-in-95 duration-200">
              <div className="w-14 h-14 mx-auto rounded-full bg-[#e9f1f7] text-[#1f5f8b] flex items-center justify-center">
                <RefreshCw className="w-7 h-7 animate-spin text-[#1f5f8b]" />
              </div>
              <div>
                <h3 className="text-[17px] font-bold text-[#191c20]">Connecting with Google</h3>
                <p className="text-[13px] text-[#44474e] mt-1.5 leading-relaxed">
                  {loginStatusMessage || 'Opening Google sign-in window and synchronizing...'}
                </p>
              </div>
              <div className="bg-[#f6f7f9] border border-[#dcdee3] rounded-lg p-3 text-[12px] text-[#525760] text-left">
                <p className="font-semibold text-[#191c20] mb-0.5">Check for popup window:</p>
                <p>If the Google window didn&apos;t appear in front, check if your browser minimized it or blocked popups in the address bar.</p>
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={dismissLoginError}
                  className="text-[12px] text-[#525760] hover:text-[#191c20] underline cursor-pointer"
                >
                  Dismiss this notice
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Database Authorization & Connection State Banner */}
        {!isAuthorized && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex items-center justify-between gap-3 text-[12.5px] text-amber-800">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-800 flex-none" />
              <span>
                You are signed in as <strong>{user?.email}</strong>, awaiting administrator authorization to access live inventory records.
              </span>
            </div>
          </div>
        )}

        {/* Empty Database Helper Banner */}
        {isAuthorized && !loading && inventoryLoaded && titles.length === 0 && (
          <div className="bg-[#f6f7f9] border-b border-[#dcdee3] px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[13px]">
            <div className="flex items-center gap-2 text-[#44474e]">
              <Database className="w-4 h-4 text-[#1f5f8b]" />
              <span>
                Connected to live database. Ready for inventory records.
              </span>
            </div>
            <button
              onClick={() => setActiveTab('inventory')}
              className="px-3 py-1 bg-[#1f5f8b] hover:bg-[#17496c] text-white text-[12px] font-semibold rounded flex items-center gap-1.5 cursor-pointer shadow-xs self-start sm:self-auto"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>Add First Inventory Item</span>
            </button>
          </div>
        )}

        {/* View Switcher */}
        {activeTab === 'overview' && (
          <OverviewView
            titles={titles}
            events={events}
            movements={movements}
            orders={orders}
            rawLogs={rawLogs}
            rawInventory={rawInventory}
            onNavigate={(tab) => {
              setActiveTab(tab);
              setSelectedEventIdForRecord(null);
            }}
            onStartCount={() => handleStartCount()}
            onAddAllToOrderList={handleAddAllToOrderList}
            hasActiveCountDraft={hasActiveCountDraft}
          />
        )}

        {activeTab === 'inventory' && (
          <InventoryView
            titles={titles}
            rawInventory={rawInventory}
            rawLogs={rawLogs}
            events={events}
            onAdjustStock={handleAdjustStock}
            onSaveTitle={handleSaveTitle}
            onNavigateConsumables={() => setActiveTab('consumables')}
          />
        )}

        {activeTab === 'consumables' && (
          <ConsumablesView
            items={consumables}
            supplyUsage={settings.supplyUsage}
            onSaveSupplyUsage={handleSaveSupplyUsage}
            onUpdateItem={handleUpdateConsumable}
            onAddItem={handleAddConsumable}
            onDeleteItem={handleDeleteConsumable}
            onResetToSeed={handleResetConsumables}
          />
        )}

        {activeTab === 'events' && (
          <EventsView
            events={events}
            onStartCountForEvent={(ev) => handleStartCount(ev)}
            onSavePlannedEvent={async (date, location) => {
              try {
                await addEvent({
                  name: location,
                  location,
                  date: Timestamp.fromDate(new Date(date)),
                  planned: true,
                  status: 'Scheduled',
                  materialsDistributed: 0,
                  lines: []
                });
              } catch (err) {
                console.error('Failed to create planned event:', err);
              }
            }}
            onPostCorrection={handlePostCorrection}
            onCompleteEvent={handleCompleteEvent}
            selectedEventId={selectedEventIdForRecord}
            onClearSelectedEvent={() => setSelectedEventIdForRecord(null)}
          />
        )}

        {activeTab === 'order' && (
          <OrderListView
            titles={titles}
            orders={orders}
            onMarkOrdered={handleMarkOrdered}
            onReceiveDelivery={handleReceiveDelivery}
            onCancelOrder={handleCancelOrder}
          />
        )}

        {activeTab === 'history' && (
          <HistoryView
            movements={movements}
            onReconcile={handleManualReconcileSept18}
            isReconciling={reconciliationStatus.reconciling}
            reconciliationMessage={reconciliationStatus.message}
            titles={titles}
            rawLogs={rawLogs}
            events={events}
            rawInventory={rawInventory}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            titles={titles}
            rawInventory={rawInventory}
            settings={settings}
            isAdmin={isAdmin}
            onSaveSettings={handleSaveSettings}
          />
        )}
        </main>
        <PrivacyConsentBanner />
      </div>

      {/* Count Event Full Screen Takeover Flow */}
      {isCounting && (
        <CountEventFlow
          titles={titles}
          eventName={activeCountEvent?.name || activeEventItem?.location || 'CISA outreach distribution'}
          eventDate={activeCountEvent?.date || activeEventItem?.date || getTodayIso()}
          eventId={activeCountEvent?.id || activeEventItem?.id}
          initialLines={activeEventItem?.lines}
          onSaveDraft={handleSaveDraft}
          onPostCount={handlePostCount}
          onLeave={() => {
            setIsCounting(false);
            try {
              localStorage.setItem('lit_ledger_is_counting', 'false');
            } catch {}
          }}
          onViewRecord={() => {
            setIsCounting(false);
            setActiveCountEvent(null);
            try {
              localStorage.setItem('lit_ledger_is_counting', 'false');
              localStorage.removeItem('lit_ledger_active_count_event');
            } catch {}
            setActiveTab('events');
          }}
          onGoOrderList={() => {
            setIsCounting(false);
            setActiveCountEvent(null);
            try {
              localStorage.setItem('lit_ledger_is_counting', 'false');
              localStorage.removeItem('lit_ledger_active_count_event');
            } catch {}
            setActiveTab('order');
          }}
        />
      )}
    </div>
  );
}

export default App;
