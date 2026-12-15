import { describe, expect, it } from 'vitest';
import {
  parseDrawings,
  serializeDrawings,
  type ChartDrawing,
} from '../src/lib/drawings';
import { adxSeries, lastValue, rocSeries, type CandleLike } from '../src/lib/indicators';
import { evaluatePaperRisk, type PaperRiskInput } from '../src/lib/riskGates';
import { validateRiskLimits } from '../src/lib/trading';

describe('chart drawings (ported from chart-indicators branch)', () => {
  const drawing: ChartDrawing = {
    type: 'trend',
    p1: { index: 2, price: 100 },
    p2: { index: 20, price: 120 },
  };

  it('round-trips valid drawings through serialization', () => {
    expect(parseDrawings(serializeDrawings([drawing]))).toEqual([drawing]);
  });

  it('drops corrupt or hostile persisted entries instead of throwing', () => {
    expect(parseDrawings('not json')).toEqual([]);
    expect(parseDrawings('{"type":"trend"}')).toEqual([]);
    expect(parseDrawings(JSON.stringify([
      drawing,
      { type: 'script', p1: { index: 0, price: 1 }, p2: { index: 1, price: 2 } },
      { type: 'box', p1: { index: 'x', price: 1 }, p2: { index: 1, price: -2 } },
      null,
    ]))).toEqual([drawing]);
  });
});

describe('ADX and ROC (ported from indicator registry)', () => {
  const rising: CandleLike[] = Array.from({ length: 80 }, (_, i) => {
    const close = 100 + i;
    return { open: close - 0.5, high: close + 0.5, low: close - 1, close, volume: 10 };
  });

  it('reports a strong uptrend: high ADX and +DI above -DI', () => {
    const { adx, plusDi, minusDi } = adxSeries(rising, 14);
    expect(lastValue(adx)).toBeGreaterThan(25);
    expect(lastValue(plusDi)).toBeGreaterThan(lastValue(minusDi) ?? 0);
  });

  it('returns nulls with insufficient candles', () => {
    const { adx } = adxSeries(rising.slice(0, 10), 14);
    expect(lastValue(adx)).toBeNull();
  });

  it('computes ROC as percent change over the period', () => {
    const roc = rocSeries([100, 101, 102, 110], 3);
    expect(roc[2]).toBeNull();
    expect(roc[3]).toBeCloseTo(10);
  });
});

const baseInput: PaperRiskInput = {
  symbol: 'BTCUSDT',
  side: 'long',
  notional: 500,
  entryPrice: 100,
  stopLossPrice: 98,
  takeProfitPrice: 106,
  accountBalance: 100000,
  accountEquity: 100000,
  openPositions: [],
  closedPositions: [],
  killSwitch: false,
  emergencyMode: false,
  limits: {
    max_order_size: 1000,
    max_exposure: 5000,
    max_daily_loss_pct: 3,
    max_weekly_loss_pct: 6,
    max_open_positions: 5,
    max_symbol_exposure_pct: 40,
    risk_per_trade_pct: 1,
    min_reward_risk: 1.5,
  },
  now: new Date('2026-12-15T12:00:00'),
};

describe('paper risk gates (ported from paper-atomic-ledger branch)', () => {
  it('approves a position inside every gate and reports reward:risk', () => {
    const decision = evaluatePaperRisk(baseInput);
    expect(decision.approved).toBe(true);
    expect(decision.plannedRisk).toBeCloseTo(10);
    expect(decision.rewardRisk).toBeCloseTo(3);
  });

  it('rejects when the kill switch is on', () => {
    expect(evaluatePaperRisk({ ...baseInput, killSwitch: true }).approved).toBe(false);
  });

  it('rejects at the maximum open positions', () => {
    const open = Array.from({ length: 5 }, (_, i) => ({
      symbol: `SYM${i}USDT`,
      side: 'long' as const,
      quantity: 100,
      entry_price: 100,
      current_price: 100,
    }));
    const decision = evaluatePaperRisk({ ...baseInput, openPositions: open });
    expect(decision.approved).toBe(false);
    expect(decision.reasons.join(' ')).toContain('أقصى عدد صفقات');
  });

  it('fails closed when an open position cannot be valued', () => {
    const decision = evaluatePaperRisk({
      ...baseInput,
      openPositions: [{
        symbol: 'ETHUSDT', side: 'long', quantity: 100,
        entry_price: 100, current_price: null,
      }],
    });
    expect(decision.approved).toBe(false);
    expect(decision.reasons.join(' ')).toContain('بلا سعر حالي');
  });

  it('rejects per-symbol concentration above the equity cap', () => {
    const decision = evaluatePaperRisk({
      ...baseInput,
      accountEquity: 1000,
      accountBalance: 100000,
      openPositions: [{
        symbol: 'BTCUSDT', side: 'long', quantity: 350,
        entry_price: 100, current_price: 100,
      }],
    });
    expect(decision.approved).toBe(false);
    expect(decision.symbolExposure).toBe(350);
  });

  it('rejects after the daily and weekly loss limits', () => {
    const daily = evaluatePaperRisk({
      ...baseInput,
      closedPositions: [{ pnl: -3000, closed_at: '2026-12-15T08:00:00' }],
    });
    expect(daily.approved).toBe(false);
    expect(daily.reasons.join(' ')).toContain('اليومية');

    const weekly = evaluatePaperRisk({
      ...baseInput,
      closedPositions: [
        { pnl: -3000, closed_at: '2026-12-12T08:00:00' },
        { pnl: -3000, closed_at: '2026-12-13T08:00:00' },
      ],
    });
    expect(weekly.approved).toBe(false);
    expect(weekly.reasons.join(' ')).toContain('الأسبوعية');
  });

  it('rejects weak reward:risk and oversized planned risk', () => {
    const weak = evaluatePaperRisk({ ...baseInput, takeProfitPrice: 102 });
    expect(weak.approved).toBe(false);
    expect(weak.reasons.join(' ')).toContain('العائد مقابل المخاطرة');

    const risky = evaluatePaperRisk({
      ...baseInput,
      accountEquity: 500,
      stopLossPrice: 90,
      takeProfitPrice: 130,
    });
    expect(risky.approved).toBe(false);
    expect(risky.reasons.join(' ')).toContain('الخسارة المخططة');
  });

  it('rejects a stop on the wrong side of entry', () => {
    expect(evaluatePaperRisk({ ...baseInput, stopLossPrice: 101 }).approved).toBe(false);
    expect(evaluatePaperRisk({
      ...baseInput, side: 'short', stopLossPrice: 99, takeProfitPrice: 94,
    }).approved).toBe(false);
  });
});

describe('new risk limit validation', () => {
  const valid = {
    max_order_size: 1000,
    max_exposure: 5000,
    max_daily_loss_pct: 3,
    max_slippage_pct: 0.5,
    max_orders_per_hour: 20,
    circuit_breaker_threshold_pct: 5,
    max_weekly_loss_pct: 6,
    max_open_positions: 5,
    max_symbol_exposure_pct: 40,
    risk_per_trade_pct: 1,
    min_reward_risk: 1.5,
  };

  it('accepts the consolidated defaults', () => {
    expect(validateRiskLimits(valid)).toEqual([]);
  });

  it('rejects inconsistent or unsafe consolidated limits', () => {
    const errors = validateRiskLimits({
      ...valid,
      max_weekly_loss_pct: 2,
      max_open_positions: 2.5,
      max_symbol_exposure_pct: 101,
      risk_per_trade_pct: 11,
      min_reward_risk: 0,
    });
    expect(errors.length).toBeGreaterThanOrEqual(5);
  });
});
