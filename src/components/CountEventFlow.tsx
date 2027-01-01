import React, { useState, useEffect, useRef } from 'react';
import { Title, EventLine, Category } from '../types';
import { ArrowLeft, Check, ArrowRight, RotateCcw, AlertTriangle } from 'lucide-react';

interface CountEventFlowProps {
  titles: Title[];
  eventName: string;
  eventDate: string;
  eventId?: string;
  initialLines?: EventLine[];
  onSaveDraft?: (lines: EventLine[], step: number) => Promise<void> | void;
  onPostCount: (lines: EventLine[]) => Promise<void> | void;
  onLeave: () => void;
  onViewRecord: () => void;
  onGoOrderList: () => void;
  reorderSensitivity?: number;
  autoAdvanceOnEnter?: boolean;
}

interface WorkingItem {
  code: string;
  title: string;
  lang: 'EN' | 'ES';
  cat: Category;
  inStore: number;
  reorder: number;
  alias?: string;
  took: number;
  returned: number | null;
  baseCode?: string;
  parentName?: string;
  siblingTitles?: string[];
  companionTitle?: string;
  companionLang?: 'EN' | 'ES';
}

interface SavedCountDraft {
  eventId?: string;
  eventName: string;
  eventDate: string;
  step: 1 | 2 | 3 | 4;
  currentIndex: number;
  searchQuery?: string;
  itemsData: {
    [code: string]: {
      took: number;
      returned: number | null;
    };
  };
  lastSavedAt: number;
}

export const getStorageKey = (id?: string, name?: string, date?: string) => {
  if (id) return `lit_ledger_count_draft_event_${id}`;
  const safeName = (name || 'outreach').trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  const safeDate = (date || 'today').trim().replace(/[^a-z0-9]/g, '_');
  return `lit_ledger_count_draft_${safeName}_${safeDate}`;
};

export const CountEventFlow: React.FC<CountEventFlowProps> = ({
  titles,
  eventName,
  eventDate,
  eventId,
  initialLines,
  onSaveDraft,
  onPostCount,
  onLeave,
  onViewRecord,
  onGoOrderList,
  reorderSensitivity = 1,
  autoAdvanceOnEnter = true
}) => {
  const reorderAt = (reorder: number) => Math.round(reorder * reorderSensitivity);
  const storageKey = getStorageKey(eventId, eventName, eventDate);

  // Helper to load saved draft from localStorage with comprehensive fallback
  const loadSavedDraft = (): SavedCountDraft | null => {
    try {
      // 1. Check primary storageKey
      let raw = localStorage.getItem(storageKey);

      // 2. If not found and eventId exists, try name/date key
      if (!raw && eventId) {
        const altKey = getStorageKey(undefined, eventName, eventDate);
        raw = localStorage.getItem(altKey);
      }

      // 3. Fallback: check any active draft in localStorage matching this event
      if (!raw) {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k && k.startsWith('lit_ledger_count_draft_')) {
            const val = localStorage.getItem(k);
            if (val) {
              try {
                const parsed = JSON.parse(val);
                if (parsed && typeof parsed === 'object' && parsed.itemsData) {
                  if (
                    (eventId && parsed.eventId === eventId) ||
                    (eventName && parsed.eventName && parsed.eventName.toLowerCase() === eventName.toLowerCase())
                  ) {
                    raw = val;
                    break;
                  }
                }
              } catch {}
            }
          }
        }
      }

      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && parsed.itemsData) {
        return parsed;
      }
    } catch (err) {
      console.warn('Failed to parse saved count draft:', err);
    }
    return null;
  };

  // Helper to find saved took/returned data for an edition across localStorage and initialLines
  const findSavedItemData = (
    ed: { lang: 'EN' | 'ES'; title: string; stock: number; code?: string },
    t: Title,
    savedCounts: { [code: string]: { took: number; returned: number | null } }
  ): { took: number; returned: number | null } => {
    const primaryCode = `${t.code}-${ed.lang}`;
    const editionCode = ed.code;
    const baseCode = t.code;

    const candidates = [
      primaryCode,
      editionCode,
      baseCode,
      ed.title
    ].filter(Boolean) as string[];

    for (const key of candidates) {
      if (savedCounts[key] && typeof savedCounts[key].took === 'number') {
        return savedCounts[key];
      }
    }

    // Lookup in initialLines (e.g. from Firestore event document)
    if (initialLines && initialLines.length > 0) {
      const match = initialLines.find(l => 
        (editionCode && (l.code === editionCode || l.key === editionCode)) ||
        l.code === primaryCode ||
        l.key === primaryCode ||
        (l.lang === ed.lang && (l.title === ed.title || (t.name && l.title === t.name)))
      );
      if (match) {
        return {
          took: typeof match.took === 'number' ? match.took : 0,
          returned: typeof match.back === 'number' ? match.back : null
        };
      }
    }

    return { took: 0, returned: null };
  };

  // Initialize items from titles, restoring any saved take out or return numbers
  const buildInitialItems = (titlesList: Title[]): WorkingItem[] => {
    const draft = loadSavedDraft();
    const savedCounts = draft?.itemsData || {};

    const list: WorkingItem[] = [];
    titlesList.forEach(t => {
      const aliases = t.aliases || (t.alias ? [t.alias] : []);
      const siblingTitles = (t.editions || []).map(e => e.title).filter(Boolean);
      const enEdition = (t.editions || []).find(e => e.lang === 'EN');
      const esEdition = (t.editions || []).find(e => e.lang === 'ES');
      const enTitle = enEdition?.title || t.name;
      const esTitle = esEdition?.title || '';

      t.editions.forEach(ed => {
        const code = `${t.code}-${ed.lang}`;
        const saved = findSavedItemData(ed, t, savedCounts);
        const companionTitle = ed.lang === 'EN' ? esTitle : enTitle;
        const companionLang: 'EN' | 'ES' = ed.lang === 'EN' ? 'ES' : 'EN';

        list.push({
          code,
          title: ed.title,
          lang: ed.lang,
          cat: t.cat,
          inStore: ed.stock,
          reorder: t.reorder,
          alias: aliases.join(', '),
          took: saved.took,
          returned: saved.returned,
          baseCode: t.code,
          parentName: t.name,
          siblingTitles,
          companionTitle,
          companionLang
        });
      });
    });
    return list;
  };

  const [step, setStep] = useState<1 | 2 | 3 | 4>(() => {
    const draft = loadSavedDraft();
    if (draft && draft.step >= 1 && draft.step <= 3) {
      return draft.step;
    }
    if (initialLines && initialLines.some(l => l.took > 0)) {
      return 2;
    }
    return 1;
  });

  const [items, setItems] = useState<WorkingItem[]>(() => buildInitialItems(titles));

  // Keep items synchronized with titles when inventory loads or updates
  useEffect(() => {
    if (titles.length === 0) return;

    setItems(prevItems => {
      if (prevItems.length === 0) {
        return buildInitialItems(titles);
      }

      // Merge titles while strictly preserving any existing user edits in state
      const draft = loadSavedDraft();
      const savedCounts = draft?.itemsData || {};

      const nextList: WorkingItem[] = [];
      titles.forEach(t => {
        const aliases = t.aliases || (t.alias ? [t.alias] : []);
        const siblingTitles = (t.editions || []).map(e => e.title).filter(Boolean);
        const enEdition = (t.editions || []).find(e => e.lang === 'EN');
        const esEdition = (t.editions || []).find(e => e.lang === 'ES');
        const enTitle = enEdition?.title || t.name;
        const esTitle = esEdition?.title || '';

        t.editions.forEach(ed => {
          const code = `${t.code}-${ed.lang}`;
          const existing = prevItems.find(p => p.code === code || (p.title === ed.title && p.lang === ed.lang));
          const companionTitle = ed.lang === 'EN' ? esTitle : enTitle;
          const companionLang: 'EN' | 'ES' = ed.lang === 'EN' ? 'ES' : 'EN';

          let took = existing ? existing.took : 0;
          let returned = existing ? existing.returned : null;

          if (!existing) {
            const saved = findSavedItemData(ed, t, savedCounts);
            took = saved.took;
            returned = saved.returned;
          }

          nextList.push({
            code,
            title: ed.title,
            lang: ed.lang,
            cat: t.cat,
            inStore: ed.stock,
            reorder: t.reorder,
            alias: aliases.join(', '),
            took,
            returned,
            baseCode: t.code,
            parentName: t.name,
            siblingTitles,
            companionTitle,
            companionLang
          });
        });
      });
      return nextList;
    });
  }, [titles, initialLines]);

  const [currentIndex, setCurrentIndex] = useState<number>(() => {
    const draft = loadSavedDraft();
    return typeof draft?.currentIndex === 'number' ? draft.currentIndex : 0;
  });

  const [searchQuery, setSearchQuery] = useState<string>(() => {
    const draft = loadSavedDraft();
    return draft?.searchQuery || '';
  });

  const [lastSavedTime, setLastSavedTime] = useState<string | null>(() => {
    const draft = loadSavedDraft();
    if (draft?.lastSavedAt) {
      const d = new Date(draft.lastSavedAt);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return null;
  });

  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const draftSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSyncedLinesRef = useRef<string>('');

  // Category and Language Touch Filter States
  const [selectedCat, setSelectedCat] = useState<'All' | 'Tract' | 'Bible' | 'Booklet'>('All');
  const [selectedLang, setSelectedLang] = useState<'All' | 'EN' | 'ES'>('All');

  // Auto-save draft locally on every change so user never loses progress
  useEffect(() => {
    if (step === 4) {
      return;
    }

    // CRITICAL: NEVER wipe or save if titles or items haven't loaded yet!
    if (items.length === 0 || titles.length === 0) {
      return;
    }

    const itemsData: { [code: string]: { took: number; returned: number | null } } = {};
    let hasAnyData = false;

    items.forEach(i => {
      if (i.took > 0 || i.returned !== null) {
        hasAnyData = true;
        itemsData[i.code] = {
          took: i.took,
          returned: i.returned
        };
      }
    });

    if (hasAnyData || step > 1) {
      try {
        const payload: SavedCountDraft = {
          eventId,
          eventName,
          eventDate,
          step,
          currentIndex,
          searchQuery,
          itemsData,
          lastSavedAt: Date.now()
        };
        localStorage.setItem(storageKey, JSON.stringify(payload));
        // If eventId exists, also save to event-specific key to guarantee symmetry
        if (eventId) {
          localStorage.setItem(`lit_ledger_count_draft_event_${eventId}`, JSON.stringify(payload));
        }
        localStorage.setItem('lit_ledger_active_count_event', JSON.stringify({
          name: eventName,
          date: eventDate,
          id: eventId
        }));
        localStorage.setItem('lit_ledger_is_counting', 'true');
        const d = new Date();
        setLastSavedTime(d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } catch (err) {
        console.warn('Failed to save count draft to localStorage:', err);
      }
    } else {
      try {
        localStorage.removeItem(storageKey);
        if (eventId) {
          localStorage.removeItem(`lit_ledger_count_draft_event_${eventId}`);
        }
      } catch (err) {}
    }
  }, [items, step, currentIndex, searchQuery, storageKey, eventId, eventName, eventDate, titles.length]);

  // Debounced remote draft sync to Firestore (only when count lines actually change)
  useEffect(() => {
    if (step === 4 || isSubmitting || !onSaveDraft) {
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
      return;
    }

    const lines: EventLine[] = items
      .filter(i => i.took > 0 || i.returned !== null)
      .map(i => ({
        key: i.code,
        code: i.code,
        lang: i.lang,
        title: i.title,
        before: i.inStore,
        took: i.took,
        back: i.returned !== null ? i.returned : 0
      }));

    if (lines.length === 0) return;

    const serialized = JSON.stringify(lines);
    if (serialized === lastSyncedLinesRef.current) {
      return;
    }

    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
    }

    draftSyncTimerRef.current = setTimeout(() => {
      if (isSubmitting) return;
      lastSyncedLinesRef.current = serialized;
      onSaveDraft(lines, step);
    }, 1000);

    return () => {
      if (draftSyncTimerRef.current) {
        clearTimeout(draftSyncTimerRef.current);
        draftSyncTimerRef.current = null;
      }
    };
  }, [items, step, isSubmitting, onSaveDraft]);

  // Keyboard navigation for step 2
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (step !== 2) return;
      if (e.key === 'Enter' && autoAdvanceOnEnter) {
        e.preventDefault();
        handleNextItem();
      } else if (e.key === 'ArrowLeft' && (e.target as HTMLElement)?.tagName !== 'INPUT') {
        handlePrevItem();
      } else if (e.key === 'ArrowRight' && (e.target as HTMLElement)?.tagName !== 'INPUT') {
        handleNextItem();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  });

  const takenItems = items.filter(i => i.took > 0);
  const countedItems = takenItems.filter(i => i.returned !== null);
  const allCounted = takenItems.length > 0 && countedItems.length === takenItems.length;

  const activeIndex = Math.min(currentIndex, Math.max(0, takenItems.length - 1));
  const currentItem = takenItems[activeIndex];

  const totalLoadoutPieces = items.reduce((sum, i) => sum + (i.took || 0), 0);
  const totalTook = takenItems.reduce((sum, i) => sum + i.took, 0);
  const totalReturned = countedItems.reduce((sum, i) => sum + (i.returned || 0), 0);
  const totalPassed = countedItems.reduce((sum, i) => sum + (i.took - (i.returned || 0)), 0);

  const updateItem = (code: string, patch: Partial<WorkingItem>) => {
    setItems(prev => prev.map(i => i.code === code ? { ...i, ...patch } : i));
  };

  // Helper to match search query across English, Spanish, aliases, codes, canonical title, and companion edition
  // If an English title is searched, both English and Spanish editions of that same item are displayed!
  const itemMatchesSearch = (item: WorkingItem, query: string): boolean => {
    const q = query.trim().toLowerCase();
    if (!q) return true;

    // Direct title, code, or alias match
    if (item.title && item.title.toLowerCase().includes(q)) return true;
    if (item.code && item.code.toLowerCase().includes(q)) return true;
    if (item.alias && item.alias.toLowerCase().includes(q)) return true;

    // Match companion language edition (e.g. typing English name matches Spanish edition, and vice versa)
    if (item.companionTitle && item.companionTitle.toLowerCase().includes(q)) return true;

    // Match canonical / parent title (e.g. typing English name will match both English & Spanish of that item)
    if (item.parentName && item.parentName.toLowerCase().includes(q)) return true;
    if (item.baseCode && item.baseCode.toLowerCase().includes(q)) return true;

    // Match sibling editions of the same item
    if (item.siblingTitles && item.siblingTitles.some(st => st && st.toLowerCase().includes(q))) return true;

    return false;
  };

  // Bulk "All" handlers for Step 1, Step 2, and Step 3
  const handleTakeAllInStore = () => {
    setItems(prev => prev.map(item => {
      const matchCat = selectedCat === 'All' || item.cat === selectedCat;
      const matchLang = selectedLang === 'All' || item.lang === selectedLang;
      const matches = matchCat && matchLang && itemMatchesSearch(item, searchQuery);
      if (matches && item.inStore > 0) {
        return { ...item, took: item.inStore };
      }
      return item;
    }));
  };

  const handleClearAllTaking = () => {
    setItems(prev => prev.map(item => ({ ...item, took: 0, returned: null })));
  };

  const handleSetAllCameBack = (onlyUncounted = false) => {
    setItems(prev => prev.map(item => {
      if (item.took > 0) {
        if (!onlyUncounted || item.returned === null) {
          return { ...item, returned: item.took };
        }
      }
      return item;
    }));
  };

  const handleSetAllPassedOut = (onlyUncounted = false) => {
    setItems(prev => prev.map(item => {
      if (item.took > 0) {
        if (!onlyUncounted || item.returned === null) {
          return { ...item, returned: 0 };
        }
      }
      return item;
    }));
  };

  const handlePrevItem = () => {
    setCurrentIndex(prev => Math.max(0, prev - 1));
  };

  const handleNextItem = () => {
    if (activeIndex >= takenItems.length - 1) {
      setStep(3);
    } else {
      setCurrentIndex(prev => prev + 1);
    }
  };

  const handlePostSubmit = async () => {
    if (!allCounted || isSubmitting) return;
    setIsSubmitting(true);
    setSubmitError(null);
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    try {
      const lines: EventLine[] = takenItems.map(i => ({
        key: i.code,
        code: i.code,
        lang: i.lang,
        title: i.title,
        before: i.inStore,
        took: i.took,
        back: i.returned || 0
      }));

      // Post to backend and await database persistence
      await onPostCount(lines);

      // Clean up draft from storage
      try {
        localStorage.removeItem(storageKey);
        if (eventId) {
          localStorage.removeItem(`lit_ledger_count_draft_event_${eventId}`);
          localStorage.removeItem(getStorageKey(undefined, eventName, eventDate));
        }
        localStorage.removeItem('lit_ledger_is_counting');
        localStorage.removeItem('lit_ledger_active_count_event');
      } catch (err) {}

      setStep(4);
    } catch (err: any) {
      console.error('Failed to post count:', err);
      setSubmitError(err?.message || 'Failed to post count to the database. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDiscardDraft = async () => {
    if (draftSyncTimerRef.current) {
      clearTimeout(draftSyncTimerRef.current);
      draftSyncTimerRef.current = null;
    }
    lastSyncedLinesRef.current = '';
    try {
      localStorage.removeItem(storageKey);
      if (eventId) {
        localStorage.removeItem(`lit_ledger_count_draft_event_${eventId}`);
        localStorage.removeItem(getStorageKey(undefined, eventName, eventDate));
      }
      localStorage.removeItem('lit_ledger_is_counting');
      localStorage.removeItem('lit_ledger_active_count_event');
    } catch (err) {}

    if (onSaveDraft && eventId) {
      try {
        await onSaveDraft([], 1);
      } catch {}
    }

    const fresh: WorkingItem[] = [];
    titles.forEach(t => {
      const aliases = t.aliases || (t.alias ? [t.alias] : []);
      t.editions.forEach(ed => {
        fresh.push({
          code: `${t.code}-${ed.lang}`,
          title: ed.title,
          lang: ed.lang,
          cat: t.cat,
          inStore: ed.stock,
          reorder: t.reorder,
          alias: aliases.join(', '),
          took: 0,
          returned: null
        });
      });
    });

    setItems(fresh);
    setCurrentIndex(0);
    setSearchQuery('');
    setStep(1);
    setLastSavedTime(null);
    setShowDiscardConfirm(false);
  };

  const handleRestart = () => {
    try {
      localStorage.removeItem(storageKey);
      if (eventId) {
        localStorage.removeItem(`lit_ledger_count_draft_event_${eventId}`);
        localStorage.removeItem(getStorageKey(undefined, eventName, eventDate));
      }
      localStorage.removeItem('lit_ledger_is_counting');
      localStorage.removeItem('lit_ledger_active_count_event');
    } catch (err) {}
    handleDiscardDraft();
  };

  // Find low items after count
  const lowItemsAfterCount = takenItems.filter(i => {
    const passed = i.took - (i.returned || 0);
    const after = i.inStore - passed;
    return after < reorderAt(i.reorder);
  });

  const filteredItems = items.filter(item => {
    if (selectedCat !== 'All' && item.cat !== selectedCat) return false;
    if (selectedLang !== 'All' && item.lang !== selectedLang) return false;
    return itemMatchesSearch(item, searchQuery);
  });
  const hasActiveFilters = selectedCat !== 'All' || selectedLang !== 'All' || searchQuery.trim() !== '';

  return (
    <div className="fixed inset-0 bg-white z-50 flex flex-col md:flex-row overflow-hidden">
      {/* Left Progress Rail */}
      <aside className="w-full md:w-72 bg-[#f6f7f9] border-b md:border-b-0 md:border-r border-[#dcdee3] flex flex-col flex-none min-h-0">
        {/* Header */}
        <div className="px-3 py-2 md:p-5 border-b border-[#dcdee3] flex flex-wrap items-center justify-between gap-x-2 md:flex-col md:flex-nowrap md:items-stretch">
          <button
            onClick={onLeave}
            className="order-1 text-[12.5px] font-semibold text-[#1f5f8b] hover:underline flex items-center gap-1 cursor-pointer flex-none"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Leave count</span>
          </button>

          {/* Auto-save status and draft reset */}
          <div className="order-2 md:order-3 flex items-center justify-between gap-2 min-w-0 md:w-full md:mt-3 md:pt-2.5 md:border-t md:border-[#dcdee3]">
            <div className="flex items-center gap-1.5 text-[11px] text-[#1f5f8b] font-medium min-w-0">
              <Check className="w-3.5 h-3.5 flex-none" />
              <span className="truncate">{lastSavedTime ? `Saved at ${lastSavedTime}` : 'Auto-saving'}</span>
            </div>
            {(takenItems.length > 0 || step > 1) && step !== 4 && (
              <button
                type="button"
                onClick={() => setShowDiscardConfirm(true)}
                className="text-[11px] text-[#525760] hover:text-[#b3261e] underline cursor-pointer flex-none"
                title="Discard saved progress and start over"
              >
                Reset draft
              </button>
            )}
          </div>

          <div className="order-3 md:order-2 w-full mt-1 md:mt-3 flex items-baseline gap-2 min-w-0 md:block">
            <div className="font-bold text-[13px] md:text-[15px] text-[#191c20] tracking-tight leading-snug truncate min-w-0">
              {eventName}
            </div>
            <div className="text-[11px] md:text-[12px] text-[#525760] flex-none md:mt-0.5">{eventDate}</div>
          </div>
        </div>

        {/* Step Progress List */}
        <div className="flex md:block px-1 md:px-0 py-1 md:py-2 border-b border-[#dcdee3] md:space-y-0.5 overflow-x-auto">
          {[
            { num: 1, label: 'Take out', meta: takenItems.length > 0 ? `${takenItems.length} items` : '', canNav: true },
            { num: 2, label: 'Count back', meta: `${countedItems.length} / ${takenItems.length}`, canNav: takenItems.length > 0 },
            { num: 3, label: 'Review', meta: allCounted ? 'Ready' : '', canNav: takenItems.length > 0 },
            { num: 4, label: 'Posted', meta: '', canNav: false }
          ].map(s => {
            const active = step === s.num;
            const done = step > s.num;
            return (
              <div
                key={s.num}
                onClick={() => {
                  if (s.canNav && step !== 4) setStep(s.num as any);
                }}
                className={`
                  flex flex-1 md:flex-none items-center justify-center md:justify-between gap-1 md:gap-0 px-1.5 md:px-5 py-2 text-[11.5px] md:text-[13px] whitespace-nowrap transition-colors border-b-[3px] md:border-b-0 md:border-l-[3px]
                  ${s.canNav && step !== 4 ? 'cursor-pointer' : 'cursor-default'}
                  ${active
                    ? 'bg-white font-bold text-[#1f5f8b] border-[#1f5f8b]'
                    : done
                      ? 'text-[#44474e] border-transparent hover:bg-[#eef0f3]'
                      : 'text-[#5a6069] border-transparent'
                  }
                `}
              >
                <div className="flex items-center gap-1.5 md:gap-2.5">
                  <span className={`
                    w-4.5 h-4.5 rounded-full text-[10px] font-bold flex items-center justify-center flex-none
                    ${done 
                      ? 'bg-[#1f5f8b] text-white' 
                      : active 
                        ? 'border-2 border-[#1f5f8b] text-[#1f5f8b]' 
                        : 'border border-[#c9cbd2] text-[#5a6069]'
                    }
                  `}>
                    {done ? '✓' : s.num}
                  </span>
                  <span>{s.label}</span>
                </div>
                {s.meta && (
                  <span className="hidden md:inline font-mono text-[11px] text-[#5a6069] tabular-nums">
                    {s.meta}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Step 2 item jump rail */}
        {step === 2 && takenItems.length > 0 && (
          <div className="hidden md:flex flex-1 min-h-0 flex-col">
            <div className="px-5 pt-3.5 pb-2">
              <div className="flex items-center gap-2">
                <div className="flex-1 h-1.5 bg-[#dcdee3] rounded-full overflow-hidden">
                  <div 
                    className="h-full bg-[#1f5f8b] transition-all duration-200"
                    style={{ width: `${(countedItems.length / takenItems.length) * 100}%` }}
                  />
                </div>
                <span className="font-mono text-[11px] font-bold text-[#44474e] tabular-nums">
                  {countedItems.length} / {takenItems.length}
                </span>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar py-1 space-y-0.5">
              {takenItems.map((item, idx) => {
                const isCurrent = idx === activeIndex;
                const isDone = item.returned !== null;
                const passed = isDone ? item.took - (item.returned || 0) : null;

                return (
                  <div
                    key={item.code}
                    onClick={() => setCurrentIndex(idx)}
                    className={`
                      flex items-center justify-between px-5 py-2 text-[12.5px] cursor-pointer transition-colors
                      ${isCurrent 
                        ? 'bg-white font-bold text-[#1f5f8b] border-l-[3px] border-[#1f5f8b]' 
                        : isDone 
                          ? 'text-[#44474e] hover:bg-[#eef0f3] border-l-[3px] border-transparent' 
                          : 'text-[#5a6069] hover:bg-[#eef0f3] border-l-[3px] border-transparent'
                      }
                    `}
                  >
                    <div className="flex items-start gap-2 min-w-0 pr-2">
                      <span className={`
                        w-3.5 h-3.5 rounded-full text-[9px] font-bold flex items-center justify-center flex-none mt-0.5
                        ${isDone ? 'bg-[#1f5f8b] text-white' : isCurrent ? 'border-2 border-[#1f5f8b]' : 'border border-[#c9cbd2]'}
                      `}>
                        {isDone && '✓'}
                      </span>
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className={`text-[8.5px] font-bold px-1 rounded-xs flex-none ${item.lang === 'EN' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}`}>
                            {item.lang}
                          </span>
                          <span className="truncate">{item.title}</span>
                        </div>
                        {item.companionTitle && item.companionTitle !== item.title && (
                          <span className="text-[10.5px] text-[#5a6069] truncate">
                            {item.lang === 'ES' ? `EN: ${item.companionTitle}` : `ES: ${item.companionTitle}`}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#5a6069] flex-none tabular-nums">
                      {passed !== null ? passed : ''}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="p-4 border-t border-[#dcdee3]">
              <button
                onClick={() => setStep(3)}
                className={`
                  w-full py-2 px-3 rounded-md text-[13px] font-semibold transition-colors cursor-pointer
                  ${allCounted
                    ? 'bg-[#1f5f8b] hover:bg-[#17496c] text-white'
                    : 'border border-[#c9cbd2] bg-white text-[#44474e] hover:bg-[#eef0f3]'
                  }
                `}
              >
                {allCounted ? 'Review & post →' : `Review — ${takenItems.length - countedItems.length} left`}
              </button>
            </div>
          </div>
        )}
      </aside>

      {/* Main Flow Stage */}
      <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-white overflow-hidden">
        {/* STEP 1: Take Out */}
        {step === 1 && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar md:flex md:flex-col md:overflow-hidden">
            <div className="px-4 md:px-8 pt-5 md:pt-8 pb-4 md:pb-5 border-b border-[#dcdee3]">
              <div className="text-[10px] font-bold tracking-widest uppercase text-[#525760]">
                Step 1
              </div>
              <h1 className="text-[22px] md:text-[26px] font-bold tracking-tight text-[#191c20] mt-1">
                Take out
              </h1>
              <p className="text-[14px] text-[#44474e] mt-1 max-w-xl leading-normal">
                How many of each are you taking? Nothing leaves your stock count yet — that happens when you post the count afterwards.
              </p>

              <div className="mt-2.5 inline-flex max-w-full items-center gap-1.5 text-[12px] text-[#1f5f8b] bg-[#e9f1f7] px-2.5 py-1 rounded-md border border-[#1f5f8b]/15">
                <Check className="w-3.5 h-3.5 flex-none" />
                <span>All entries auto-save immediately. You can safely leave and return at any time.</span>
              </div>

              <div className="mt-4 flex flex-col gap-3">
                {/* Category and Language Touch Chips with "All" button */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-[11.5px] font-bold text-[#525760] uppercase tracking-wider">Type:</span>
                    <div className="flex items-center gap-1 flex-wrap">
                      {(['All', 'Tract', 'Bible', 'Booklet'] as const).map(cat => {
                        const active = selectedCat === cat;
                        const label = cat === 'All' ? 'All types' : cat === 'Bible' ? 'Bibles' : cat === 'Booklet' ? 'Booklets' : 'Tracts';
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setSelectedCat(cat)}
                            className={`
                              px-2.5 py-1 rounded-md text-[12px] font-semibold transition-all cursor-pointer
                              ${active 
                                ? 'bg-[#1f5f8b] text-white shadow-xs' 
                                : 'bg-white hover:bg-[#f6f7f9] text-[#44474e] border border-[#dcdee3]'
                              }
                            `}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 md:ml-2">
                    <span className="text-[11.5px] font-bold text-[#525760] uppercase tracking-wider">Language:</span>
                    <div className="flex items-center gap-1 flex-wrap">
                      {(['All', 'EN', 'ES'] as const).map(lang => {
                        const active = selectedLang === lang;
                        const label = lang === 'All' ? 'All' : lang === 'EN' ? 'English' : 'Spanish';
                        return (
                          <button
                            key={lang}
                            type="button"
                            onClick={() => setSelectedLang(lang)}
                            className={`
                              px-2.5 py-1 rounded-md text-[12px] font-semibold transition-all cursor-pointer
                              ${active 
                                ? 'bg-[#1f5f8b] text-white shadow-xs' 
                                : 'bg-white hover:bg-[#f6f7f9] text-[#44474e] border border-[#dcdee3]'
                              }
                            `}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="w-full sm:w-96">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search in English or Spanish, code, or alias..."
                      className="w-full px-3 py-1.5 border border-[#c9cbd2] rounded-md text-[13px] text-[#191c20] bg-white focus:border-[#1f5f8b] focus:ring-2 focus:ring-[#1f5f8b]/15 outline-none"
                    />
                  </div>

                  {/* Quick Touch Loadout Actions */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={handleTakeAllInStore}
                      className="px-3 py-1.5 bg-[#e9f1f7] hover:bg-[#d8e7f3] text-[#1f5f8b] font-semibold text-[12px] rounded-md border border-[#1f5f8b]/20 flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-xs"
                      title="Take all in-store stock for currently filtered items"
                    >
                      <span>Take All Available In Store</span>
                    </button>

                    {totalLoadoutPieces > 0 && (
                      <button
                        type="button"
                        onClick={handleClearAllTaking}
                        className="px-2.5 py-1.5 bg-white hover:bg-[#fdf2f2] text-[#525760] hover:text-[#b3261e] font-semibold text-[12px] rounded-md border border-[#dcdee3] cursor-pointer active:scale-95 transition-colors"
                        title="Reset all taking quantities to 0"
                      >
                        Clear All
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Take out items list */}
            <div className="md:flex-1 md:min-h-0 md:overflow-y-auto custom-scrollbar">
              <div className="hidden md:grid sticky top-0 z-10 grid-cols-[1fr_80px_200px] items-center px-8 py-2.5 bg-[#f6f7f9] border-b border-[#dcdee3] text-[10px] font-bold tracking-wider uppercase text-[#525760]">
                <div>Item</div>
                <div className="text-right">In store</div>
                <div className="text-right">Taking</div>
              </div>

              {items.length === 0 ? (
                <div className="px-4 md:px-8 py-12 text-center">
                  <div className="text-[15px] font-bold text-[#191c20]">No literature items yet</div>
                  <p className="text-[13px] text-[#525760] mt-1.5 max-w-md mx-auto leading-relaxed">
                    Add titles to your inventory list before starting a count. Once literature items exist, they will appear here.
                  </p>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="px-4 md:px-8 py-12 text-center">
                  <div className="text-[15px] font-bold text-[#191c20]">No matching items</div>
                  <p className="text-[13px] text-[#525760] mt-1.5 max-w-md mx-auto leading-relaxed">
                    Try a different search term or clear your type and language filters.
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCat('All');
                        setSelectedLang('All');
                      }}
                      className="mt-3 px-3 py-1.5 bg-white hover:bg-[#f6f7f9] text-[#1f5f8b] font-semibold text-[12px] rounded-md border border-[#c9cbd2] cursor-pointer"
                    >
                      Clear filters
                    </button>
                  )}
                </div>
              ) : (
              <div className="divide-y divide-[#eef0f3]">
                {filteredItems
                  .map(item => (
                    <div
                      key={item.code}
                      className={`
                        flex flex-col gap-2 px-4 py-3 transition-colors md:grid md:grid-cols-[1fr_80px_200px] md:items-center md:gap-0 md:px-8
                        ${item.took > 0 ? 'bg-white' : 'bg-[#fcfcfd]'}
                      `}
                    >
                      {/* Title, Code, Badges, and Dual English / Spanish Display */}
                      <div className="min-w-0 md:pr-4">
                        <div className="font-semibold text-[14px] text-[#191c20] flex items-center gap-2 flex-wrap">
                          <span>{item.title}</span>
                          <span className={`
                            text-[9px] font-bold px-1.5 py-0.5 rounded-xs
                            ${item.lang === 'EN' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}
                          `}>
                            {item.lang === 'EN' ? 'ENGLISH' : 'SPANISH'}
                          </span>
                        </div>

                        {/* Display Companion Language (English & Spanish of the same item) */}
                        {item.companionTitle && item.companionTitle !== item.title && (
                          <div className="text-[12px] text-[#525760] flex items-center gap-1.5 mt-0.5 min-w-0">
                            <span className={`font-semibold px-1.5 py-0.2 rounded text-[10px] flex-none ${item.lang === 'ES' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}`}>
                              {item.lang === 'ES' ? 'English title:' : 'Spanish title:'}
                            </span>
                            <span className="font-medium text-[#2d3139] truncate">{item.companionTitle}</span>
                          </div>
                        )}
                        <div className="flex items-center gap-2 mt-1 flex-wrap">
                          <span className={`
                            text-[9px] font-bold px-1.5 py-0.5 rounded-xs
                            ${item.lang === 'EN' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}
                          `}>
                            {item.lang}
                          </span>
                          <span className="font-mono text-[10px] text-[#5a6069] bg-[#f1f3f5] px-1.5 py-0.5 rounded tracking-tight border border-[#dcdee3]/60">
                            {item.code}
                          </span>
                          {item.alias && (
                            <span className="text-[11.5px] text-[#5a6069] italic break-words">
                              also known as “{item.alias}”
                            </span>
                          )}
                        </div>
                      </div>

                      {/* In Store */}
                      <div className="flex items-center justify-between md:block text-right font-mono text-[14px] text-[#44474e] tabular-nums">
                        <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">In store</span>
                        <span>{item.inStore}</span>
                      </div>

                      {/* Taking inputs with +/- and dedicated All button */}
                      <div className="flex items-center justify-start md:justify-end gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => updateItem(item.code, { took: Math.max(0, item.took - 5) })}
                          className="w-7 h-7 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] font-bold rounded-md flex items-center justify-center cursor-pointer transition-colors active:scale-95"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="0"
                          max={item.inStore}
                          value={item.took || ''}
                          placeholder="0"
                          onChange={(e) => {
                            const val = Math.min(item.inStore, Math.max(0, parseInt(e.target.value, 10) || 0));
                            updateItem(item.code, { took: val });
                          }}
                          className="w-16 px-2 py-1.5 border border-[#c9cbd2] rounded-md font-mono text-[13.5px] font-bold text-right text-[#191c20] bg-white focus:border-[#1f5f8b] outline-none tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => updateItem(item.code, { took: Math.min(item.inStore, item.took + 5) })}
                          className="w-7 h-7 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] font-bold rounded-md flex items-center justify-center cursor-pointer transition-colors active:scale-95"
                        >
                          +
                        </button>

                        {/* Dedicated "All" Button for Touch and Quick Selection */}
                        <button
                          type="button"
                          onClick={() => {
                            if (item.took === item.inStore && item.inStore > 0) {
                              updateItem(item.code, { took: 0 });
                            } else {
                              updateItem(item.code, { took: item.inStore });
                            }
                          }}
                          disabled={item.inStore === 0}
                          title={item.inStore === 0 ? "No stock available in store" : item.took === item.inStore ? "Clear selection" : `Take all ${item.inStore} in store`}
                          className={`
                            h-7 px-2.5 rounded-md font-bold text-[11.5px] transition-all cursor-pointer flex items-center justify-center flex-none active:scale-95 select-none
                            ${item.inStore === 0
                              ? 'bg-[#f6f7f9] text-[#a3a6ad] border border-[#dcdee3] cursor-not-allowed opacity-50'
                              : item.took === item.inStore && item.inStore > 0
                                ? 'bg-[#1f5f8b] text-white shadow-xs border border-[#1f5f8b]'
                                : 'bg-white hover:bg-[#e9f1f7] text-[#1f5f8b] border border-[#c9cbd2] hover:border-[#1f5f8b]/40'
                            }
                          `}
                        >
                          All
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
              )}
            </div>

            </div>

            {/* Footer */}
            <div className="flex-none px-4 md:px-8 py-4 border-t border-[#dcdee3] bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 md:gap-4">
              <div className="text-[13px] text-[#44474e]">
                Taking <strong>{totalLoadoutPieces}</strong> pieces across <strong>{takenItems.length}</strong> items
              </div>
              <button
                onClick={() => {
                  if (takenItems.length > 0) setStep(2);
                }}
                disabled={takenItems.length === 0}
                className={`
                  px-5 py-2.5 rounded-md font-semibold text-[13.5px] transition-colors cursor-pointer shadow-xs flex-none
                  ${takenItems.length > 0 
                    ? 'bg-[#1f5f8b] hover:bg-[#17496c] text-white' 
                    : 'bg-[#f6f7f9] text-[#a3a6ad] border border-[#dcdee3] cursor-not-allowed'
                  }
                `}
              >
                Continue to count →
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Count Back (1 by 1) */}
        {step === 2 && currentItem && (
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-8 md:p-12 flex flex-col justify-between max-w-3xl">
            <div>
              <div className="text-[10px] font-bold tracking-widest uppercase text-[#525760]">
                {currentItem.cat} · item {activeIndex + 1} of {takenItems.length}
              </div>
              <h1 className="text-[30px] font-bold tracking-tight text-[#191c20] mt-1.5 leading-tight">
                {currentItem.title}
              </h1>
              <div className="flex items-center gap-2 mt-2">
                <span className={`
                  text-[10px] font-bold px-2 py-0.5 rounded-xs uppercase tracking-wider
                  ${currentItem.lang === 'EN' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}
                `}>
                  {currentItem.lang === 'EN' ? 'ENGLISH' : 'SPANISH'}
                </span>
                <span className="font-mono text-[11px] text-[#5a6069] bg-[#f1f3f5] px-2 py-0.5 rounded tracking-tight border border-[#dcdee3]/60 font-normal">
                  {currentItem.code}
                </span>
              </div>
              {currentItem.companionTitle && currentItem.companionTitle !== currentItem.title && (
                <div className="text-[12.5px] bg-[#f6f7f9] border border-[#dcdee3] px-3 py-1.5 rounded-md inline-flex items-center gap-2 mt-2.5">
                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${currentItem.lang === 'ES' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}`}>
                    {currentItem.lang === 'ES' ? 'English edition:' : 'Spanish edition:'}
                  </span>
                  <span className="font-semibold text-[#191c20]">{currentItem.companionTitle}</span>
                </div>
              )}
              {currentItem.alias && (
                <div className="text-[13px] text-[#525760] italic mt-2">
                  Your older sheets may call this “{currentItem.alias}” — same item.
                </div>
              )}

              {/* Big Equation Box */}
              <div className="mt-8 flex items-end gap-4 flex-wrap">
                {/* Took out */}
                <div>
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">
                    Took out
                  </div>
                  <div className="font-mono text-[44px] font-bold text-[#44474e] leading-none mt-1 tabular-nums">
                    {currentItem.took}
                  </div>
                </div>

                <div className="text-[30px] text-[#5a6069] pb-2 font-light">−</div>

                {/* Came back Input */}
                <div>
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#1f5f8b]">
                    Came back
                  </div>
                  <input
                    type="number"
                    min="0"
                    max={currentItem.took}
                    autoFocus
                    placeholder="0"
                    value={currentItem.returned !== null ? currentItem.returned : ''}
                    onChange={(e) => {
                      const val = e.target.value === '' ? null : Math.min(currentItem.took, Math.max(0, parseInt(e.target.value, 10) || 0));
                      updateItem(currentItem.code, { returned: val });
                    }}
                    className="w-36 mt-1 px-3 py-2 border-2 border-[#1f5f8b] rounded-lg font-mono text-[40px] font-bold text-center text-[#191c20] bg-white focus:ring-4 focus:ring-[#1f5f8b]/15 outline-none tabular-nums"
                  />
                </div>

                <div className="text-[30px] text-[#5a6069] pb-2 font-light">=</div>

                {/* Passed out Derived */}
                <div>
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">
                    Passed out
                  </div>
                  <div className="font-mono text-[44px] font-bold text-[#191c20] leading-none mt-1 tabular-nums">
                    {currentItem.returned !== null ? currentItem.took - currentItem.returned : '—'}
                  </div>
                </div>
              </div>

              {/* Dedicated High-Touch Action Buttons for Step 2 */}
              <div className="mt-6 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => updateItem(currentItem.code, { returned: currentItem.took })}
                  className={`
                    px-4 py-2.5 rounded-lg font-bold text-[13px] flex items-center gap-2 cursor-pointer transition-all active:scale-95 shadow-xs
                    ${currentItem.returned === currentItem.took 
                      ? 'bg-[#1f5f8b] text-white ring-2 ring-[#1f5f8b]/30' 
                      : 'bg-[#e9f1f7] hover:bg-[#d8e7f3] text-[#1f5f8b] border border-[#1f5f8b]/20'
                    }
                  `}
                >
                  <Check className="w-4 h-4" />
                  <span>All Came Back ({currentItem.took})</span>
                </button>

                <button
                  type="button"
                  onClick={() => updateItem(currentItem.code, { returned: 0 })}
                  className={`
                    px-4 py-2.5 rounded-lg font-bold text-[13px] flex items-center gap-2 cursor-pointer transition-all active:scale-95 shadow-xs
                    ${currentItem.returned === 0 
                      ? 'bg-[#191c20] text-white ring-2 ring-black/20' 
                      : 'bg-white hover:bg-[#f6f7f9] text-[#44474e] border border-[#c9cbd2]'
                    }
                  `}
                >
                  <span>All Passed Out (0 Back)</span>
                </button>

                {/* Touch Quick Increments */}
                <div className="flex items-center gap-1 bg-[#f6f7f9] p-1 rounded-lg border border-[#dcdee3]">
                  {[-10, -5, -1, 1, 5, 10].map(delta => (
                    <button
                      key={delta}
                      type="button"
                      onClick={() => {
                        const cur = currentItem.returned ?? 0;
                        const nextVal = Math.min(currentItem.took, Math.max(0, cur + delta));
                        updateItem(currentItem.code, { returned: nextVal });
                      }}
                      className="px-2 py-1 bg-white hover:bg-[#eef0f3] text-[#44474e] font-mono text-[11px] font-bold rounded border border-[#dcdee3] cursor-pointer active:scale-90 transition-all select-none"
                    >
                      {delta > 0 ? `+${delta}` : delta}
                    </button>
                  ))}
                </div>
              </div>

              {/* Store impact card */}
              <div className="mt-6 p-4 bg-[#f6f7f9] border border-[#dcdee3] rounded-lg space-y-1.5">
                <div className="text-[13px] text-[#44474e]">
                  In store: <strong className="font-mono">{currentItem.inStore}</strong> before →{' '}
                  <strong className="font-mono text-[#191c20]">
                    {currentItem.returned !== null ? currentItem.inStore - (currentItem.took - currentItem.returned) : '—'}
                  </strong>{' '}
                  after posting {currentItem.returned !== null && `(−${currentItem.took - currentItem.returned})`}
                </div>
                {currentItem.returned !== null && (currentItem.inStore - (currentItem.took - currentItem.returned)) < reorderAt(currentItem.reorder) && (
                  <div className="text-[12px] font-semibold text-[#8a5a00] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Below its reorder point of {reorderAt(currentItem.reorder)} — this will be flagged for reorder.</span>
                  </div>
                )}
              </div>
            </div>

            {/* Shortcuts & Buttons */}
            <div className="mt-8 md:mt-12 pt-6 border-t border-[#eef0f3] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px] text-[#5a6069]">
                <div>
                  Shortcut:{' '}
                  <button
                    type="button"
                    onClick={() => updateItem(currentItem.code, { returned: currentItem.took })}
                    className="text-[#1f5f8b] hover:underline font-medium cursor-pointer"
                  >
                    all {currentItem.took} came back
                  </button>{' '}
                  ·{' '}
                  <button
                    type="button"
                    onClick={() => updateItem(currentItem.code, { returned: 0 })}
                    className="text-[#1f5f8b] hover:underline font-medium cursor-pointer"
                  >
                    none came back
                  </button>
                </div>

                {takenItems.length > 1 && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[#525760]">Apply to remaining items:</span>
                    <button
                      type="button"
                      onClick={() => handleSetAllCameBack(true)}
                      className="text-[#1f5f8b] hover:underline font-semibold cursor-pointer"
                    >
                      all came back
                    </button>
                    <span>·</span>
                    <button
                      type="button"
                      onClick={() => handleSetAllPassedOut(true)}
                      className="text-[#1f5f8b] hover:underline font-semibold cursor-pointer"
                    >
                      all passed out
                    </button>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-4">
                <button
                  type="button"
                  onClick={handlePrevItem}
                  disabled={activeIndex === 0}
                  className="px-5 py-2.5 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] font-semibold text-[13.5px] rounded-md transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-95"
                >
                  ← Previous
                </button>

                <button
                  type="button"
                  onClick={handleNextItem}
                  className="px-6 py-2.5 bg-[#1f5f8b] hover:bg-[#17496c] text-white font-semibold text-[13.5px] rounded-md transition-colors cursor-pointer shadow-xs active:scale-95"
                >
                  {activeIndex >= takenItems.length - 1 ? 'Review →' : 'Next item →'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: Review & Check Over */}
        {step === 3 && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar md:flex md:flex-col md:overflow-hidden">
            <div className="px-4 md:px-8 pt-5 md:pt-8 pb-4 md:pb-5 border-b border-[#dcdee3] flex flex-col sm:flex-row sm:items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[10px] font-bold tracking-widest uppercase text-[#525760]">
                  Step 3
                </div>
                <h1 className="text-[22px] md:text-[26px] font-bold tracking-tight text-[#191c20] mt-1">
                  Check it over
                </h1>
                <p className="text-[13.5px] text-[#44474e] mt-1 max-w-xl">
                  Click any number to fix it. Posting writes the movements and updates your shelf counts.
                </p>

                {/* Step 3 Bulk Actions and Category Filters with "All" button */}
                <div className="mt-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11.5px] font-bold text-[#525760] uppercase tracking-wider">Type:</span>
                    {(['All', 'Tract', 'Bible', 'Booklet'] as const).map(cat => {
                      const active = selectedCat === cat;
                      const label = cat === 'All' ? 'All types' : cat === 'Bible' ? 'Bibles' : cat === 'Booklet' ? 'Booklets' : 'Tracts';
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setSelectedCat(cat)}
                          className={`
                            px-2.5 py-1 rounded-md text-[12px] font-semibold transition-all cursor-pointer
                            ${active 
                              ? 'bg-[#1f5f8b] text-white shadow-xs' 
                              : 'bg-white hover:bg-[#f6f7f9] text-[#44474e] border border-[#dcdee3]'
                            }
                          `}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11.5px] font-semibold text-[#525760]">Set all:</span>
                    <button
                      type="button"
                      onClick={() => handleSetAllCameBack(false)}
                      className="px-2.5 py-1 bg-[#e9f1f7] hover:bg-[#d8e7f3] text-[#1f5f8b] text-[12px] font-bold rounded border border-[#1f5f8b]/20 cursor-pointer active:scale-95 transition-all"
                    >
                      All came back
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetAllPassedOut(false)}
                      className="px-2.5 py-1 bg-white hover:bg-[#f6f7f9] text-[#44474e] text-[12px] font-bold rounded border border-[#c9cbd2] cursor-pointer active:scale-95 transition-all"
                    >
                      All passed out
                    </button>
                    {takenItems.length - countedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSetAllCameBack(true)}
                        className="px-2.5 py-1 bg-white hover:bg-[#eef0f3] text-[#1f5f8b] text-[12px] font-medium rounded border border-[#dcdee3] cursor-pointer active:scale-95 transition-all"
                      >
                        Fill remaining {takenItems.length - countedItems.length} as all back
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="text-left sm:text-right flex-none">
                <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">
                  Passed out
                </div>
                <div className="font-mono text-[32px] font-bold text-[#191c20] leading-none mt-1 tabular-nums">
                  {totalPassed}
                </div>
                <div className="text-[12px] text-[#5a6069] mt-0.5">
                  of {totalTook} taken out
                </div>
              </div>
            </div>

            {/* Review table */}
            <div className="md:flex-1 md:min-h-0 md:overflow-y-auto custom-scrollbar">
              <div className="hidden md:grid sticky top-0 z-10 grid-cols-[1fr_70px_140px_90px_120px] items-center px-8 py-2.5 bg-[#f6f7f9] border-b border-[#dcdee3] text-[10px] font-bold tracking-wider uppercase text-[#525760]">
                <div>Item</div>
                <div className="text-right">Took</div>
                <div className="text-right">Came back</div>
                <div className="text-right">Passed out</div>
                <div className="text-right">In store after</div>
              </div>

              <div className="divide-y divide-[#eef0f3]">
                {takenItems.map(item => {
                  const isCounted = item.returned !== null;
                  const passed = isCounted ? item.took - (item.returned || 0) : null;
                  const after = isCounted ? item.inStore - passed! : item.inStore;
                  const isLow = isCounted && after < reorderAt(item.reorder);

                  return (
                    <div
                      key={item.code}
                      className={`
                        flex flex-col gap-2 px-4 py-3 transition-colors md:grid md:grid-cols-[1fr_70px_140px_90px_120px] md:items-center md:gap-0 md:px-8
                        ${isLow ? 'bg-[#fffdf7]' : !isCounted ? 'bg-[#fffcfc]' : 'bg-white'}
                      `}
                    >
                      {/* Item Details */}
                      <div className="min-w-0 md:pr-3">
                        <div className="font-semibold text-[13.5px] text-[#191c20] md:truncate">
                          {item.title}
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                          <span className={`
                            text-[9px] font-bold px-1.5 py-0.5 rounded-xs
                            ${item.lang === 'EN' ? 'text-[#1f5f8b] bg-[#e9f1f7]' : 'text-[#7a4a8b] bg-[#f4edf7]'}
                          `}>
                            {item.lang}
                          </span>
                          <span className="font-mono text-[10px] text-[#5a6069] bg-[#f1f3f5] px-1.5 py-0.5 rounded tracking-tight border border-[#dcdee3]/60">{item.code}</span>
                          {isLow && (
                            <span className="text-[11px] font-semibold text-[#8a5a00]">
                              below reorder point of {reorderAt(item.reorder)}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Took */}
                      <div className="flex items-center justify-between md:block text-right font-mono text-[13.5px] text-[#44474e] tabular-nums">
                        <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">Took</span>
                        <span>{item.took}</span>
                      </div>

                      {/* Came Back Editable Input with Touch "All" button */}
                      <div className="flex items-center justify-between md:justify-end gap-1.5">
                        <span className="md:hidden text-[11px] font-bold tracking-wider uppercase text-[#525760]">Came back</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            min="0"
                            max={item.took}
                            value={item.returned !== null ? item.returned : ''}
                            placeholder="—"
                            onChange={(e) => {
                              const val = e.target.value === '' ? null : Math.min(item.took, Math.max(0, parseInt(e.target.value, 10) || 0));
                              updateItem(item.code, { returned: val });
                            }}
                            className="w-16 px-2 py-1 border border-[#c9cbd2] rounded-md font-mono text-[13px] font-bold text-right text-[#191c20] bg-white focus:border-[#1f5f8b] outline-none tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (item.returned === item.took) {
                                updateItem(item.code, { returned: null });
                              } else {
                                updateItem(item.code, { returned: item.took });
                              }
                            }}
                            title={item.returned === item.took ? "Clear came back" : `All ${item.took} came back`}
                            className={`
                              h-7 px-2 rounded-md font-bold text-[11px] transition-all cursor-pointer flex items-center justify-center flex-none active:scale-95 select-none
                              ${item.returned === item.took
                                ? 'bg-[#1f5f8b] text-white shadow-xs border border-[#1f5f8b]'
                                : 'bg-white hover:bg-[#e9f1f7] text-[#1f5f8b] border border-[#c9cbd2] hover:border-[#1f5f8b]/40'
                              }
                            `}
                          >
                            All
                          </button>
                        </div>
                      </div>

                      {/* Passed Out */}
                      <div className={`
                        flex items-center justify-between md:block text-right font-mono text-[14px] font-bold tabular-nums
                        ${isCounted ? 'text-[#1f5f8b]' : 'text-[#5a6069]'}
                      `}>
                        <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">Passed out</span>
                        <span>{passed !== null ? passed : '—'}</span>
                      </div>

                      {/* In Store After */}
                      <div className="flex items-center justify-between md:block text-right font-mono text-[13px] text-[#5a6069] tabular-nums">
                        <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">In store after</span>
                        <span>
                          {item.inStore} → <strong className="text-[#191c20]">{isCounted ? after : '—'}</strong>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Total Summary Row */}
              <div className="grid grid-cols-2 gap-2 px-4 py-3.5 bg-[#f6f7f9] border-t border-[#dcdee3] font-bold text-[13px] md:grid-cols-[1fr_70px_140px_90px_120px] md:items-center md:gap-0 md:px-8">
                <div className="col-span-2 md:col-span-1 text-[#44474e]">Total</div>
                <div className="flex items-center justify-between md:block text-right font-mono tabular-nums">
                  <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">Took</span>
                  <span>{totalTook}</span>
                </div>
                <div className="flex items-center justify-between md:block text-right font-mono tabular-nums md:pr-2">
                  <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">Came back</span>
                  <span>{totalReturned}</span>
                </div>
                <div className="flex items-center justify-between md:block text-right font-mono text-[#1f5f8b] tabular-nums text-[14.5px]">
                  <span className="md:hidden font-sans text-[11px] font-bold tracking-wider uppercase text-[#525760]">Passed out</span>
                  <span>{totalPassed}</span>
                </div>
                <div className="hidden md:block" />
              </div>
            </div>

            </div>

            {/* Review Bottom Bar */}
            <div className="flex-none px-4 md:px-8 py-4 border-t border-[#dcdee3] bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 md:gap-4">
              <div className="text-[13px] text-[#44474e]">
                {allCounted ? (
                  lowItemsAfterCount.length > 0 ? (
                    <span className="text-[#8a5a00] font-semibold">
                      {lowItemsAfterCount.length} {lowItemsAfterCount.length === 1 ? 'item lands' : 'items land'} below reorder point.
                    </span>
                  ) : (
                    'All items stay safely above their reorder points.'
                  )
                ) : (
                  <span className="text-[#b3261e] font-semibold">
                    {takenItems.length - countedItems.length} of {takenItems.length} items still need a count before posting.
                  </span>
                )}
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-none">
                {submitError && (
                  <div className="text-[12px] text-[#b3261e] font-medium bg-[#fdf2f2] px-3 py-1.5 border border-[#f8b4b4] rounded-md">
                    {submitError}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={isSubmitting}
                  className="px-4 py-2 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] font-semibold text-[13px] rounded-md transition-colors cursor-pointer disabled:opacity-50"
                >
                  ← Back to counting
                </button>

                <button
                  type="button"
                  onClick={handlePostSubmit}
                  disabled={!allCounted || isSubmitting}
                  className={`
                    px-5 py-2 rounded-md font-semibold text-[13.5px] transition-colors shadow-xs
                    ${allCounted && !isSubmitting
                      ? 'bg-[#1f5f8b] hover:bg-[#17496c] text-white border border-[#1f5f8b] cursor-pointer'
                      : 'bg-[#f6f7f9] text-[#a3a6ad] border border-[#dcdee3] cursor-not-allowed'
                    }
                  `}
                >
                  {isSubmitting ? 'Posting count...' : 'Post count'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 4: Posted / Complete */}
        {step === 4 && (
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 sm:p-8 flex items-center justify-center">
            <div className="max-w-xl w-full space-y-6">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-full bg-[#1f5f8b] text-white flex items-center justify-center font-bold text-sm">
                  ✓
                </div>
                <h1 className="text-[25px] font-bold tracking-tight text-[#191c20]">
                  Count posted
                </h1>
              </div>

              <p className="text-[14.5px] text-[#44474e] leading-relaxed">
                <strong>{totalPassed.toLocaleString()}</strong> pieces were passed out at <strong>{eventName}</strong> on <strong>{eventDate}</strong>. Stock counts have been updated in the ledger and the event record is closed.
              </p>

              {/* Summary 3-tile grid */}
              <div className="grid grid-cols-3 gap-px bg-[#dcdee3] border border-[#dcdee3] rounded-lg overflow-hidden">
                <div className="bg-white p-4">
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">Passed out</div>
                  <div className="font-mono text-[24px] font-bold text-[#191c20] mt-1 tabular-nums">
                    {totalPassed}
                  </div>
                </div>
                <div className="bg-white p-4">
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">Came back</div>
                  <div className="font-mono text-[24px] font-bold text-[#191c20] mt-1 tabular-nums">
                    {totalReturned}
                  </div>
                </div>
                <div className="bg-white p-4">
                  <div className="text-[10px] font-bold tracking-wider uppercase text-[#525760]">Stock movements</div>
                  <div className="font-mono text-[24px] font-bold text-[#191c20] mt-1 tabular-nums">
                    {takenItems.length}
                  </div>
                </div>
              </div>

              {/* Needs Reorder Card */}
              <div className="p-4 border border-[#f2d9a8] bg-[#fffdf7] rounded-lg">
                <div className="text-[10px] font-bold tracking-wider uppercase text-[#8a5a00]">
                  Order list
                </div>
                {lowItemsAfterCount.length > 0 ? (
                  <div className="mt-3 space-y-2">
                    {lowItemsAfterCount.map(item => {
                      const after = item.inStore - (item.took - (item.returned || 0));
                      return (
                        <div key={item.code} className="flex items-baseline justify-between gap-3 text-[13.5px]">
                          <span className="text-[#191c20] truncate">
                            {item.title} <span className="text-[#5a6069]">· {item.lang}</span>
                          </span>
                          <span className="font-mono text-[12.5px] text-[#44474e] flex-none tabular-nums">
                            {after} left · reorder at {reorderAt(item.reorder)}
                          </span>
                        </div>
                      );
                    })}
                    <div className="pt-2">
                      <button
                        onClick={onGoOrderList}
                        className="px-3.5 py-1.5 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] text-[12.5px] font-semibold rounded-md cursor-pointer transition-colors"
                      >
                        Add all to order list
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="text-[13px] text-[#44474e] mt-2">
                    Nothing is below its reorder point.
                  </p>
                )}
              </div>

              {/* Finish Actions */}
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  onClick={handleRestart}
                  className="px-4 py-2.5 bg-[#1f5f8b] hover:bg-[#17496c] text-white font-semibold text-[13.5px] rounded-md transition-colors cursor-pointer shadow-xs"
                >
                  Count another event
                </button>
                <button
                  onClick={onViewRecord}
                  className="px-4 py-2.5 border border-[#c9cbd2] bg-white hover:bg-[#f6f7f9] text-[#44474e] font-semibold text-[13.5px] rounded-md transition-colors cursor-pointer"
                >
                  View event record
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Discard In-Progress Count Confirmation Dialog */}
      {showDiscardConfirm && (
        <div className="fixed inset-0 bg-slate-900/40 z-[60] flex items-center justify-center p-4">
          <div className="bg-white rounded-lg p-6 max-w-sm w-full shadow-lg border border-[#dcdee3] space-y-4">
            <h3 className="font-bold text-[16px] text-[#191c20]">Discard in-progress count?</h3>
            <p className="text-[13px] text-[#44474e] leading-relaxed">
              This will clear all entered quantities and reset the count back to Step 1.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowDiscardConfirm(false)}
                className="px-3.5 py-1.5 border border-[#c9cbd2] bg-white text-[#44474e] text-[13px] font-semibold rounded-md hover:bg-[#f6f7f9] cursor-pointer"
              >
                Keep counting
              </button>
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="px-3.5 py-1.5 bg-[#b3261e] hover:bg-[#8e1f18] text-white text-[13px] font-semibold rounded-md cursor-pointer shadow-xs"
              >
                Discard & reset
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
