/**
 * Browser-local market preferences: price alerts that fire only while this
 * page is open (fed by the public live ticker stream) and a custom
 * watchlist order. Everything is strictly re-validated on load because
 * local storage is user-editable. No secrets, no account data, nothing is
 * sent anywhere; browser notifications are requested only from an explicit
 * button click in the UI, never automatically.
 */

export const LOCAL_ALERTS_STORAGE_KEY = 'tte-local-alerts-v1';
export const WATCH_ORDER_STORAGE_KEY = 'tte-watch-order-v1';
export const MAX_LOCAL_ALERTS = 50;
export const MAX_WATCH_ORDER = 100;

const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;

export interface LocalPriceAlert {
  id: string;
  symbol: string;
  condition: 'above' | 'below';
  targetPrice: number;
  createdAt: number;
  triggeredAt: number | null;
  /** Last price seen by the evaluator; crossing needs a previous price. */
  lastPrice: number | null;
}

function isValidAlert(value: unknown): value is LocalPriceAlert {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const a = value as Record<string, unknown>;
  return (
    typeof a.id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(a.id) &&
    typeof a.symbol === 'string' && SYMBOL_RE.test(a.symbol) &&
    (a.condition === 'above' || a.condition === 'below') &&
    typeof a.targetPrice === 'number' && Number.isFinite(a.targetPrice) &&
    a.targetPrice > 0 && a.targetPrice <= 1e12 &&
    typeof a.createdAt === 'number' && Number.isInteger(a.createdAt) && a.createdAt > 0 &&
    (a.triggeredAt === null ||
      (typeof a.triggeredAt === 'number' && Number.isInteger(a.triggeredAt) && a.triggeredAt > 0)) &&
    (a.lastPrice === null ||
      (typeof a.lastPrice === 'number' && Number.isFinite(a.lastPrice) && a.lastPrice > 0))
  );
}

export function parseLocalAlerts(raw: string | null): LocalPriceAlert[] {
  if (!raw || raw.length > 100_000) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const alerts: LocalPriceAlert[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (alerts.length >= MAX_LOCAL_ALERTS) break;
    if (!isValidAlert(item) || seen.has(item.id)) continue;
    seen.add(item.id);
    alerts.push({ ...item });
  }
  return alerts;
}

export function loadLocalAlerts(storage: Pick<Storage, 'getItem'> | null): LocalPriceAlert[] {
  try {
    return parseLocalAlerts(storage?.getItem(LOCAL_ALERTS_STORAGE_KEY) ?? null);
  } catch {
    return [];
  }
}

export function saveLocalAlerts(
  storage: Pick<Storage, 'setItem'> | null,
  alerts: LocalPriceAlert[],
): boolean {
  try {
    const clean = parseLocalAlerts(JSON.stringify(alerts.slice(0, MAX_LOCAL_ALERTS)));
    storage?.setItem(LOCAL_ALERTS_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function createLocalAlert(
  symbol: string,
  condition: 'above' | 'below',
  targetPrice: number,
  currentPrice: number | null,
  now: number,
  id: string,
): LocalPriceAlert | null {
  const alert: LocalPriceAlert = {
    id,
    symbol: symbol.trim().toUpperCase(),
    condition,
    targetPrice,
    createdAt: now,
    triggeredAt: null,
    lastPrice: currentPrice !== null && Number.isFinite(currentPrice) && currentPrice > 0
      ? currentPrice
      : null,
  };
  return isValidAlert(alert) ? alert : null;
}

/**
 * Crossing semantics: an "above" alert fires when the price moves from
 * below the target to at/above it (and vice versa). Creating an alert
 * whose target is already passed does not fire until price crosses back
 * and through again. Each alert fires at most once.
 */
export function evaluateLocalAlerts(
  alerts: LocalPriceAlert[],
  prices: Record<string, number>,
  now: number,
): { alerts: LocalPriceAlert[]; triggered: LocalPriceAlert[] } {
  const triggered: LocalPriceAlert[] = [];
  const next = alerts.map((alert) => {
    if (alert.triggeredAt !== null) return alert;
    const price = prices[alert.symbol];
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return alert;
    const prev = alert.lastPrice;
    const crossed = prev !== null && (
      alert.condition === 'above'
        ? prev < alert.targetPrice && price >= alert.targetPrice
        : prev > alert.targetPrice && price <= alert.targetPrice
    );
    const updated: LocalPriceAlert = {
      ...alert,
      lastPrice: price,
      triggeredAt: crossed ? now : null,
    };
    if (crossed) triggered.push(updated);
    return updated;
  });
  return { alerts: next, triggered };
}

export function parseWatchOrder(raw: string | null): string[] {
  if (!raw || raw.length > 10_000) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const order: string[] = [];
  for (const item of parsed) {
    if (order.length >= MAX_WATCH_ORDER) break;
    if (typeof item !== 'string' || !SYMBOL_RE.test(item) || order.includes(item)) continue;
    order.push(item);
  }
  return order;
}

export function loadWatchOrder(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    return parseWatchOrder(storage?.getItem(WATCH_ORDER_STORAGE_KEY) ?? null);
  } catch {
    return [];
  }
}

export function saveWatchOrder(
  storage: Pick<Storage, 'setItem'> | null,
  order: string[],
): boolean {
  try {
    storage?.setItem(WATCH_ORDER_STORAGE_KEY, JSON.stringify(parseWatchOrder(JSON.stringify(order))));
    return true;
  } catch {
    return false;
  }
}

/** Symbols in the saved order first; unknown/new symbols keep input order. */
export function applyWatchOrder<T extends { symbol: string }>(items: T[], order: string[]): T[] {
  if (order.length === 0) return items;
  const rank = new Map(order.map((symbol, index) => [symbol, index]));
  return [...items].sort((a, b) => {
    const ra = rank.get(a.symbol);
    const rb = rank.get(b.symbol);
    if (ra === undefined && rb === undefined) return 0;
    if (ra === undefined) return 1;
    if (rb === undefined) return -1;
    return ra - rb;
  });
}

/** Move a symbol one step within the currently displayed symbol list. */
export function moveWatchSymbol(
  displayedSymbols: string[],
  symbol: string,
  direction: -1 | 1,
): string[] {
  const list = [...new Set(displayedSymbols.filter((s) => SYMBOL_RE.test(s)))];
  const index = list.indexOf(symbol);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= list.length) return list;
  [list[index], list[target]] = [list[target], list[index]];
  return list;
}
