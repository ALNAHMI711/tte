import type { LiveTicker } from './liveStream';

/**
 * Descriptive watchlist screener over tickers already received from the
 * public live stream. It issues no requests of its own and produces no
 * signals: breadth, range position, and 24h range are plain descriptions
 * of what already happened, never a recommendation to trade.
 */

export interface ScreenerRow {
  symbol: string;
  price: number;
  changePct24h: number;
  /** Where price sits inside the 24h range: 0 at the low, 100 at the high. */
  rangePositionPct: number | null;
  /** (high - low) / open as a percent: a rough 24h volatility proxy. */
  rangePct: number | null;
  volume24h: number;
}

export interface ScreenerSummary {
  rows: ScreenerRow[];
  /** Symbols with live data / symbols watched. */
  covered: number;
  watched: number;
  advancing: number;
  declining: number;
  unchanged: number;
  /** Mean 24h change across covered symbols, null when none. */
  meanChangePct: number | null;
  medianChangePct: number | null;
  topGainer: ScreenerRow | null;
  topLoser: ScreenerRow | null;
  /** Covered symbols within 5% of their 24h high / low (range position). */
  nearHigh: number;
  nearLow: number;
}

function isUsable(ticker: LiveTicker | undefined): ticker is LiveTicker {
  return Boolean(
    ticker &&
    Number.isFinite(ticker.price) && ticker.price > 0 &&
    Number.isFinite(ticker.changePct24h) &&
    Number.isFinite(ticker.high24h) && ticker.high24h > 0 &&
    Number.isFinite(ticker.low24h) && ticker.low24h > 0 &&
    ticker.high24h >= ticker.low24h &&
    Number.isFinite(ticker.volume24h) && ticker.volume24h >= 0,
  );
}

export function summarizeScreener(
  symbols: string[],
  tickers: Record<string, LiveTicker>,
): ScreenerSummary {
  const unique = [...new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))];
  const rows: ScreenerRow[] = [];
  for (const symbol of unique) {
    const ticker = tickers[symbol];
    if (!isUsable(ticker)) continue;
    const span = ticker.high24h - ticker.low24h;
    rows.push({
      symbol,
      price: ticker.price,
      changePct24h: ticker.changePct24h,
      rangePositionPct: span > 0
        ? Math.min(100, Math.max(0, ((ticker.price - ticker.low24h) / span) * 100))
        : null,
      rangePct: ticker.open24h > 0 ? (span / ticker.open24h) * 100 : null,
      volume24h: ticker.volume24h,
    });
  }
  rows.sort((a, b) => b.changePct24h - a.changePct24h);

  const changes = rows.map((row) => row.changePct24h).sort((a, b) => a - b);
  const median = changes.length === 0
    ? null
    : changes.length % 2 === 1
      ? changes[(changes.length - 1) / 2]
      : (changes[changes.length / 2 - 1] + changes[changes.length / 2]) / 2;

  return {
    rows,
    covered: rows.length,
    watched: unique.length,
    advancing: rows.filter((row) => row.changePct24h > 0).length,
    declining: rows.filter((row) => row.changePct24h < 0).length,
    unchanged: rows.filter((row) => row.changePct24h === 0).length,
    meanChangePct: changes.length === 0
      ? null
      : changes.reduce((sum, value) => sum + value, 0) / changes.length,
    medianChangePct: median,
    topGainer: rows.length > 0 ? rows[0] : null,
    topLoser: rows.length > 0 ? rows[rows.length - 1] : null,
    nearHigh: rows.filter(
      (row) => row.rangePositionPct !== null && row.rangePositionPct >= 95,
    ).length,
    nearLow: rows.filter(
      (row) => row.rangePositionPct !== null && row.rangePositionPct <= 5,
    ).length,
  };
}
