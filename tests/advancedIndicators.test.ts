import { describe, expect, it } from 'vitest';
import {
  cciSeries,
  detectAdvancedPattern,
  donchianSeries,
  fibonacciLevels,
  ichimokuSeries,
  keltnerSeries,
  obvSeries,
  pivotPoints,
  superTrendSeries,
  williamsRSeries,
} from '../src/lib/advancedIndicators';
import { runStrategyBacktest, strategySignals } from '../src/lib/strategyEngine';
import type { CandleLike } from '../src/lib/indicators';

function candlesFromCloses(closes: number[], volume = 100): CandleLike[] {
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return {
      open,
      high: Math.max(open, close) + 0.5,
      low: Math.min(open, close) - 0.5,
      close,
      volume,
    };
  });
}

const rising = candlesFromCloses(Array.from({ length: 80 }, (_, i) => 100 + i));
const falling = candlesFromCloses(Array.from({ length: 80 }, (_, i) => 180 - i));
const flat = candlesFromCloses(Array.from({ length: 80 }, () => 100));

describe('advanced indicators (trading-signals backed)', () => {
  it('supertrend is bullish in an uptrend and bearish in a downtrend', () => {
    expect(superTrendSeries(rising).direction.at(-1)).toBe(1);
    expect(superTrendSeries(falling).direction.at(-1)).toBe(-1);
    const value = superTrendSeries(rising).value.at(-1);
    expect(value).not.toBeNull();
    expect(value as number).toBeLessThan(rising.at(-1)!.close);
  });

  it('ichimoku cloud sits below price in a sustained uptrend', () => {
    const ichimoku = ichimokuSeries(rising);
    const top = ichimoku.cloudTop.at(-1);
    expect(top).not.toBeNull();
    expect(rising.at(-1)!.close).toBeGreaterThan(top as number);
    expect(ichimoku.conversion.at(-1)).toBeGreaterThan(ichimoku.base.at(-1) as number);
  });

  it('donchian upper/lower bound the recent range', () => {
    const donchian = donchianSeries(rising, 20);
    const expectedUpper = Math.max(...rising.slice(-20).map((c) => c.high));
    const expectedLower = Math.min(...rising.slice(-20).map((c) => c.low));
    expect(donchian.upper.at(-1)).toBeCloseTo(expectedUpper, 6);
    expect(donchian.lower.at(-1)).toBeCloseTo(expectedLower, 6);
    expect(donchian.middle.at(-1)).toBeCloseTo((expectedUpper + expectedLower) / 2, 6);
  });

  it('keltner channels are ordered around the middle', () => {
    const keltner = keltnerSeries(rising);
    expect(keltner.upper.at(-1)).toBeGreaterThan(keltner.middle.at(-1) as number);
    expect(keltner.lower.at(-1)).toBeLessThan(keltner.middle.at(-1) as number);
  });

  it('cci is positive in an uptrend and williams %R stays in [-100, 0]', () => {
    expect(cciSeries(rising).at(-1)).toBeGreaterThan(0);
    const williams = williamsRSeries(rising).filter((v): v is number => v !== null);
    expect(williams.length).toBeGreaterThan(0);
    williams.forEach((value) => {
      expect(value).toBeGreaterThanOrEqual(-100);
      expect(value).toBeLessThanOrEqual(0);
    });
  });

  it('obv accumulates volume with direction', () => {
    const obv = obvSeries(rising);
    expect(obv.at(-1)).toBeGreaterThan(obv[10] as number);
    expect(obvSeries(falling).at(-1)).toBeLessThan(0);
  });

  it('constant or invalid data never leaks NaN', () => {
    const series = [
      ...cciSeries(flat), ...williamsRSeries(flat), ...obvSeries(flat),
      ...superTrendSeries(flat).value, ...ichimokuSeries(flat).spanA,
      ...donchianSeries([]).upper, ...cciSeries([{ open: NaN, high: 1, low: 1, close: 1, volume: 1 }]),
    ];
    series.forEach((value) => {
      expect(value === null || Number.isFinite(value)).toBe(true);
    });
  });
});

describe('pivot points and fibonacci', () => {
  it('computes classic pivots', () => {
    const pivots = pivotPoints({ open: 105, high: 110, low: 100, close: 108, volume: 1 });
    expect(pivots).not.toBeNull();
    expect(pivots!.pivot).toBeCloseTo(106, 6);
    expect(pivots!.r1).toBeCloseTo(112, 6);
    expect(pivots!.s1).toBeCloseTo(102, 6);
    expect(pivots!.r3).toBeGreaterThan(pivots!.r2);
    expect(pivots!.s3).toBeLessThan(pivots!.s2);
    expect(pivotPoints(null)).toBeNull();
  });

  it('computes fibonacci retracement levels', () => {
    const levels = fibonacciLevels(200, 100);
    expect(levels).toHaveLength(7);
    expect(levels[0].price).toBe(200);
    expect(levels.at(-1)!.price).toBe(100);
    expect(levels.find((l) => l.ratio === 0.618)!.price).toBeCloseTo(138.2, 6);
    expect(fibonacciLevels(100, 100)).toEqual([]);
  });
});

describe('advanced candle patterns', () => {
  it('detects morning star and three white soldiers', () => {
    const morningStar: CandleLike[] = [
      { open: 110, high: 111, low: 99, close: 100, volume: 1 },
      { open: 99, high: 100, low: 97, close: 99.5, volume: 1 },
      { open: 100, high: 109, low: 99.5, close: 108, volume: 1 },
    ];
    expect(detectAdvancedPattern(morningStar)?.name).toContain('نجمة الصباح');
    const soldiers = candlesFromCloses([100, 105, 110, 115]);
    expect(detectAdvancedPattern(soldiers)?.name).toContain('جنود');
  });
});

describe('new strategy templates', () => {
  const wave = candlesFromCloses(
    Array.from({ length: 160 }, (_, i) => 100 + Math.sin(i / 9) * 12 + i * 0.08),
  );

  it.each(['supertrend', 'donchian_breakout', 'ichimoku_trend', 'cci_reversion'] as const)(
    '%s produces aligned signals and a finite backtest',
    (kind) => {
      const { entries, exits } = strategySignals(wave, kind, 10, 20);
      expect(entries).toHaveLength(wave.length);
      expect(exits).toHaveLength(wave.length);
      const result = runStrategyBacktest(wave, { kind });
      expect(Number.isFinite(result.total_return_pct)).toBe(true);
      expect(Number.isFinite(result.max_drawdown_pct)).toBe(true);
      expect(result.equity_curve).toHaveLength(wave.length);
    },
  );

  it('supertrend strategy enters when the regime flips bullish', () => {
    const reversal = candlesFromCloses([
      ...Array.from({ length: 60 }, (_, i) => 160 - i),
      ...Array.from({ length: 60 }, (_, i) => 100 + i * 1.5),
    ]);
    const { entries } = strategySignals(reversal, 'supertrend', 10, 3);
    expect(entries.some(Boolean)).toBe(true);
  });
});
