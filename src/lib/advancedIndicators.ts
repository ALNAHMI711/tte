import {
  CCI,
  DonchianChannels,
  IchimokuCloud,
  KeltnerChannels,
  OBV,
  SuperTrend,
  WilliamsR,
} from 'trading-signals';
import type { CandleLike, CandlePattern, NumericSeries } from './indicators';

/**
 * Advanced indicators backed by the MIT-licensed, zero-runtime-dependency
 * `trading-signals` package (pinned in package.json). This module is only
 * imported by lazy-loaded sections, so it stays out of the initial bundle.
 * Wrappers sanitize inputs and never leak NaN/Infinity to the UI: invalid
 * or constant data yields nulls instead.
 */

function validCandle(candle: CandleLike): boolean {
  return [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) &&
    candle.high >= candle.low && candle.close > 0;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return value !== null && value !== undefined && Number.isFinite(value) ? value : null;
}

function runSeries<T>(
  candles: CandleLike[],
  create: () => { add: (candle: CandleLike) => T | null },
  pick: (result: T | null) => number | null,
): NumericSeries {
  const indicator = create();
  return candles.map((candle) => {
    if (!validCandle(candle)) return null;
    try {
      return finiteOrNull(pick(indicator.add({
        ...candle,
        volume: Number.isFinite(candle.volume) ? Math.max(0, candle.volume) : 0,
      })));
    } catch {
      return null;
    }
  });
}

export interface SuperTrendSeries {
  value: NumericSeries;
  /** 1 = bullish regime, -1 = bearish regime, null until stable. */
  direction: NumericSeries;
}

export function superTrendSeries(candles: CandleLike[], period = 10, multiplier = 3): SuperTrendSeries {
  const indicator = new SuperTrend({ interval: Math.max(2, Math.round(period)), multiplier });
  const value: NumericSeries = [];
  const direction: NumericSeries = [];
  candles.forEach((candle) => {
    if (!validCandle(candle)) {
      value.push(null);
      direction.push(null);
      return;
    }
    try {
      const result = indicator.add(candle);
      value.push(finiteOrNull(result?.supertrend));
      direction.push(result ? (result.trend === 'BULLISH' ? 1 : -1) : null);
    } catch {
      value.push(null);
      direction.push(null);
    }
  });
  return { value, direction };
}

export interface IchimokuSeries {
  conversion: NumericSeries;
  base: NumericSeries;
  spanA: NumericSeries;
  spanB: NumericSeries;
  cloudTop: NumericSeries;
  cloudBottom: NumericSeries;
}

export function ichimokuSeries(candles: CandleLike[]): IchimokuSeries {
  const indicator = new IchimokuCloud();
  const conversion: NumericSeries = [];
  const base: NumericSeries = [];
  const spanA: NumericSeries = [];
  const spanB: NumericSeries = [];
  const cloudTop: NumericSeries = [];
  const cloudBottom: NumericSeries = [];
  candles.forEach((candle) => {
    if (!validCandle(candle)) {
      conversion.push(null); base.push(null); spanA.push(null);
      spanB.push(null); cloudTop.push(null); cloudBottom.push(null);
      return;
    }
    try {
      const result = indicator.add(candle);
      conversion.push(finiteOrNull(result?.conversion));
      base.push(finiteOrNull(result?.base));
      const a = finiteOrNull(result?.spanA);
      const b = finiteOrNull(result?.spanB);
      spanA.push(a);
      spanB.push(b);
      cloudTop.push(a !== null && b !== null ? Math.max(a, b) : null);
      cloudBottom.push(a !== null && b !== null ? Math.min(a, b) : null);
    } catch {
      conversion.push(null); base.push(null); spanA.push(null);
      spanB.push(null); cloudTop.push(null); cloudBottom.push(null);
    }
  });
  return { conversion, base, spanA, spanB, cloudTop, cloudBottom };
}

export interface ChannelSeries {
  upper: NumericSeries;
  middle: NumericSeries;
  lower: NumericSeries;
}

function channelSeries(
  candles: CandleLike[],
  create: () => { add: (candle: CandleLike) => { upper: number; middle: number; lower: number } | null },
): ChannelSeries {
  const indicator = create();
  const upper: NumericSeries = [];
  const middle: NumericSeries = [];
  const lower: NumericSeries = [];
  candles.forEach((candle) => {
    if (!validCandle(candle)) {
      upper.push(null); middle.push(null); lower.push(null);
      return;
    }
    try {
      const result = indicator.add(candle);
      upper.push(finiteOrNull(result?.upper));
      middle.push(finiteOrNull(result?.middle));
      lower.push(finiteOrNull(result?.lower));
    } catch {
      upper.push(null); middle.push(null); lower.push(null);
    }
  });
  return { upper, middle, lower };
}

export function donchianSeries(candles: CandleLike[], period = 20): ChannelSeries {
  return channelSeries(candles, () => new DonchianChannels(Math.max(2, Math.round(period))));
}

export function keltnerSeries(candles: CandleLike[], period = 20, multiplier = 2): ChannelSeries {
  return channelSeries(candles, () => new KeltnerChannels({
    emaInterval: Math.max(2, Math.round(period)),
    atrInterval: 10,
    multiplier,
  }));
}

export function cciSeries(candles: CandleLike[], period = 20): NumericSeries {
  return runSeries(candles, () => new CCI(Math.max(2, Math.round(period))), (result) => result);
}

export function williamsRSeries(candles: CandleLike[], period = 14): NumericSeries {
  return runSeries(candles, () => new WilliamsR(Math.max(2, Math.round(period))), (result) => result);
}

export function obvSeries(candles: CandleLike[]): NumericSeries {
  return runSeries(candles, () => new OBV(2), (result) => result);
}

export interface PivotLevels {
  pivot: number;
  r1: number;
  r2: number;
  r3: number;
  s1: number;
  s2: number;
  s3: number;
}

/** Classic floor-trader pivot points from one reference candle. */
export function pivotPoints(candle: CandleLike | null | undefined): PivotLevels | null {
  if (!candle || !validCandle(candle)) return null;
  const pivot = (candle.high + candle.low + candle.close) / 3;
  const range = candle.high - candle.low;
  return {
    pivot,
    r1: 2 * pivot - candle.low,
    r2: pivot + range,
    r3: candle.high + 2 * (pivot - candle.low),
    s1: 2 * pivot - candle.high,
    s2: pivot - range,
    s3: candle.low - 2 * (candle.high - pivot),
  };
}

export interface FibonacciLevel {
  ratio: number;
  price: number;
}

/** Fibonacci retracement levels between a swing high and low. */
export function fibonacciLevels(high: number, low: number): FibonacciLevel[] {
  if (!Number.isFinite(high) || !Number.isFinite(low) || high <= low) return [];
  return [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((ratio) => ({
    ratio,
    price: high - (high - low) * ratio,
  }));
}

/**
 * Multi-candle pattern descriptions (context only, never a guarantee).
 * Checked before the simple last-candle patterns in the UI.
 */
export function detectAdvancedPattern(candles: CandleLike[]): CandlePattern | null {
  const valid = candles.filter(validCandle);
  if (valid.length < 2) return null;
  const [a, b, c] = valid.slice(-3);
  const body = (x: CandleLike) => Math.abs(x.close - x.open);
  const range = (x: CandleLike) => Math.max(x.high - x.low, Number.EPSILON);
  const bullish = (x: CandleLike) => x.close > x.open;
  const bearish = (x: CandleLike) => x.close < x.open;

  if (valid.length >= 3 && a && b && c) {
    if (bearish(a) && body(b) <= range(b) * 0.3 && bullish(c) &&
        c.close > (a.open + a.close) / 2) {
      return { name: 'نجمة الصباح', bias: 'صاعد', explanation: 'شمعة هابطة ثم تردد ثم صعود يغلق فوق منتصف الشمعة الأولى.' };
    }
    if (bullish(a) && body(b) <= range(b) * 0.3 && bearish(c) &&
        c.close < (a.open + a.close) / 2) {
      return { name: 'نجمة المساء', bias: 'هابط', explanation: 'شمعة صاعدة ثم تردد ثم هبوط يغلق تحت منتصف الشمعة الأولى.' };
    }
    if ([a, b, c].every(bullish) && b.close > a.close && c.close > b.close &&
        [a, b, c].every((x) => body(x) >= range(x) * 0.6)) {
      return { name: 'ثلاثة جنود بيض', bias: 'صاعد', explanation: 'ثلاث شموع صاعدة قوية بإغلاقات متصاعدة.' };
    }
    if ([a, b, c].every(bearish) && b.close < a.close && c.close < b.close &&
        [a, b, c].every((x) => body(x) >= range(x) * 0.6)) {
      return { name: 'ثلاثة غربان سود', bias: 'هابط', explanation: 'ثلاث شموع هابطة قوية بإغلاقات متنازلة.' };
    }
  }

  const previous = valid[valid.length - 2];
  const current = valid[valid.length - 1];
  if (bearish(previous) && bullish(current) &&
      current.open < previous.low && current.close > (previous.open + previous.close) / 2 &&
      current.close < previous.open) {
    return { name: 'خط الثقب (Piercing)', bias: 'صاعد', explanation: 'افتتاح تحت الأدنى السابق ثم إغلاق فوق منتصف جسمه.' };
  }
  if (bullish(previous) && bearish(current) &&
      current.open > previous.high && current.close < (previous.open + previous.close) / 2 &&
      current.close > previous.open) {
    return { name: 'غطاء السحابة الداكنة', bias: 'هابط', explanation: 'افتتاح فوق الأعلى السابق ثم إغلاق تحت منتصف جسمه.' };
  }
  const previousTop = Math.max(previous.open, previous.close);
  const previousBottom = Math.min(previous.open, previous.close);
  const currentTop = Math.max(current.open, current.close);
  const currentBottom = Math.min(current.open, current.close);
  if (body(previous) >= range(previous) * 0.5 &&
      currentTop <= previousTop && currentBottom >= previousBottom &&
      body(current) <= body(previous) * 0.5) {
    return {
      name: bullish(previous) ? 'هارامي هابط محتمل' : 'هارامي صاعد محتمل',
      bias: bullish(previous) ? 'هابط' : 'صاعد',
      explanation: 'جسم الشمعة الحالية محتوى داخل جسم الشمعة السابقة، ما يشير إلى تباطؤ الزخم.',
    };
  }
  return null;
}
