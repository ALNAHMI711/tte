import type { CandleLike } from './indicators';
import {
  STRATEGY_PRESETS,
  runStrategyBacktest,
  type StrategyBacktestOptions,
  type StrategyBacktestResult,
  type StrategyKind,
} from './strategyEngine';

/**
 * Higher-level backtest analysis: strategy comparison, parameter sweep and
 * walk-forward validation. Everything runs on the same closed candles with
 * the same fees/slippage so rows are comparable. A sweep winner is NOT a
 * recommendation: picking the best of many parameter sets on one history
 * overfits, which is exactly what the walk-forward section is meant to expose.
 */

export interface StrategyComparisonRow {
  kind: StrategyKind;
  name: string;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  expectancyPct: number;
  sharpeRatio: number | null;
  alphaPct: number;
}

function toRow(kind: StrategyKind, name: string, result: StrategyBacktestResult): StrategyComparisonRow {
  return {
    kind,
    name,
    totalTrades: result.total_trades,
    winRate: result.win_rate,
    profitFactor: result.profit_factor,
    totalReturnPct: result.total_return_pct,
    maxDrawdownPct: result.max_drawdown_pct,
    expectancyPct: result.expectancy_pct,
    sharpeRatio: result.sharpe_ratio,
    alphaPct: result.alpha_pct,
  };
}

/** Runs every preset with its own default periods/stops on identical data. */
export function compareStrategies(
  candles: CandleLike[],
  base: Omit<StrategyBacktestOptions, 'kind' | 'fastPeriod' | 'slowPeriod' |
    'stopLossPct' | 'takeProfitPct' | 'trailingStopPct'> = {},
): StrategyComparisonRow[] {
  return STRATEGY_PRESETS.map((preset) => toRow(
    preset.kind,
    preset.name,
    runStrategyBacktest(candles, {
      ...base,
      kind: preset.kind,
      fastPeriod: preset.fastPeriod,
      slowPeriod: preset.slowPeriod,
      stopLossPct: preset.stopLossPct,
      takeProfitPct: preset.takeProfitPct,
      trailingStopPct: preset.trailingStopPct,
    }),
  )).sort((a, b) => b.totalReturnPct - a.totalReturnPct);
}

export interface SweepRow {
  fastPeriod: number;
  slowPeriod: number;
  totalTrades: number;
  winRate: number;
  totalReturnPct: number;
  maxDrawdownPct: number;
  expectancyPct: number;
  /** Return minus drawdown: a crude robustness score, not a profit promise. */
  score: number;
}

const CROSS_KINDS: StrategyKind[] = ['sma_cross', 'ema_cross', 'macd_cross'];
export const MAX_SWEEP_COMBINATIONS = 100;

/**
 * Grid-searches fast/slow periods for one strategy kind. Combinations are
 * capped, and cross strategies skip fast >= slow. Results are sorted by the
 * robustness score so a high-return/high-drawdown outlier does not win by
 * return alone.
 */
export function sweepParameters(
  candles: CandleLike[],
  kind: StrategyKind,
  fastValues: number[],
  slowValues: number[],
  base: Omit<StrategyBacktestOptions, 'kind' | 'fastPeriod' | 'slowPeriod'> = {},
): SweepRow[] {
  const rows: SweepRow[] = [];
  for (const fastPeriod of fastValues) {
    for (const slowPeriod of slowValues) {
      if (rows.length >= MAX_SWEEP_COMBINATIONS) break;
      if (!Number.isInteger(fastPeriod) || !Number.isInteger(slowPeriod) ||
          fastPeriod < 2 || slowPeriod < 2 || fastPeriod > 500 || slowPeriod > 500) {
        continue;
      }
      if (CROSS_KINDS.includes(kind) && fastPeriod >= slowPeriod) continue;
      const result = runStrategyBacktest(candles, { ...base, kind, fastPeriod, slowPeriod });
      rows.push({
        fastPeriod,
        slowPeriod,
        totalTrades: result.total_trades,
        winRate: result.win_rate,
        totalReturnPct: result.total_return_pct,
        maxDrawdownPct: result.max_drawdown_pct,
        expectancyPct: result.expectancy_pct,
        score: Number((result.total_return_pct - result.max_drawdown_pct).toFixed(2)),
      });
    }
  }
  return rows.sort((a, b) => b.score - a.score);
}

export interface WalkForwardFold {
  fold: number;
  trainCandles: number;
  testCandles: number;
  chosenFast: number;
  chosenSlow: number;
  trainScore: number;
  testReturnPct: number;
  testTrades: number;
  testWinRate: number;
  testMaxDrawdownPct: number;
}

export interface WalkForwardResult {
  folds: WalkForwardFold[];
  /** Compounded out-of-sample return across test folds, in percent. */
  compoundedReturnPct: number;
  positiveFolds: number;
  worstFoldDrawdownPct: number;
  totalTestTrades: number;
}

/**
 * Walk-forward validation: split history into sequential folds; for each
 * fold after the first, choose parameters by sweeping ONLY the preceding
 * data, then measure them on the unseen fold. This is the honest check a
 * plain sweep cannot give. Returns null when there is not enough data.
 */
export function walkForward(
  candles: CandleLike[],
  kind: StrategyKind,
  fastValues: number[],
  slowValues: number[],
  base: Omit<StrategyBacktestOptions, 'kind' | 'fastPeriod' | 'slowPeriod'> = {},
  foldCount = 4,
): WalkForwardResult | null {
  const folds = Math.max(2, Math.min(8, Math.round(foldCount)));
  const foldSize = Math.floor(candles.length / folds);
  if (foldSize < 40) return null;

  const results: WalkForwardFold[] = [];
  let compounded = 1;
  for (let fold = 1; fold < folds; fold += 1) {
    const train = candles.slice(0, fold * foldSize);
    const test = fold === folds - 1
      ? candles.slice(fold * foldSize)
      : candles.slice(fold * foldSize, (fold + 1) * foldSize);
    const sweep = sweepParameters(train, kind, fastValues, slowValues, base);
    const best = sweep[0];
    if (!best) return null;
    const testResult = runStrategyBacktest(test, {
      ...base,
      kind,
      fastPeriod: best.fastPeriod,
      slowPeriod: best.slowPeriod,
    });
    compounded *= 1 + testResult.total_return_pct / 100;
    results.push({
      fold,
      trainCandles: train.length,
      testCandles: test.length,
      chosenFast: best.fastPeriod,
      chosenSlow: best.slowPeriod,
      trainScore: best.score,
      testReturnPct: testResult.total_return_pct,
      testTrades: testResult.total_trades,
      testWinRate: testResult.win_rate,
      testMaxDrawdownPct: testResult.max_drawdown_pct,
    });
  }

  return {
    folds: results,
    compoundedReturnPct: Number(((compounded - 1) * 100).toFixed(2)),
    positiveFolds: results.filter((fold) => fold.testReturnPct > 0).length,
    worstFoldDrawdownPct: results.length
      ? Math.max(...results.map((fold) => fold.testMaxDrawdownPct))
      : 0,
    totalTestTrades: results.reduce((sum, fold) => sum + fold.testTrades, 0),
  };
}
