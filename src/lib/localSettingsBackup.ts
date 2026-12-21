import {
  loadLocalAlerts,
  loadWatchOrder,
  parseLocalAlerts,
  parseWatchOrder,
  saveLocalAlerts,
  saveWatchOrder,
  LOCAL_ALERTS_STORAGE_KEY,
  WATCH_ORDER_STORAGE_KEY,
  type LocalPriceAlert,
} from './localMarketPrefs';
import {
  loadJournalNotes,
  parseJournalNotes,
  saveJournalNotes,
  JOURNAL_STORAGE_KEY,
  type JournalNotes,
} from './paperJournal';
import {
  loadLearningProgress,
  parseLearningProgress,
  saveLearningProgress,
  LEARNING_PROGRESS_KEY,
  type LearningProgress,
} from './learning';
import {
  parseCustomStrategy,
  parseCustomStrategyJson,
  saveCustomStrategy,
  CUSTOM_STRATEGY_STORAGE_KEY,
  type CustomStrategyConfig,
} from './customStrategy';
import {
  parseDrawings,
  serializeDrawings,
  type ChartDrawing,
} from './drawings';

/**
 * Backup/restore for browser-local settings only: price alerts, watchlist
 * order, Paper journal notes, learning progress, the custom strategy and
 * chart drawings. A strict whitelist — account data, Supabase settings
 * and platform secrets are never read or written here. Every section is
 * re-validated through its own parser on import because backup files are
 * user-editable; unknown keys in the file are ignored, never stored.
 */

export const LOCAL_SETTINGS_BACKUP_KIND = 'tte-local-settings';
export const MAX_BACKUP_CHARS = 1_000_000;
export const MAX_BACKUP_DRAWING_CHARTS = 50;

const DRAWING_KEY_RE = /^tte-drawings:[A-Z0-9]{5,20}:(5m|15m|1h|4h|1d)$/;

export interface LocalSettingsBackup {
  kind: typeof LOCAL_SETTINGS_BACKUP_KIND;
  version: 1;
  exportedAt: string;
  data: {
    alerts: LocalPriceAlert[];
    watchOrder: string[];
    journalNotes: JournalNotes;
    learningProgress: LearningProgress;
    customStrategy: CustomStrategyConfig | null;
    drawings: Record<string, ChartDrawing[]>;
  };
}

export interface LocalSettingsCounts {
  alerts: number;
  watchOrder: number;
  journalNotes: number;
  learningProgress: number;
  customStrategy: boolean;
  drawingCharts: number;
  drawings: number;
}

type ReadableStorage = Pick<Storage, 'getItem' | 'length' | 'key'>;
type WritableStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'length' | 'key'>;

function drawingKeysIn(storage: ReadableStorage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length && keys.length < MAX_BACKUP_DRAWING_CHARTS; i += 1) {
    const key = storage.key(i);
    if (key && DRAWING_KEY_RE.test(key)) keys.push(key);
  }
  return keys.sort();
}

export function buildLocalSettingsBackup(
  storage: ReadableStorage | null,
  exportedAt: string,
): LocalSettingsBackup {
  const drawings: Record<string, ChartDrawing[]> = {};
  if (storage) {
    for (const key of drawingKeysIn(storage)) {
      const parsed = parseDrawings(storage.getItem(key));
      if (parsed.length > 0) drawings[key] = parsed;
    }
  }
  const rawStrategy = storage?.getItem(CUSTOM_STRATEGY_STORAGE_KEY) ?? null;
  return {
    kind: LOCAL_SETTINGS_BACKUP_KIND,
    version: 1,
    exportedAt,
    data: {
      alerts: loadLocalAlerts(storage),
      watchOrder: loadWatchOrder(storage),
      journalNotes: loadJournalNotes(storage),
      learningProgress: loadLearningProgress(storage),
      customStrategy: rawStrategy ? parseCustomStrategyJson(rawStrategy) : null,
      drawings,
    },
  };
}

export function countLocalSettings(backup: LocalSettingsBackup): LocalSettingsCounts {
  const drawingLists = Object.values(backup.data.drawings);
  return {
    alerts: backup.data.alerts.length,
    watchOrder: backup.data.watchOrder.length,
    journalNotes: Object.keys(backup.data.journalNotes).length,
    learningProgress: Object.keys(backup.data.learningProgress).length,
    customStrategy: backup.data.customStrategy !== null,
    drawingCharts: drawingLists.length,
    drawings: drawingLists.reduce((sum, list) => sum + list.length, 0),
  };
}

/**
 * Strict parse of an untrusted backup file. Returns null for anything
 * that is not a version-1 TTE local-settings backup; individual invalid
 * entries inside a valid envelope are dropped by the section parsers.
 */
export function parseLocalSettingsBackup(text: string): LocalSettingsBackup | null {
  if (!text || text.length > MAX_BACKUP_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const raw = parsed as Record<string, unknown>;
  if (raw.kind !== LOCAL_SETTINGS_BACKUP_KIND || raw.version !== 1) return null;
  if (typeof raw.exportedAt !== 'string' || raw.exportedAt.length > 64) return null;
  if (!raw.data || typeof raw.data !== 'object' || Array.isArray(raw.data)) return null;
  const data = raw.data as Record<string, unknown>;

  const drawings: Record<string, ChartDrawing[]> = {};
  if (data.drawings && typeof data.drawings === 'object' && !Array.isArray(data.drawings)) {
    for (const [key, value] of Object.entries(data.drawings as Record<string, unknown>)) {
      if (Object.keys(drawings).length >= MAX_BACKUP_DRAWING_CHARTS) break;
      if (!DRAWING_KEY_RE.test(key)) continue;
      const clean = parseDrawings(JSON.stringify(value ?? null));
      if (clean.length > 0) drawings[key] = clean;
    }
  }

  return {
    kind: LOCAL_SETTINGS_BACKUP_KIND,
    version: 1,
    exportedAt: raw.exportedAt,
    data: {
      alerts: parseLocalAlerts(JSON.stringify(data.alerts ?? null)),
      watchOrder: parseWatchOrder(JSON.stringify(data.watchOrder ?? null)),
      journalNotes: parseJournalNotes(JSON.stringify(data.journalNotes ?? null)),
      learningProgress: parseLearningProgress(JSON.stringify(data.learningProgress ?? null)),
      customStrategy: parseCustomStrategy(data.customStrategy),
      drawings,
    },
  };
}

/**
 * Restore semantics: each whitelisted section is replaced by the backup
 * content (empty section = cleared), including removing drawing charts
 * that are not in the backup. Nothing outside the whitelist is touched.
 */
export function applyLocalSettingsBackup(
  storage: WritableStorage,
  backup: LocalSettingsBackup,
): LocalSettingsCounts {
  saveLocalAlerts(storage, backup.data.alerts);
  if (backup.data.alerts.length === 0) storage.removeItem(LOCAL_ALERTS_STORAGE_KEY);
  saveWatchOrder(storage, backup.data.watchOrder);
  if (backup.data.watchOrder.length === 0) storage.removeItem(WATCH_ORDER_STORAGE_KEY);
  saveJournalNotes(storage, backup.data.journalNotes);
  if (Object.keys(backup.data.journalNotes).length === 0) {
    storage.removeItem(JOURNAL_STORAGE_KEY);
  }
  saveLearningProgress(storage, backup.data.learningProgress);
  if (Object.keys(backup.data.learningProgress).length === 0) {
    storage.removeItem(LEARNING_PROGRESS_KEY);
  }
  if (backup.data.customStrategy) {
    saveCustomStrategy(storage, backup.data.customStrategy);
  } else {
    storage.removeItem(CUSTOM_STRATEGY_STORAGE_KEY);
  }
  for (const key of drawingKeysIn(storage)) {
    if (!(key in backup.data.drawings)) storage.removeItem(key);
  }
  for (const [key, list] of Object.entries(backup.data.drawings)) {
    storage.setItem(key, serializeDrawings(list));
  }
  return countLocalSettings(backup);
}
