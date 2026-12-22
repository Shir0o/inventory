/**
 * Lit-Ledger MCP tool definitions.
 *
 * Registers the fifteen inventory tools on a fresh {@link McpServer}. The stdio
 * entrypoint (`mcp/src/stdio.ts`), the remote Streamable HTTP entrypoint
 * (`mcp/src/http-server.ts`) and the Cloudflare Worker (`mcp/worker`) all call
 * `createMcpServer()` with their own Firestore backend, so the tool surface
 * stays identical.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { FirestoreBackend, FirestoreDoc } from './backend.ts';
import { redactEmails, redactEmailsDeep } from './audit.ts';
import { assertFirestoreId, FIRESTORE_ID_PATTERN } from './ids.ts';
import { normalizeSku, planEventEdit, planItemEdit, STAT_KEYS, type StatKey } from './edits.ts';
import {
  buildSupplyDoc,
  isSupply,
  nextSupplySku,
  planSupplyEdit,
  SUPPLY_CATEGORIES,
  SUPPLY_UNITS,
  supplyView,
} from './supplies.ts';
import {
  asNumber,
  categoryKey,
  planStockChange,
  reorderPointFor,
  reorderTableFrom,
  serialize,
  statusForStock,
  stockOf,
  type ReorderTable,
} from './stock.ts';

const MAX_INVENTORY_SCAN = 2500;
const MAX_EVENT_SCAN = 2500;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const firestoreIdSchema = z
  .string()
  .trim()
  .min(1)
  .regex(FIRESTORE_ID_PATTERN, 'Invalid Firestore document id.');

/** Today's date (YYYY-MM-DD) in Pacific time, where the counts are taken. */
function pacificToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

type TextContent = { type: 'text'; text: string };
type ToolResponse = { content: TextContent[]; isError?: boolean };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function jsonResult(payload: unknown): ToolResponse {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

async function runTool(work: () => Promise<unknown>): Promise<ToolResponse> {
  try {
    return jsonResult(await work());
  } catch (error) {
    return {
      content: [{ type: 'text', text: `Error: ${errorMessage(error)}` }],
      isError: true,
    };
  }
}

function displayCategory(raw: unknown): string | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const key = categoryKey(raw);
  if (key === 'bibles') return 'Bibles';
  if (key === 'tracts') return 'Tracts';
  if (key === 'booklets') return 'Booklets';
  return String(raw).trim();
}

function languageKey(raw: unknown): string {
  const value = String(raw ?? '').trim().toLowerCase();
  if (!value) return '';
  if (value.startsWith('en') || value.includes('english') || value.includes('ingl')) return 'en';
  if (value.startsWith('es') || value.includes('spanish') || value.includes('espa')) return 'es';
  return value;
}

function displayLanguage(raw: unknown): string | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null;
  const key = languageKey(raw);
  if (key === 'en') return 'English';
  if (key === 'es') return 'Spanish';
  return String(raw).trim();
}

function normalizeItem(doc: FirestoreDoc, reorder: ReorderTable): Record<string, unknown> {
  const data = serialize(doc.data) as Record<string, unknown>;
  const stockLevel = stockOf(data);
  const reorderPoint = reorderPointFor(data, reorder);

  return {
    ...data,
    id: doc.id,
    sku: data.sku ?? data.code ?? null,
    title: data.title ?? data.name ?? null,
    category: displayCategory(data.category ?? data.cat),
    language: displayLanguage(data.language ?? data.lang),
    stockLevel,
    reorderPoint,
    // Effective status, computed the way the app's Inventory screen does, not the stored field.
    status: statusForStock(stockLevel, reorderPoint),
  };
}

function normalizeEvent(doc: FirestoreDoc): Record<string, unknown> {
  const data = serialize(doc.data) as Record<string, unknown>;
  return {
    ...data,
    id: doc.id,
    name: data.name ?? data.location ?? null,
    materialsDistributed: asNumber(data.materialsDistributed),
  };
}

function normalizeMaterial(doc: FirestoreDoc): Record<string, unknown> {
  const data = serialize(doc.data) as Record<string, unknown>;
  return {
    ...data,
    id: doc.id,
    quantity: asNumber(data.quantity),
    ...(data.preCount === undefined ? {} : { preCount: asNumber(data.preCount) }),
    ...(data.postCount === undefined ? {} : { postCount: asNumber(data.postCount) }),
  };
}

function dateTimeOf(value: unknown): number | null {
  const serialized = serialize(value);
  if (typeof serialized !== 'string') return null;
  const time = Date.parse(serialized);
  return Number.isFinite(time) ? time : null;
}

function parseDay(value: string, endOfDay: boolean): number {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(
    year,
    month - 1,
    day,
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0
  ).getTime();
}

async function loadReorderTable(backend: FirestoreBackend): Promise<ReorderTable> {
  const settings = await backend.getDoc('settings/system');
  return reorderTableFrom(settings?.data);
}

interface InventoryScan {
  docs: FirestoreDoc[];
  /** Documents the SDK could not decode; reported so one bad document doesn't hide the rest. */
  unreadable: { id: string; error: string }[];
}

async function fetchInventory(backend: FirestoreBackend): Promise<InventoryScan> {
  const all = await backend.listCollection('inventory', { limit: MAX_INVENTORY_SCAN });
  const unreadable = all
    .filter((doc) => doc.readError !== undefined)
    .map((doc) => ({ id: doc.id, error: String(doc.readError) }));
  return { docs: all.filter((doc) => doc.readError === undefined), unreadable };
}

async function findItemsBySku(backend: FirestoreBackend, sku: string): Promise<FirestoreDoc[]> {
  const trimmed = sku.trim();
  const exact = await backend.getDocsWhere('inventory', 'sku', trimmed, 10);
  if (exact.length > 0) return exact;

  const upper = await backend.getDocsWhere('inventory', 'sku', trimmed.toUpperCase(), 10);
  if (upper.length > 0) return upper;

  const wanted = trimmed.toLowerCase();
  const { docs: all } = await fetchInventory(backend);
  return all.filter(
    (doc) => String(doc.data.sku ?? doc.data.code ?? '').trim().toLowerCase() === wanted
  );
}

async function resolveItem(
  backend: FirestoreBackend,
  reference: { itemId?: string; sku?: string }
): Promise<FirestoreDoc> {
  if (reference.itemId) {
    assertFirestoreId(reference.itemId, 'itemId');
    const item = await backend.getDoc(`inventory/${reference.itemId}`);
    if (!item) {
      throw new Error(`Inventory item "${reference.itemId}" was not found.`);
    }
    return item;
  }

  if (!reference.sku) {
    throw new Error('Provide either itemId or sku.');
  }

  const matches = await findItemsBySku(backend, reference.sku);
  if (matches.length === 0) {
    throw new Error(`No inventory item found with SKU "${reference.sku}".`);
  }
  if (matches.length > 1) {
    const ids = matches.map((match) => `${match.id} (${match.data.title ?? 'untitled'})`).join(', ');
    throw new Error(`Multiple items match SKU "${reference.sku}": ${ids}. Pass itemId to disambiguate.`);
  }
  return matches[0];
}

function sortItems(
  items: Record<string, unknown>[],
  sortBy: 'sku' | 'title' | 'stockLevel' | 'updatedAt',
  direction: 'asc' | 'desc'
): Record<string, unknown>[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...items].sort((a, b) => {
    if (sortBy === 'stockLevel') {
      return (asNumber(a.stockLevel) - asNumber(b.stockLevel)) * factor;
    }
    const left = String(a[sortBy] ?? '').toLowerCase();
    const right = String(b[sortBy] ?? '').toLowerCase();
    return left.localeCompare(right) * factor;
  });
}

function scoreItem(item: Record<string, unknown>, query: string, terms: string[]): number {
  const title = String(item.title ?? '').toLowerCase();
  const subtitle = String(item.subtitle ?? '').toLowerCase();
  const sku = String(item.sku ?? '').toLowerCase();
  const baseCode = String(item.baseCode ?? '').toLowerCase();
  const baseName = String(item.baseName ?? '').toLowerCase();
  const aliases = Array.isArray(item.aliases) ? item.aliases.join(' ').toLowerCase() : '';
  const haystack = [sku, title, subtitle, baseCode, baseName, aliases].join(' ');

  if (!terms.every((term) => haystack.includes(term))) {
    return 0;
  }
  if (sku === query) return 100;
  if (title.startsWith(query)) return 60;
  if (sku.startsWith(query)) return 50;
  if (baseCode === query) return 45;
  if (title.includes(query)) return 30;
  return 10;
}

export interface McpAuditIdentity {
  userId?: string | null;
  userName?: string;
  role?: string;
}

export function createMcpServer(backend: FirestoreBackend, identity: McpAuditIdentity = {}): McpServer {
  const auditIdentity = {
    userId: identity.userId ?? null,
    userName: identity.userName || 'Lit-Ledger MCP',
  };
  const canWrite = identity.role === undefined || identity.role === 'admin';
  const requireWriteAccess = () => {
    if (!canWrite) {
      throw new Error('This MCP identity is read-only; changing inventory requires an admin member token.');
    }
  };
  const server = new McpServer(
    {
      name: 'lit-ledger',
      version: '1.0.1',
      title: 'Lit-Ledger Inventory',
    },
    {
      instructions:
        'Read and manage the Lit-Ledger Firestore inventory: literature catalog items, ' +
        'distribution events, categories and audit logs. Stock-changing tools recompute ' +
        'Healthy/Low/Out status and write an audit log entry.',
    }
  );

  // ---------------------------------------------------------------------------
  // Inventory read tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_items',
    {
      title: 'List inventory items',
      description:
        'List inventory items with optional category, language, status and stock filters. ' +
        'Returns the total number of matches plus the requested page.',
      inputSchema: {
        category: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Category filter, e.g. "Bibles", "Tracts" or "Booklets" (case/plural tolerant).'),
        language: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Language filter, e.g. "English", "Spanish", "EN" or "ES".'),
        status: z
          .enum(['Healthy', 'Low', 'Out'])
          .optional()
          .describe('Filter by effective stock status.'),
        lowStockOnly: z
          .boolean()
          .default(false)
          .describe('Only return items whose effective status is Low or Out.'),
        maxStockLevel: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Only return items at or below this stock level.'),
        sortBy: z.enum(['sku', 'title', 'stockLevel', 'updatedAt']).default('sku'),
        sortDirection: z.enum(['asc', 'desc']).default('asc'),
        limit: z.number().int().min(1).max(500).default(50),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ category, language, status, lowStockOnly, maxStockLevel, sortBy, sortDirection, limit }) =>
      runTool(async () => {
        const reorder = await loadReorderTable(backend);
        const { docs, unreadable } = await fetchInventory(backend);
        let items = docs.map((doc) => normalizeItem(doc, reorder));

        if (category) {
          const wanted = categoryKey(category);
          items = items.filter((item) => categoryKey(item.category) === wanted);
        }
        if (language) {
          const wanted = languageKey(language);
          items = items.filter((item) => languageKey(item.language) === wanted);
        }
        if (status) {
          items = items.filter((item) => String(item.status).toLowerCase() === status.toLowerCase());
        }
        if (lowStockOnly) {
          items = items.filter((item) => String(item.status) !== 'Healthy');
        }
        if (maxStockLevel !== undefined) {
          items = items.filter((item) => asNumber(item.stockLevel) <= maxStockLevel);
        }

        items = sortItems(items, sortBy, sortDirection);
        return {
          total: items.length,
          returned: Math.min(items.length, limit),
          limit,
          items: items.slice(0, limit),
          ...(unreadable.length > 0 ? { unreadable } : {}),
        };
      })
  );

  server.registerTool(
    'get_item',
    {
      title: 'Get inventory item',
      description:
        'Fetch a single inventory item by Firestore document id or by SKU. SKU matching is case-insensitive.',
      inputSchema: {
        itemId: firestoreIdSchema.optional().describe('Firestore document id from the inventory collection.'),
        sku: z.string().trim().min(1).optional().describe('Stock Keeping Unit, e.g. "B-EN-001".'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ itemId, sku }) =>
      runTool(async () => {
        const reorder = await loadReorderTable(backend);
        const item = await resolveItem(backend, { itemId, sku });
        return { item: normalizeItem(item, reorder) };
      })
  );

  server.registerTool(
    'search_items',
    {
      title: 'Search inventory',
      description:
        'Search the catalog by free text across SKU, title, subtitle, base code, base name and aliases. ' +
        'All whitespace-separated terms must match.',
      inputSchema: {
        query: z.string().trim().min(1).describe('Search text, e.g. "bible spanish" or "T-EN-001".'),
        category: z.string().trim().min(1).optional().describe('Optional category filter.'),
        language: z.string().trim().min(1).optional().describe('Optional language filter.'),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, category, language, limit }) =>
      runTool(async () => {
        const reorder = await loadReorderTable(backend);
        const { docs, unreadable } = await fetchInventory(backend);
        const normalizedQuery = query.toLowerCase();
        const terms = normalizedQuery.split(/\s+/).filter(Boolean);

        let items = docs.map((doc) => normalizeItem(doc, reorder));
        if (category) {
          const wanted = categoryKey(category);
          items = items.filter((item) => categoryKey(item.category) === wanted);
        }
        if (language) {
          const wanted = languageKey(language);
          items = items.filter((item) => languageKey(item.language) === wanted);
        }

        const matches = items
          .map((item) => ({ item, score: scoreItem(item, normalizedQuery, terms) }))
          .filter((match) => match.score > 0)
          .sort((left, right) => {
            if (right.score !== left.score) return right.score - left.score;
            return String(left.item.title ?? '').localeCompare(String(right.item.title ?? ''));
          });

        return {
          query,
          total: matches.length,
          returned: Math.min(matches.length, limit),
          items: matches.slice(0, limit).map((match) => ({ ...match.item, matchScore: match.score })),
          ...(unreadable.length > 0 ? { unreadable } : {}),
        };
      })
  );

  server.registerTool(
    'list_categories',
    {
      title: 'List categories',
      description:
        'Summarize inventory by category: item count, total stock, low-stock and out-of-stock counts. ' +
        'Also returns the reorder points used for Low status and any categories stored in settings.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () =>
      runTool(async () => {
        const [settings, { docs, unreadable }] = await Promise.all([
          backend.getDoc('settings/system'),
          fetchInventory(backend),
        ]);
        const reorder = reorderTableFrom(settings?.data);
        const items = docs.map((doc) => normalizeItem(doc, reorder));

        const categories = new Map<
          string,
          { category: string; itemCount: number; totalStock: number; lowStockCount: number; outOfStockCount: number }
        >();

        for (const item of items) {
          const label = String(item.category ?? 'Uncategorized');
          const current = categories.get(label) ?? {
            category: label,
            itemCount: 0,
            totalStock: 0,
            lowStockCount: 0,
            outOfStockCount: 0,
          };
          const status = String(item.status);
          current.itemCount += 1;
          current.totalStock += asNumber(item.stockLevel);
          if (status === 'Low') current.lowStockCount += 1;
          if (status === 'Out') current.outOfStockCount += 1;
          categories.set(label, current);
        }

        const configured = settings?.data.categories;

        return {
          totalItems: items.length,
          totalStock: items.reduce((sum, item) => sum + asNumber(item.stockLevel), 0),
          reorderPoints: reorder,
          configuredCategories: Array.isArray(configured) ? configured : null,
          categories: [...categories.values()].sort((left, right) => right.totalStock - left.totalStock),
          ...(unreadable.length > 0 ? { unreadable } : {}),
        };
      })
  );

  // ---------------------------------------------------------------------------
  // Event read tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_events',
    {
      title: 'List distribution events',
      description:
        'List distribution events, newest first, with optional status and inclusive date-range filters.',
      inputSchema: {
        status: z.string().trim().min(1).optional().describe('Status filter, e.g. "Scheduled" or "Completed".'),
        from: z.string().regex(DATE_PATTERN).optional().describe('Inclusive start date (YYYY-MM-DD).'),
        to: z.string().regex(DATE_PATTERN).optional().describe('Inclusive end date (YYYY-MM-DD).'),
        limit: z.number().int().min(1).max(100).default(20),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ status, from, to, limit }) =>
      runTool(async () => {
        const docs = await backend.listCollection('events', { limit: MAX_EVENT_SCAN });
        let events = docs.map(normalizeEvent);

        if (status) {
          const wanted = status.toLowerCase();
          events = events.filter((event) => String(event.status ?? '').toLowerCase() === wanted);
        }
        if (from) {
          const fromTime = parseDay(from, false);
          events = events.filter((event) => {
            const time = dateTimeOf(event.date);
            return time !== null && time >= fromTime;
          });
        }
        if (to) {
          const toTime = parseDay(to, true);
          events = events.filter((event) => {
            const time = dateTimeOf(event.date);
            return time !== null && time <= toTime;
          });
        }

        events.sort((left, right) => {
          const leftTime = dateTimeOf(left.date) ?? 0;
          const rightTime = dateTimeOf(right.date) ?? 0;
          return rightTime - leftTime;
        });

        return {
          total: events.length,
          returned: Math.min(events.length, limit),
          events: events.slice(0, limit),
        };
      })
  );

  server.registerTool(
    'get_event',
    {
      title: 'Get distribution event',
      description:
        'Fetch one distribution event by id. By default it also returns the event materials subcollection.',
      inputSchema: {
        eventId: firestoreIdSchema.describe('Firestore document id from the events collection.'),
        includeMaterials: z.boolean().default(true).describe('Include the event materials subcollection.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ eventId, includeMaterials }) =>
      runTool(async () => {
        assertFirestoreId(eventId, 'eventId');
        const event = await backend.getDoc(`events/${eventId}`);
        if (!event) {
          throw new Error(`Event "${eventId}" was not found.`);
        }

        if (!includeMaterials) {
          return { event: normalizeEvent(event) };
        }

        const materialDocs = await backend.listCollection(`events/${eventId}/materials`, {
          limit: 1000,
        });
        const materials = materialDocs
          .map(normalizeMaterial)
          .sort((left, right) => {
            const leftTime = dateTimeOf(left.assignedAt) ?? 0;
            const rightTime = dateTimeOf(right.assignedAt) ?? 0;
            return rightTime - leftTime;
          });

        return {
          event: normalizeEvent(event),
          materialCount: materials.length,
          materials,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // Inventory write tools
  // ---------------------------------------------------------------------------

  server.registerTool(
    'update_item_quantity',
    {
      title: 'Update item quantity',
      description:
        'Change an item\'s stock level in a transaction. mode="set" replaces it, "add" receives units, ' +
        '"subtract" gives units out (never below zero). Keeps both count fields (stockLevel and stock) ' +
        'equal, recomputes Healthy/Low/Out status from the reorder point and writes an audit log entry.',
      inputSchema: {
        itemId: firestoreIdSchema.optional().describe('Firestore document id of the item.'),
        sku: z.string().trim().min(1).optional().describe('SKU of the item, if itemId is not provided.'),
        mode: z.enum(['set', 'add', 'subtract']).default('set').describe('How to apply quantity.'),
        quantity: z.number().int().min(0).describe('Units to set, add or subtract.'),
        reason: z
          .string()
          .trim()
          .max(500)
          .optional()
          .describe('Optional note stored in the audit log, e.g. "Weekly count correction".'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ itemId, sku, mode, quantity, reason }) =>
      runTool(async () => {
        requireWriteAccess();
        const reorder = await loadReorderTable(backend);
        const target = await resolveItem(backend, { itemId, sku });
        const title = String(target.data.title ?? target.data.name ?? target.id);

        const result = await backend.runTransaction(async (tx) => {
          const current = await tx.get(`inventory/${target.id}`);
          if (!current) {
            throw new Error(`Inventory item "${target.id}" no longer exists.`);
          }

          const change = planStockChange(current.data, mode, quantity, reorder, title);
          tx.update(`inventory/${target.id}`, {
            ...change.fields,
            updatedAt: backend.serverTimestamp(),
          });

          return change;
        });

        const action =
          mode === 'set'
            ? `Set stock of ${title} from ${result.previousStock} to ${result.nextStock}`
            : mode === 'add'
              ? `Received ${quantity} unit(s) of ${title}`
              : `Gave out ${quantity} unit(s) of ${title}`;
        const detail = `${action} (${result.previousStock} → ${result.nextStock})`;
        const note = reason ? redactEmails(reason.trim()) : undefined;

        await backend.addDoc('audit_logs', {
          action: 'STOCK_UPDATE',
          targetId: target.id,
          targetType: 'inventory',
          details: redactEmails(note ? `${detail} • "${note}"` : detail),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({
            source: 'mcp',
            mode,
            quantity,
            previousStock: result.previousStock,
            newStock: result.nextStock,
            status: result.status,
            item: { id: target.id, title, sku: target.data.sku ?? null },
          }),
        });

        const updated = await backend.getDoc(`inventory/${target.id}`);
        return {
          mode,
          quantity,
          previousStock: result.previousStock,
          newStock: result.nextStock,
          change: result.nextStock - result.previousStock,
          status: result.status,
          item: updated ? normalizeItem(updated, reorder) : null,
        };
      })
  );

  server.registerTool(
    'create_item',
    {
      title: 'Create inventory item',
      description:
        'Create a new inventory item. Rejects a SKU that already exists (case-insensitive) and writes ' +
        'an audit log entry. Status is derived from the initial stock level.',
      inputSchema: {
        sku: z.string().trim().min(1).max(128).describe('Unique stock keeping unit, e.g. "B-EN-002".'),
        title: z.string().trim().min(1).max(512).describe('Title of the literature or material.'),
        category: z.enum(['Bibles', 'Tracts', 'Booklets']).describe('Catalog category.'),
        language: z.enum(['English', 'Spanish']).default('English'),
        subtitle: z.string().trim().max(512).optional().describe('Subtitle or edition details.'),
        unitPrice: z.number().min(0).optional().describe('Cost per unit for valuation.'),
        stockLevel: z.number().int().min(0).default(0).describe('Initial stock level.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ sku, title, category, language, subtitle, unitPrice, stockLevel }) =>
      runTool(async () => {
        requireWriteAccess();
        const reorder = await loadReorderTable(backend);
        const normalizedSku = sku.trim().toUpperCase();

        const existing = await findItemsBySku(backend, normalizedSku);
        if (existing.length > 0) {
          const ids = existing.map((match) => match.id).join(', ');
          throw new Error(`An item with SKU "${normalizedSku}" already exists (id: ${ids}).`);
        }

        const itemId = await backend.addDoc('inventory', {
          sku: normalizedSku,
          title: title.trim(),
          ...(subtitle ? { subtitle: subtitle.trim() } : {}),
          category,
          language,
          stockLevel,
          stock: stockLevel,
          status: statusForStock(stockLevel, reorderPointFor({ category }, reorder)),
          ...(unitPrice === undefined ? {} : { unitPrice }),
          createdAt: backend.serverTimestamp(),
          updatedAt: backend.serverTimestamp(),
        });

        await backend.addDoc('audit_logs', {
          action: 'ITEM_CREATED',
          targetId: itemId,
          targetType: 'inventory',
          details: redactEmails(`Created catalog item: ${title.trim()} (${normalizedSku})`),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({ source: 'mcp', sku: normalizedSku, category, language, stockLevel }),
        });

        const created = await backend.getDoc(`inventory/${itemId}`);
        return { item: created ? normalizeItem(created, reorder) : { id: itemId } };
      })
  );

  server.registerTool(
    'update_item',
    {
      title: 'Edit inventory item',
      description:
        'Edit an item\'s SKU, title or subtitle. Refuses a SKU another item already uses (case-insensitive), ' +
        'never changes stock or status, and writes an audit log entry with the old and new values.',
      inputSchema: {
        itemId: firestoreIdSchema.optional().describe('Firestore document id of the item.'),
        sku: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Current SKU, if itemId is not provided. Fails when more than one item has it.'),
        newSku: z.string().trim().min(1).max(128).optional().describe('New SKU, stored in upper case.'),
        newTitle: z.string().trim().min(1).max(512).optional().describe('New title.'),
        newSubtitle: z
          .string()
          .trim()
          .max(512)
          .optional()
          .describe('New subtitle; an empty string clears it.'),
        reason: z.string().trim().max(500).optional().describe('Optional note stored in the audit log.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ itemId, sku, newSku, newTitle, newSubtitle, reason }) =>
      runTool(async () => {
        requireWriteAccess();
        if (newSku === undefined && newTitle === undefined && newSubtitle === undefined) {
          throw new Error('Give at least one of newSku, newTitle or newSubtitle.');
        }
        const reorder = await loadReorderTable(backend);
        const target = await resolveItem(backend, { itemId, sku });

        if (newSku !== undefined) {
          const others = (await findItemsBySku(backend, normalizeSku(newSku))).filter(
            (match) => match.id !== target.id
          );
          if (others.length > 0) {
            const ids = others.map((match) => `${match.id} (${match.data.title ?? 'untitled'})`).join(', ');
            throw new Error(`SKU "${normalizeSku(newSku)}" is already used by ${ids}.`);
          }
        }

        const plan = await backend.runTransaction(async (tx) => {
          const current = await tx.get(`inventory/${target.id}`);
          if (!current) {
            throw new Error(`Inventory item "${target.id}" no longer exists.`);
          }
          const planned = planItemEdit(current.data, { sku: newSku, title: newTitle, subtitle: newSubtitle });
          tx.update(`inventory/${target.id}`, { ...planned.fields, updatedAt: backend.serverTimestamp() });
          return planned;
        });

        const title = String(plan.fields.title ?? target.data.title ?? target.data.name ?? target.id);
        const summary = plan.changes.map((change) => `${change.field}: ${change.from ?? '(none)'} → ${change.to}`).join('; ');
        const note = reason ? redactEmails(reason.trim()) : undefined;
        await backend.addDoc('audit_logs', {
          action: 'ITEM_UPDATED',
          targetId: target.id,
          targetType: 'inventory',
          details: redactEmails(`Edited ${title} (${summary})${note ? ` • "${note}"` : ''}`),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({
            source: 'mcp',
            title,
            sku: plan.fields.sku ?? target.data.sku ?? null,
            changes: plan.changes,
            ...(note ? { note } : {}),
          }),
        });

        const updated = await backend.getDoc(`inventory/${target.id}`);
        return { changes: plan.changes, item: updated ? normalizeItem(updated, reorder) : null };
      })
  );

  const statsShape = Object.fromEntries(
    STAT_KEYS.map((key) => [key, z.number().int().min(0).optional()])
  ) as Record<StatKey, z.ZodOptional<z.ZodNumber>>;

  server.registerTool(
    'update_event',
    {
      title: 'Edit distribution event',
      description:
        'Edit a distribution event\'s name, location, date, status, materialsDistributed total or categoryStats. ' +
        'Changes the event record only: stock levels, count-sheet lines and materials are not touched. ' +
        'categoryStats values are merged into the stored ones; unless total is given it is recomputed as ' +
        'bibles + tracts + booklets, and each category must be at least its English + Spanish split. ' +
        'Writes an audit log entry and returns any inconsistencies left as warnings.',
      inputSchema: {
        eventId: firestoreIdSchema.describe('Firestore document id from the events collection.'),
        name: z.string().trim().min(1).max(256).optional(),
        location: z.string().trim().min(1).max(256).optional(),
        date: z.string().regex(DATE_PATTERN).optional().describe('New date (YYYY-MM-DD).'),
        status: z.string().trim().min(1).max(64).optional().describe('e.g. "Scheduled" or "Completed".'),
        materialsDistributed: z.number().int().min(0).optional().describe('Total pieces passed out.'),
        categoryStats: z
          .object(statsShape)
          .optional()
          .describe('Per-category counts to set, e.g. {"tracts_en": 26}.'),
        reason: z.string().trim().max(500).optional().describe('Optional note stored in the audit log.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ eventId, name, location, date, status, materialsDistributed, categoryStats, reason }) =>
      runTool(async () => {
        requireWriteAccess();
        assertFirestoreId(eventId, 'eventId');
        const plan = await backend.runTransaction(async (tx) => {
          const current = await tx.get(`events/${eventId}`);
          if (!current) {
            throw new Error(`Event "${eventId}" was not found.`);
          }
          const planned = planEventEdit(current.data, {
            name,
            location,
            date,
            status,
            materialsDistributed,
            categoryStats,
          });
          tx.update(`events/${eventId}`, { ...planned.fields, updatedAt: backend.serverTimestamp() });
          return { ...planned, eventName: String(planned.fields.name ?? current.data.name ?? current.data.location ?? eventId) };
        });

        const summary = plan.changes.map((change) => `${change.field}: ${change.from ?? '(none)'} → ${change.to}`).join('; ');
        const note = reason ? redactEmails(reason.trim()) : undefined;
        await backend.addDoc('audit_logs', {
          action: 'EVENT_UPDATED',
          targetId: eventId,
          targetType: 'event',
          details: redactEmails(`Updated event: ${plan.eventName} (${summary})${note ? ` • "${note}"` : ''}`),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({
            source: 'mcp',
            eventName: plan.eventName,
            changes: plan.changes,
            ...(note ? { note } : {}),
          }),
        });

        const updated = await backend.getDoc(`events/${eventId}`);
        return {
          changes: plan.changes,
          warnings: plan.warnings,
          event: updated ? normalizeEvent(updated) : null,
        };
      })
  );

  // ---------------------------------------------------------------------------
  // Supplies (cleaning supplies and consumables)
  // ---------------------------------------------------------------------------

  const supplyRef = {
    itemId: firestoreIdSchema.optional().describe('Firestore document id of the supply.'),
    sku: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe('SKU such as "CLN-001", if itemId is not provided.'),
  };

  async function resolveSupply(reference: { itemId?: string; sku?: string }): Promise<FirestoreDoc> {
    const doc = await resolveItem(backend, reference);
    if (!isSupply(doc.data)) {
      throw new Error(`"${doc.data.title ?? doc.data.name ?? doc.id}" is not a cleaning supply or consumable.`);
    }
    return doc;
  }

  server.registerTool(
    'list_supplies',
    {
      title: 'List supplies',
      description:
        'List cleaning supplies and consumables as the app\'s Supplies screen shows them: full containers, ' +
        'what is left in an open one, total volume, reorder threshold and Low/Healthy status. ' +
        'Optionally filter by category, by text in the name or SKU, or to Low items only.',
      inputSchema: {
        category: z.enum(SUPPLY_CATEGORIES).optional().describe('Only this category.'),
        query: z.string().trim().min(1).optional().describe('Text that must appear in the name or SKU.'),
        lowOnly: z.boolean().default(false).describe('Only items at or below their reorder threshold.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ category, query, lowOnly }) =>
      runTool(async () => {
        const { docs } = await fetchInventory(backend);
        const terms = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
        const supplies = docs
          .filter((doc) => isSupply(doc.data))
          .map((doc) => supplyView(doc.id, doc.data))
          .filter((supply) => !category || supply.category === category)
          .filter((supply) => !lowOnly || supply.status === 'Low')
          .filter((supply) => {
            const haystack = `${supply.name ?? ''} ${supply.sku ?? ''}`.toLowerCase();
            return terms.every((term) => haystack.includes(term));
          })
          .sort((a, b) => String(a.sku ?? a.name).localeCompare(String(b.sku ?? b.name)));
        return {
          total: supplies.length,
          low: supplies.filter((supply) => supply.status === 'Low').length,
          supplies,
        };
      })
  );

  server.registerTool(
    'get_supply',
    {
      title: 'Get supply',
      description: 'Get one cleaning supply or consumable by item id or SKU, with its counts and status.',
      inputSchema: supplyRef,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ itemId, sku }) =>
      runTool(async () => {
        const doc = await resolveSupply({ itemId, sku });
        return { supply: supplyView(doc.id, doc.data) };
      })
  );

  server.registerTool(
    'update_supply',
    {
      title: 'Update supply',
      description:
        'Record a count or change the settings of a cleaning supply or consumable: full containers, what is ' +
        'left in an open container (in the item\'s unit, e.g. fl oz), container size, reorder threshold, ' +
        'location, notes or name. Only values that differ are written. Keeps stockLevel/stock equal to the ' +
        'full containers, recomputes total volume and Low/Healthy status, stamps lastAuditedDate when a count ' +
        'changes, and writes an audit log entry.',
      inputSchema: {
        ...supplyRef,
        fullUnitsCount: z.number().int().min(0).optional().describe('Unopened (full) containers on hand.'),
        partialRemainingVolume: z
          .number()
          .min(0)
          .optional()
          .describe('Amount left in the open container, in the item\'s unit; 0 when none is open.'),
        unitVolume: z.number().positive().optional().describe('Size of one full container, e.g. 121 for 121 fl oz.'),
        reorderThreshold: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe('Low when full containers are at or below this.'),
        location: z.string().trim().max(256).optional().describe('Where it is kept; an empty string clears it.'),
        notes: z.string().trim().max(1000).optional().describe('Notes; an empty string clears them.'),
        name: z.string().trim().min(1).max(512).optional().describe('New name.'),
        countedOn: z
          .string()
          .regex(DATE_PATTERN)
          .optional()
          .describe('Day of the count (YYYY-MM-DD) for lastAuditedDate; defaults to today in Pacific time.'),
        reason: z.string().trim().max(500).optional().describe('Optional note stored in the audit log.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ itemId, sku, countedOn, reason, ...edit }) =>
      runTool(async () => {
        requireWriteAccess();
        const target = await resolveSupply({ itemId, sku });
        const auditedOn = countedOn ?? pacificToday();

        const plan = await backend.runTransaction(async (tx) => {
          const current = await tx.get(`inventory/${target.id}`);
          if (!current) {
            throw new Error(`Supply "${target.id}" no longer exists.`);
          }
          const planned = planSupplyEdit(current.data, edit, auditedOn);
          tx.update(`inventory/${target.id}`, { ...planned.fields, updatedAt: backend.serverTimestamp() });
          return planned;
        });

        const name = String(plan.fields.name ?? target.data.name ?? target.data.title ?? target.id);
        const summary = plan.changes
          .map((change) => `${change.field}: ${change.from ?? '(none)'} → ${change.to ?? '(none)'}`)
          .join('; ');
        const note = reason ? redactEmails(reason.trim()) : undefined;
        await backend.addDoc('audit_logs', {
          action: 'SUPPLY_UPDATED',
          targetId: target.id,
          targetType: 'inventory',
          details: redactEmails(`Updated supply: ${name} (${summary})${note ? ` • "${note}"` : ''}`),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({
            source: 'mcp',
            name,
            sku: target.data.sku ?? null,
            changes: plan.changes,
            status: plan.status,
            ...(note ? { note } : {}),
          }),
        });

        const updated = await backend.getDoc(`inventory/${target.id}`);
        return { changes: plan.changes, supply: updated ? supplyView(updated.id, updated.data) : null };
      })
  );

  server.registerTool(
    'create_supply',
    {
      title: 'Create supply',
      description:
        'Add a cleaning supply or consumable in the shape the app\'s Supplies screen uses. The SKU defaults to ' +
        'the next free CLN-### (cleaning) or CON-### (consumable). Refuses a SKU or name that already exists ' +
        'among supplies and writes an audit log entry.',
      inputSchema: {
        name: z.string().trim().min(1).max(512).describe('Name, e.g. "Clorox Bleach 121 oz".'),
        category: z.enum(SUPPLY_CATEGORIES).default('Cleaning Supply'),
        unit: z.enum(SUPPLY_UNITS).describe('How it is measured: count, fl_oz, oz, box or pack.'),
        unitVolume: z.number().positive().optional().describe('Size of one full container, e.g. 121 for 121 fl oz.'),
        fullUnitsCount: z.number().int().min(0).default(0).describe('Unopened (full) containers on hand.'),
        partialRemainingVolume: z
          .number()
          .min(0)
          .optional()
          .describe('Amount left in an open container, in the item\'s unit.'),
        reorderThreshold: z.number().int().min(0).default(1).describe('Low when full containers are at or below this.'),
        sku: z.string().trim().min(1).max(128).optional().describe('SKU; defaults to the next CLN-### or CON-###.'),
        location: z.string().trim().max(256).optional(),
        notes: z.string().trim().max(1000).optional(),
        countedOn: z
          .string()
          .regex(DATE_PATTERN)
          .optional()
          .describe('Day these counts were taken (YYYY-MM-DD); defaults to today in Pacific time.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async ({ name, category, unit, unitVolume, fullUnitsCount, partialRemainingVolume, reorderThreshold, sku, location, notes, countedOn }) =>
      runTool(async () => {
        requireWriteAccess();
        const { docs } = await fetchInventory(backend);
        const wantedName = name.trim().toLowerCase();
        const sameName = docs.find(
          (doc) => isSupply(doc.data) && String(doc.data.name ?? doc.data.title ?? '').trim().toLowerCase() === wantedName
        );
        if (sameName) {
          throw new Error(`A supply named "${name.trim()}" already exists (id: ${sameName.id}).`);
        }

        const finalSku = sku ? normalizeSku(sku) : nextSupplySku(category, docs.map((doc) => doc.data.sku ?? doc.data.code));
        const taken = await findItemsBySku(backend, finalSku);
        if (taken.length > 0) {
          throw new Error(`An item with SKU "${finalSku}" already exists (id: ${taken.map((doc) => doc.id).join(', ')}).`);
        }

        const fields = buildSupplyDoc({
          name,
          sku: finalSku,
          category,
          unit,
          unitVolume,
          fullUnitsCount,
          partialRemainingVolume,
          reorderThreshold,
          location,
          notes,
          lastAuditedDate: countedOn ?? pacificToday(),
        });
        const itemId = await backend.addDoc('inventory', {
          ...fields,
          createdAt: backend.serverTimestamp(),
          updatedAt: backend.serverTimestamp(),
        });

        await backend.addDoc('audit_logs', {
          action: 'ITEM_CREATED',
          targetId: itemId,
          targetType: 'inventory',
          details: redactEmails(`Created supply: ${fields.name} (${finalSku})`),
          userId: auditIdentity.userId,
          userName: auditIdentity.userName,
          userEmail: null,
          timestamp: backend.serverTimestamp(),
          metadata: redactEmailsDeep({ source: 'mcp', sku: finalSku, category, unit, fullUnitsCount, partialRemainingVolume: fields.partialRemainingVolume }),
        });

        const created = await backend.getDoc(`inventory/${itemId}`);
        return { supply: created ? supplyView(created.id, created.data) : { id: itemId } };
      })
  );

  // ---------------------------------------------------------------------------
  // Audit log tool
  // ---------------------------------------------------------------------------

  server.registerTool(
    'list_audit_logs',
    {
      title: 'List audit logs',
      description:
        'List recent audit log entries, newest first, optionally filtered by action or target id.',
      inputSchema: {
        limit: z.number().int().min(1).max(200).default(20),
        action: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Case-insensitive action filter, e.g. "STOCK_UPDATE" or "DISTRIBUTION".'),
        targetId: z.string().trim().min(1).optional().describe('Filter by the affected item/event id.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit, action, targetId }) =>
      runTool(async () => {
        if (!canWrite) {
          throw new Error('This MCP identity is read-only; listing audit logs requires an admin member token.');
        }
        const fetchLimit = action || targetId ? Math.min(1000, limit * 10) : limit;
        const docs = await backend.listCollection('audit_logs', {
          orderBy: 'timestamp',
          direction: 'desc',
          limit: fetchLimit,
        });

        let logs: Record<string, unknown>[] = docs.map((doc) => ({
          ...(serialize(doc.data) as Record<string, unknown>),
          id: doc.id,
        }));

        if (action) {
          const wanted = action.toLowerCase();
          logs = logs.filter((log) => String(log.action ?? '').toLowerCase() === wanted);
        }
        if (targetId) {
          logs = logs.filter((log) => String(log.targetId ?? '') === targetId);
        }

        return {
          returned: Math.min(logs.length, limit),
          logs: logs.slice(0, limit),
        };
      })
  );

  return server;
}
