import type { PaperPosition } from './types';

/**
 * Local Paper-trading journal notes plus safe CSV/JSON export.
 * Notes live only in this browser's localStorage (never synced, never sent
 * to Supabase) and are strictly re-validated on every load because local
 * storage is user-editable. Do not store secrets in notes.
 */

export const JOURNAL_STORAGE_KEY = 'tte-paper-journal-v1';
export const MAX_JOURNAL_NOTES = 200;
export const MAX_NOTE_LENGTH = 500;

export type JournalNotes = Record<string, string>;

export function parseJournalNotes(raw: string | null): JournalNotes {
  if (!raw || raw.length > 200_000) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const notes: JournalNotes = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (Object.keys(notes).length >= MAX_JOURNAL_NOTES) break;
    if (!/^[A-Za-z0-9-]{1,80}$/.test(key)) continue;
    if (typeof value !== 'string') continue;
    const note = value.slice(0, MAX_NOTE_LENGTH).trim();
    if (note) notes[key] = note;
  }
  return notes;
}

export function loadJournalNotes(storage: Pick<Storage, 'getItem'> | null): JournalNotes {
  try {
    return parseJournalNotes(storage?.getItem(JOURNAL_STORAGE_KEY) ?? null);
  } catch {
    return {};
  }
}

export function saveJournalNotes(
  storage: Pick<Storage, 'setItem'> | null,
  notes: JournalNotes,
): boolean {
  try {
    const clean = parseJournalNotes(JSON.stringify(notes));
    storage?.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

const CSV_HEADERS = [
  'id', 'symbol', 'side', 'status', 'quantity_usd', 'entry_price',
  'current_price', 'stop_loss_price', 'take_profit_price', 'pnl_usd',
  'return_pct', 'opened_at', 'closed_at', 'journal_note',
] as const;

/**
 * Escapes one CSV cell. Cells starting with =, +, -, @, tab or CR are
 * prefixed with an apostrophe so spreadsheet apps cannot execute them as
 * formulas (CSV injection), then standard quoting is applied.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function exportRow(position: PaperPosition, notes: JournalNotes) {
  return {
    id: position.id,
    symbol: position.symbol,
    side: position.side,
    status: position.status,
    quantity_usd: position.quantity,
    entry_price: position.entry_price,
    current_price: position.current_price,
    stop_loss_price: position.stop_loss_price ?? null,
    take_profit_price: position.take_profit_price ?? null,
    pnl_usd: position.pnl,
    return_pct: position.quantity > 0
      ? Number(((position.pnl / position.quantity) * 100).toFixed(4))
      : null,
    opened_at: position.opened_at,
    closed_at: position.closed_at,
    journal_note: notes[position.id] ?? '',
  };
}

export function paperPositionsToCsv(positions: PaperPosition[], notes: JournalNotes = {}): string {
  const lines = [CSV_HEADERS.join(',')];
  for (const position of positions.slice(0, 1000)) {
    const row = exportRow(position, notes);
    lines.push(CSV_HEADERS.map((header) => escapeCsvCell(row[header])).join(','));
  }
  // BOM so Excel renders Arabic notes correctly.
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function paperPositionsToJson(
  positions: PaperPosition[],
  notes: JournalNotes = {},
  exportedAt = new Date().toISOString(),
): string {
  return JSON.stringify({
    kind: 'tte-paper-journal',
    version: 1,
    exported_at: exportedAt,
    note: 'Paper trading history only; not financial advice.',
    positions: positions.slice(0, 1000).map((position) => exportRow(position, notes)),
  }, null, 2);
}
