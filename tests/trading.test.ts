import { describe, expect, it } from 'vitest';
import {
  calculatePaperPnl,
  evaluateSignal,
  isValidSymbol,
  normalizeSymbol,
  runSmaBacktest,
} from '../src/lib/trading';

describe('symbol validation', () => {
  it('normalizes and accepts exchange-style symbols', () => {
    expect(normalizeSymbol(' btcusdt ')).toBe('BTCUSDT');
    expect(isValidSymbol('ethusdt')).toBe(true);
  });

  it('rejects symbols that could alter a request path or query', () => {
    expect(isValidSymbol('BTC/USDT')).toBe(false);
    expect(isValidSymbol('BTCUSDT?x=1')).toBe(false);
    expect(isValidSymbol('BTC')).toBe(false);
  });
});

describe('paper PnL', () => {
  it('calculates long and short PnL from the real percentage move', () => {
    expect(calculatePaperPnl('long', 1_000, 100, 110)).toBeCloseTo(100);
    expect(calculatePaperPnl('short', 1_000, 100, 110)).toBeCloseTo(-100);
    expect(calculatePaperPnl('short', 1_000, 100, 90)).toBeCloseTo(100);
  });

  it('returns zero for invalid prices instead of inventing a result', () => {
    expect(calculatePaperPnl('long', 1_000, 0, 110)).toBe(0);
    expect(calculatePaperPnl('long', Number.NaN, 100, 110)).toBe(0);
  });
});

describe('signal evaluation', () => {
  it('is neutral when indicators are unavailable', () => {
    const signal = evaluateSignal(null, null);
    expect(signal.direction).toBe('neutral');
    expect(signal.confidence).toBe(50);
  });

  it('uses indicator agreement for a long signal', () => {
    const signal = evaluateSignal(100, {
      sma20: 105,
      sma50: 100,
      rsi14: 28,
      macd: 2,
      macd_signal: 1,
      bollinger: { upper: 120, lower: 100, mid: 110 },
    });
    expect(signal.direction).toBe('long');
    expect(signal.confidence).toBeGreaterThan(80);
    expect(signal.reasons.length).toBeGreaterThanOrEqual(3);
  });

  it('uses indicator agreement for a short signal', () => {
    const signal = evaluateSignal(100, {
      sma20: 95,
      sma50: 100,
      rsi14: 75,
      macd: 1,
      macd_signal: 2,
    });
    expect(signal.direction).toBe('short');
  });
});

describe('SMA backtest', () => {
  it('reports no trades when there is insufficient history', () => {
    expect(runSmaBacktest([100, 101, 102]).total_trades).toBe(0);
  });

  it('runs deterministically over candle closes and applies fees', () => {
    const closes = [
      ...Array.from({ length: 55 }, () => 100),
      101, 103, 106, 110, 115, 120, 118, 112, 105, 100, 96, 94, 93,
    ];
    const first = runSmaBacktest(closes, { stopLossPct: 20, takeProfitPct: 20 });
    const second = runSmaBacktest(closes, { stopLossPct: 20, takeProfitPct: 20 });
    expect(first).toEqual(second);
    expect(first.total_trades).toBeGreaterThanOrEqual(1);
    expect(first.final_equity).toBeGreaterThan(0);
  });

  it('honours a take-profit exit', () => {
    const closes = [
      ...Array.from({ length: 55 }, () => 100),
      101, 102, 104, 106, 90, 80,
    ];
    const result = runSmaBacktest(closes, { stopLossPct: 50, takeProfitPct: 3 });
    expect(result.total_trades).toBe(1);
    expect(result.total_return_pct).toBeGreaterThan(0);
  });
});
