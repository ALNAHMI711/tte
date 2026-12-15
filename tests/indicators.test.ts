import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CandleChart, createChartGeometry } from '../src/components/CandleChart';
import {
  atrSeries,
  bollingerSeries,
  detectCandlePattern,
  emaSeries,
  macdSeries,
  rsiSeries,
  smaSeries,
  stochasticSeries,
  summarizeCandles,
  vwapSeries,
  type CandleLike,
} from '../src/lib/indicators';
import {
  STRATEGY_PRESETS,
  calculatePositionSize,
  runStrategyBacktest,
  strategySignals,
} from '../src/lib/strategyEngine';
import { evaluateSignal } from '../src/lib/trading';

function candlesFromCloses(closes: number[]): CandleLike[] {
  return closes.map((close, index) => {
    const open = index === 0 ? close : closes[index - 1];
    return {
      open,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close,
      volume: 100 + index,
      opened_at: new Date(Date.UTC(2026, 0, 1, index)).toISOString(),
    };
  });
}

describe('technical indicators', () => {
  it('calculates SMA and EMA with warm-up nulls', () => {
    expect(smaSeries([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
    const ema = emaSeries([1, 2, 3, 4, 5], 3);
    expect(ema[0]).toBeNull();
    expect(ema[2]).toBe(2);
    expect(ema[4]).toBeGreaterThan(3.5);
  });

  it('calculates RSI extremes deterministically', () => {
    const rising = Array.from({ length: 30 }, (_, index) => 100 + index);
    const falling = [...rising].reverse();
    expect(rsiSeries(rising).at(-1)).toBe(100);
    expect(rsiSeries(falling).at(-1)).toBe(0);
  });

  it('produces MACD, Bollinger, ATR, VWAP, and Stochastic values', () => {
    const closes = Array.from({ length: 80 }, (_, index) => 100 + index * 0.5 + Math.sin(index / 4) * 2);
    const candles = candlesFromCloses(closes);
    const macd = macdSeries(closes);
    const bollinger = bollingerSeries(closes);
    expect(macd.macd.at(-1)).not.toBeNull();
    expect(macd.signal.at(-1)).not.toBeNull();
    expect(bollinger.upper.at(-1)!).toBeGreaterThan(bollinger.middle.at(-1)!);
    expect(bollinger.lower.at(-1)!).toBeLessThan(bollinger.middle.at(-1)!);
    expect(atrSeries(candles).at(-1)).toBeGreaterThan(0);
    expect(vwapSeries(candles).at(-1)).toBeGreaterThan(100);
    const stochastic = stochasticSeries(candles);
    expect(stochastic.k.at(-1)).toBeGreaterThanOrEqual(0);
    expect(stochastic.k.at(-1)).toBeLessThanOrEqual(100);
  });

  it('summarizes trend, support/resistance, volume, and patterns', () => {
    const candles = candlesFromCloses(Array.from({ length: 60 }, (_, index) => 100 + index));
    const summary = summarizeCandles(candles);
    expect(summary.trend).toBe('صاعد');
    expect(summary.resistance).toBeGreaterThan(summary.support!);
    expect(summary.volumeRatio).toBeGreaterThan(1);

    const pattern = detectCandlePattern([
      { open: 110, high: 111, low: 99, close: 100, volume: 10 },
      { open: 99, high: 112, low: 98, close: 111, volume: 20 },
    ]);
    expect(pattern?.name).toBe('ابتلاع صاعد');
  });

  it('creates monotonic chart geometry inside the plot', () => {
    const candles = candlesFromCloses([100, 105, 102, 110]);
    const geometry = createChartGeometry(candles, 900, 360);
    expect(geometry.xForIndex(0)).toBeLessThan(geometry.xForIndex(3));
    expect(geometry.yForPrice(110)).toBeLessThan(geometry.yForPrice(100));
    expect(geometry.candleWidth).toBeGreaterThan(0);
  });
});

describe('strategy engine', () => {
  it('ships coherent presets for every strategy kind', () => {
    expect(STRATEGY_PRESETS).toHaveLength(5);
    expect(new Set(STRATEGY_PRESETS.map((preset) => preset.kind)).size).toBe(5);
    for (const preset of STRATEGY_PRESETS) {
      expect(preset.stopLossPct).toBeGreaterThan(0);
      expect(preset.takeProfitPct).toBeGreaterThan(preset.stopLossPct);
    }
  });

  it('generates breakout entries only from prior candles', () => {
    const candles = candlesFromCloses([100, 100, 100, 100, 110]);
    const signals = strategySignals(candles, 'breakout', 3, 2);
    expect(signals.entries[4]).toBe(true);
    expect(signals.entries.slice(0, 4).every((entry) => !entry)).toBe(true);
  });

  it('backtests with fees, slippage, trailing stop, and benchmark metrics', () => {
    const closes = [
      ...Array.from({ length: 55 }, () => 100),
      101, 103, 106, 110, 115, 120, 118, 112, 105, 100, 96, 94, 93, 95, 99, 104,
    ];
    const result = runStrategyBacktest(candlesFromCloses(closes), {
      kind: 'sma_cross',
      fastPeriod: 5,
      slowPeriod: 20,
      stopLossPct: 20,
      takeProfitPct: 30,
      trailingStopPct: 5,
      feePct: 0.1,
      slippagePct: 0.02,
      periodsPerYear: 8760,
    });
    expect(result.total_trades).toBeGreaterThanOrEqual(1);
    expect(result.equity_curve).toHaveLength(closes.length);
    expect(result.buy_hold_return_pct).toBeCloseTo(4, 1);
    expect(result.alpha_pct).toBeCloseTo(result.total_return_pct - result.buy_hold_return_pct, 2);
    expect(result.exposure_pct).toBeGreaterThan(0);
    expect(result.trades[0].entryPrice).toBeGreaterThan(0);
  });

  it('supports RSI and MACD strategy backtests without invented trades on flat data', () => {
    const flat = candlesFromCloses(Array.from({ length: 100 }, () => 100));
    expect(runStrategyBacktest(flat, { kind: 'rsi_reversion' }).total_trades).toBe(0);
    expect(runStrategyBacktest(flat, { kind: 'macd_cross' }).total_return_pct).toBe(0);
  });

  it('sizes positions from stop distance and rejects unsafe risk', () => {
    const sized = calculatePositionSize(10_000, 1, 100, 95);
    expect(sized.errors).toEqual([]);
    expect(sized.riskAmount).toBe(100);
    expect(sized.quantity).toBe(20);
    expect(sized.notional).toBe(2_000);
    expect(calculatePositionSize(10_000, 20, 100, 95).errors.length).toBeGreaterThan(0);
    expect(calculatePositionSize(10_000, 1, 100, 100).errors.length).toBeGreaterThan(0);
  });

  it('uses EMA, Stochastic, and confirming volume in signal reasons', () => {
    const signal = evaluateSignal(110, {
      ema9: 108,
      ema21: 104,
      stochastic_k: 15,
      volume_ratio: 2,
    });
    expect(signal.direction).toBe('long');
    expect(signal.reasons.join(' ')).toContain('EMA 9');
    expect(signal.reasons.join(' ')).toContain('حجم آخر شمعة');
  });
});


describe('candle chart rendering', () => {
  it('renders accessible SVG candles, overlays, and inspection details', () => {
    const candles = candlesFromCloses(Array.from({ length: 60 }, (_, index) => 100 + index));
    const html = renderToStaticMarkup(createElement(CandleChart, {
      candles,
      symbol: 'BTCUSDT',
      timeframe: '1h',
    }));
    expect(html).toContain('<svg');
    expect(html).toContain('role="img"');
    expect(html).toContain('EMA 9');
    expect(html).toContain('SMA 50');
    expect(html).toContain('BTCUSDT');
    expect((html.match(/<rect/g) ?? []).length).toBeGreaterThan(100);
    expect((html.match(/<polyline/g) ?? []).length).toBe(3);
  });
});
