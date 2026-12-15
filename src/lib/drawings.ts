/**
 * Chart drawing model ported from the old feat/chart-indicators-foundation
 * branch (frontend/drawings.js) and reimplemented for the React SVG chart.
 *
 * Points are stored in data coordinates — candle index + price — never in
 * pixels, so drawings survive resize and data refresh. Only drawings are
 * persisted (localStorage); no account or secret data is stored here.
 */

export type DrawingType = 'trend' | 'horizontal' | 'vertical' | 'box';
export type DrawingMode = DrawingType | 'select';

export interface DrawingPoint {
  /** Candle index (logical position), may be fractional while dragging. */
  index: number;
  price: number;
}

export interface ChartDrawing {
  type: DrawingType;
  p1: DrawingPoint;
  p2: DrawingPoint;
}

export const DRAWING_TYPES: readonly DrawingType[] = [
  'trend',
  'horizontal',
  'vertical',
  'box',
];

export const MAX_DRAWINGS_PER_CHART = 100;

function isValidPoint(point: unknown): point is DrawingPoint {
  if (!point || typeof point !== 'object') return false;
  const candidate = point as Partial<DrawingPoint>;
  return (
    Number.isFinite(candidate.index) &&
    Number.isFinite(candidate.price) &&
    (candidate.price as number) > 0
  );
}

export function isValidDrawing(value: unknown): value is ChartDrawing {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ChartDrawing>;
  return (
    DRAWING_TYPES.includes(candidate.type as DrawingType) &&
    isValidPoint(candidate.p1) &&
    isValidPoint(candidate.p2)
  );
}

/** Parse untrusted persisted JSON; invalid entries are dropped, never thrown. */
export function parseDrawings(raw: string | null): ChartDrawing[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isValidDrawing)
      .slice(0, MAX_DRAWINGS_PER_CHART)
      .map((drawing) => ({
        type: drawing.type,
        p1: { index: drawing.p1.index, price: drawing.p1.price },
        p2: { index: drawing.p2.index, price: drawing.p2.price },
      }));
  } catch {
    return [];
  }
}

export function serializeDrawings(drawings: ChartDrawing[]): string {
  return JSON.stringify(
    drawings.filter(isValidDrawing).slice(0, MAX_DRAWINGS_PER_CHART),
  );
}

export function drawingsStorageKey(symbol: string, timeframe: string): string {
  return `tte-drawings:${symbol}:${timeframe}`;
}

export function loadDrawings(symbol: string, timeframe: string): ChartDrawing[] {
  try {
    return parseDrawings(localStorage.getItem(drawingsStorageKey(symbol, timeframe)));
  } catch {
    return [];
  }
}

export function saveDrawings(
  symbol: string,
  timeframe: string,
  drawings: ChartDrawing[],
): void {
  try {
    localStorage.setItem(
      drawingsStorageKey(symbol, timeframe),
      serializeDrawings(drawings),
    );
  } catch {
    // Storage may be unavailable (private mode / quota). Drawings simply
    // stay in memory for this session instead of breaking the chart.
  }
}
