import type { PaperPosition } from './types';

/**
 * Descriptive analytics over closed Paper Trading positions. Everything is
 * derived from recorded pnl values; nothing here predicts future results.
 */

export interface PaperEquityPoint {
  closedAt: string;
  equity: number;
  cumulativePnl: number;
}

export interface PaperSymbolBreakdown {
  symbol: string;
  trades: number;
  wins: number;
  winRatePct: number;
  totalPnl: number;
  expectancy: number;
}

export interface PaperAnalytics {
  closedTrades: number;
  wins: number;
  losses: number;
  winRatePct: number | null;
  totalPnl: number;
  returnOnStartingPct: number | null;
  profitFactor: number | null;
  expectancy: number | null;
  averageWin: number | null;
  averageLoss: number | null;
  bestTradePnl: number | null;
  worstTradePnl: number | null;
  maxDrawdown: number;
  maxDrawdownPct: number | null;
  longestWinStreak: number;
  longestLossStreak: number;
  currentStreak: { kind: 'win' | 'loss' | 'none'; length: number };
  equityCurve: PaperEquityPoint[];
  bySymbol: PaperSymbolBreakdown[];
  bySide: { long: { trades: number; totalPnl: number }; short: { trades: number; totalPnl: number } };
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

export function analyzePaperPositions(
  positions: PaperPosition[],
  startingBalance: number,
): PaperAnalytics {
  const closed = positions
    .filter((position) => position.status === 'closed' && Number.isFinite(position.pnl))
    .slice()
    .sort((a, b) => {
      const aTime = a.closed_at ?? a.opened_at;
      const bTime = b.closed_at ?? b.opened_at;
      return aTime.localeCompare(bTime);
    });

  const wins = closed.filter((position) => position.pnl > 0);
  const losses = closed.filter((position) => position.pnl <= 0);
  const grossProfit = wins.reduce((sum, position) => sum + position.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, position) => sum + position.pnl, 0));
  const totalPnl = closed.reduce((sum, position) => sum + position.pnl, 0);

  let cumulative = 0;
  let peak = startingBalance;
  let maxDrawdown = 0;
  const equityCurve: PaperEquityPoint[] = closed.map((position) => {
    cumulative += position.pnl;
    const equity = startingBalance + cumulative;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
    return {
      closedAt: position.closed_at ?? position.opened_at,
      equity: round2(equity),
      cumulativePnl: round2(cumulative),
    };
  });

  let longestWinStreak = 0;
  let longestLossStreak = 0;
  let runKind: 'win' | 'loss' | 'none' = 'none';
  let runLength = 0;
  for (const position of closed) {
    const kind = position.pnl > 0 ? 'win' : 'loss';
    runLength = kind === runKind ? runLength + 1 : 1;
    runKind = kind;
    if (kind === 'win') longestWinStreak = Math.max(longestWinStreak, runLength);
    else longestLossStreak = Math.max(longestLossStreak, runLength);
  }

  const symbolMap = new Map<string, PaperSymbolBreakdown>();
  for (const position of closed) {
    const row = symbolMap.get(position.symbol) ?? {
      symbol: position.symbol, trades: 0, wins: 0, winRatePct: 0, totalPnl: 0, expectancy: 0,
    };
    row.trades += 1;
    if (position.pnl > 0) row.wins += 1;
    row.totalPnl = round2(row.totalPnl + position.pnl);
    symbolMap.set(position.symbol, row);
  }
  const bySymbol = [...symbolMap.values()]
    .map((row) => ({
      ...row,
      winRatePct: row.trades ? round2((row.wins / row.trades) * 100) : 0,
      expectancy: row.trades ? round2(row.totalPnl / row.trades) : 0,
    }))
    .sort((a, b) => b.totalPnl - a.totalPnl);

  const bySide = {
    long: { trades: 0, totalPnl: 0 },
    short: { trades: 0, totalPnl: 0 },
  };
  for (const position of closed) {
    bySide[position.side].trades += 1;
    bySide[position.side].totalPnl = round2(bySide[position.side].totalPnl + position.pnl);
  }

  return {
    closedTrades: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length ? round2((wins.length / closed.length) * 100) : null,
    totalPnl: round2(totalPnl),
    returnOnStartingPct: startingBalance > 0
      ? round2((totalPnl / startingBalance) * 100)
      : null,
    profitFactor: grossLoss > 0
      ? round2(grossProfit / grossLoss)
      : grossProfit > 0 ? null : null,
    expectancy: closed.length ? round2(totalPnl / closed.length) : null,
    averageWin: wins.length ? round2(grossProfit / wins.length) : null,
    averageLoss: losses.length ? round2(-grossLoss / losses.length) : null,
    bestTradePnl: closed.length ? round2(Math.max(...closed.map((p) => p.pnl))) : null,
    worstTradePnl: closed.length ? round2(Math.min(...closed.map((p) => p.pnl))) : null,
    maxDrawdown: round2(maxDrawdown),
    maxDrawdownPct: startingBalance > 0
      ? round2((maxDrawdown / startingBalance) * 100)
      : null,
    longestWinStreak,
    longestLossStreak,
    currentStreak: { kind: runKind, length: runLength },
    equityCurve,
    bySymbol,
    bySide,
  };
}
