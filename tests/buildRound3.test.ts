import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUSTOM_STRATEGY,
  customStrategySignals,
  describeRules,
  parseCustomStrategy,
  parseCustomStrategyJson,
  ruleSignals,
  runCustomBacktest,
} from '../src/lib/customStrategy';
import {
  applyWatchOrder,
  createLocalAlert,
  evaluateLocalAlerts,
  moveWatchSymbol,
  parseLocalAlerts,
  parseWatchOrder,
} from '../src/lib/localMarketPrefs';
import type { CandleLike } from '../src/lib/indicators';

function candlesFromCloses(closes: number[], volumes?: number[]): CandleLike[] {
  return closes.map((close, i) => ({
    open: close,
    high: close * 1.01,
    low: close * 0.99,
    close,
    volume: volumes?.[i] ?? 100,
  }));
}

const wave = candlesFromCloses(
  Array.from({ length: 160 }, (_, i) => 100 + Math.sin(i / 9) * 12 + i * 0.05),
);

describe('custom strategy config validation', () => {
  it('accepts the default config and round-trips JSON', () => {
    const parsed = parseCustomStrategyJson(JSON.stringify(DEFAULT_CUSTOM_STRATEGY));
    expect(parsed?.name).toBe(DEFAULT_CUSTOM_STRATEGY.name);
    expect(parsed?.entryRules).toHaveLength(2);
  });

  it('rejects malformed, out-of-range and oversized imports', () => {
    expect(parseCustomStrategy(null)).toBeNull();
    expect(parseCustomStrategy({ ...DEFAULT_CUSTOM_STRATEGY, version: 2 })).toBeNull();
    expect(parseCustomStrategy({
      ...DEFAULT_CUSTOM_STRATEGY,
      entryRules: [{ type: 'ema_cross_up', period: 21, period2: 9 }],
    })).toBeNull();
    expect(parseCustomStrategy({
      ...DEFAULT_CUSTOM_STRATEGY,
      entryRules: [{ type: 'rsi_above', period: 14, threshold: 140 }],
    })).toBeNull();
    expect(parseCustomStrategy({
      ...DEFAULT_CUSTOM_STRATEGY,
      entryRules: [{ type: 'eval_code', period: 9 }],
    })).toBeNull();
    expect(parseCustomStrategy({
      ...DEFAULT_CUSTOM_STRATEGY,
      entryRules: Array.from({ length: 9 }, () => ({ type: 'price_above_sma', period: 50 })),
    })).toBeNull();
    expect(parseCustomStrategyJson('x'.repeat(20_001))).toBeNull();
    expect(parseCustomStrategyJson('{not json')).toBeNull();
  });
});

describe('custom strategy signals and backtest', () => {
  it('combines rules with all/any logic', () => {
    const all = customStrategySignals(wave, DEFAULT_CUSTOM_STRATEGY);
    const any = customStrategySignals(wave, { ...DEFAULT_CUSTOM_STRATEGY, entryLogic: 'any' });
    const count = (xs: boolean[]) => xs.filter(Boolean).length;
    expect(count(any.entries)).toBeGreaterThanOrEqual(count(all.entries));
    expect(count(all.exits)).toBeGreaterThan(0);
  });

  it('donchian breakout uses the prior channel (no look-ahead)', () => {
    const closes = [...Array.from({ length: 30 }, () => 100), 130];
    const candles = candlesFromCloses(closes);
    const signals = ruleSignals(candles, { type: 'donchian_breakout', period: 20 });
    expect(signals[29]).toBe(false);
    expect(signals[30]).toBe(true);
  });

  it('volume ratio compares against prior candles only', () => {
    const candles = candlesFromCloses(
      Array.from({ length: 30 }, () => 100),
      [...Array.from({ length: 29 }, () => 100), 400],
    );
    const signals = ruleSignals(candles, { type: 'volume_ratio_above', period: 20, threshold: 2 });
    expect(signals[28]).toBe(false);
    expect(signals[29]).toBe(true);
  });

  it('runs a long-only backtest with fees and reports custom kind', () => {
    const result = runCustomBacktest(wave, DEFAULT_CUSTOM_STRATEGY, {
      feePct: 0.1, slippagePct: 0.02, periodsPerYear: 8760,
    });
    expect(result.strategy_kind).toBe('custom');
    expect(result.equity_curve).toHaveLength(wave.length);
    expect(Number.isFinite(result.total_return_pct)).toBe(true);
    expect(result.max_drawdown_pct).toBeGreaterThanOrEqual(0);
  });

  it('flat data produces no trades and Arabic rule descriptions', () => {
    const flat = candlesFromCloses(Array.from({ length: 80 }, () => 100));
    expect(runCustomBacktest(flat, DEFAULT_CUSTOM_STRATEGY).total_trades).toBe(0);
    expect(describeRules(DEFAULT_CUSTOM_STRATEGY.entryRules, 'all')).toContain('تقاطع EMA');
    expect(describeRules([], 'any')).toContain('وقف الخسارة');
  });
});

describe('browser-local price alerts', () => {
  it('fires once on crossing, not when already past the target', () => {
    const alert = createLocalAlert('BTCUSDT', 'above', 110, 100, 1000, 'a1');
    expect(alert).not.toBeNull();
    const first = evaluateLocalAlerts([alert!], { BTCUSDT: 105 }, 2000);
    expect(first.triggered).toHaveLength(0);
    const second = evaluateLocalAlerts(first.alerts, { BTCUSDT: 111 }, 3000);
    expect(second.triggered).toHaveLength(1);
    expect(second.alerts[0].triggeredAt).toBe(3000);
    const third = evaluateLocalAlerts(second.alerts, { BTCUSDT: 90 }, 4000);
    expect(third.triggered).toHaveLength(0);

    const alreadyPast = createLocalAlert('BTCUSDT', 'above', 110, 120, 1000, 'a2');
    expect(evaluateLocalAlerts([alreadyPast!], { BTCUSDT: 121 }, 2000).triggered).toHaveLength(0);
  });

  it('below alerts cross downward and invalid input is rejected', () => {
    const alert = createLocalAlert('ETHUSDT', 'below', 50, 60, 1000, 'b1');
    expect(evaluateLocalAlerts([alert!], { ETHUSDT: 49 }, 2000).triggered).toHaveLength(1);
    expect(createLocalAlert('bad symbol!', 'above', 10, 5, 1000, 'x')).toBeNull();
    expect(createLocalAlert('BTCUSDT', 'above', -1, 5, 1000, 'x')).toBeNull();
    expect(parseLocalAlerts('[{"id":"x"}]')).toEqual([]);
    expect(parseLocalAlerts('not json')).toEqual([]);
  });
});

describe('custom watchlist order', () => {
  it('applies saved order, keeps new symbols after, and moves one step', () => {
    const items = [{ symbol: 'BTCUSDT' }, { symbol: 'ETHUSDT' }, { symbol: 'SOLUSDT' }];
    expect(applyWatchOrder(items, ['SOLUSDT', 'BTCUSDT']).map((i) => i.symbol))
      .toEqual(['SOLUSDT', 'BTCUSDT', 'ETHUSDT']);
    expect(moveWatchSymbol(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'], 'ETHUSDT', -1))
      .toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
    expect(moveWatchSymbol(['BTCUSDT'], 'BTCUSDT', -1)).toEqual(['BTCUSDT']);
    expect(parseWatchOrder('["BTCUSDT","BTCUSDT","bad!","ETHUSDT"]'))
      .toEqual(['BTCUSDT', 'ETHUSDT']);
  });
});
