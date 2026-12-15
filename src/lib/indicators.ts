export interface CandleLike {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  opened_at?: string;
}

export type NumericSeries = (number | null)[];

function clean(values: number[]): number[] {
  return values.filter((value) => Number.isFinite(value));
}

export function smaSeries(values: number[], period: number): NumericSeries {
  if (!Number.isInteger(period) || period <= 0) return values.map(() => null);
  const result: NumericSeries = [];
  let sum = 0;
  values.forEach((value, index) => {
    sum += Number.isFinite(value) ? value : 0;
    if (index >= period) sum -= Number.isFinite(values[index - period]) ? values[index - period] : 0;
    result.push(index >= period - 1 ? sum / period : null);
  });
  return result;
}

export function emaSeries(values: number[], period: number): NumericSeries {
  if (!Number.isInteger(period) || period <= 0) return values.map(() => null);
  const multiplier = 2 / (period + 1);
  const result: NumericSeries = [];
  let previous: number | null = null;
  let seedSum = 0;

  values.forEach((value, index) => {
    if (!Number.isFinite(value)) {
      result.push(previous);
      return;
    }
    if (index < period) {
      seedSum += value;
      if (index === period - 1) previous = seedSum / period;
    } else if (previous !== null) {
      previous = (value - previous) * multiplier + previous;
    }
    result.push(previous);
  });
  return result;
}

/** Wilder RSI. Returns null until enough closes exist. */
export function rsiSeries(values: number[], period = 14): NumericSeries {
  const result: NumericSeries = values.map(() => null);
  if (period <= 0 || values.length <= period) return result;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i += 1) {
    const change = values[i] - values[i - 1];
    if (change >= 0) gain += change;
    else loss -= change;
  }
  gain /= period;
  loss /= period;
  result[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);

  for (let i = period + 1; i < values.length; i += 1) {
    const change = values[i] - values[i - 1];
    gain = (gain * (period - 1) + Math.max(change, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-change, 0)) / period;
    result[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return result;
}

export interface MacdSeries {
  macd: NumericSeries;
  signal: NumericSeries;
  histogram: NumericSeries;
}

export function macdSeries(values: number[], fast = 12, slow = 26, signalPeriod = 9): MacdSeries {
  const fastEma = emaSeries(values, fast);
  const slowEma = emaSeries(values, slow);
  const macd: NumericSeries = values.map((_, index) => (
    fastEma[index] !== null && slowEma[index] !== null
      ? (fastEma[index] as number) - (slowEma[index] as number)
      : null
  ));
  const compact = macd.filter((value): value is number => value !== null);
  const compactSignal = emaSeries(compact, signalPeriod);
  const signal: NumericSeries = values.map(() => null);
  const histogram: NumericSeries = values.map(() => null);
  let compactIndex = 0;
  macd.forEach((value, index) => {
    if (value === null) return;
    const signalValue = compactSignal[compactIndex];
    signal[index] = signalValue;
    histogram[index] = signalValue === null ? null : value - signalValue;
    compactIndex += 1;
  });
  return { macd, signal, histogram };
}

export interface BollingerSeries {
  upper: NumericSeries;
  middle: NumericSeries;
  lower: NumericSeries;
}

export function bollingerSeries(values: number[], period = 20, deviations = 2): BollingerSeries {
  const middle = smaSeries(values, period);
  const upper: NumericSeries = values.map(() => null);
  const lower: NumericSeries = values.map(() => null);
  values.forEach((_, index) => {
    const mean = middle[index];
    if (mean === null) return;
    const window = values.slice(index - period + 1, index + 1);
    const variance = window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / period;
    const deviation = Math.sqrt(variance) * deviations;
    upper[index] = mean + deviation;
    lower[index] = mean - deviation;
  });
  return { upper, middle, lower };
}

/** Wilder ATR; useful for volatility-aware stop distance, not a prediction. */
export function atrSeries(candles: CandleLike[], period = 14): NumericSeries {
  const result: NumericSeries = candles.map(() => null);
  if (period <= 0 || candles.length <= period) return result;
  const trueRanges = candles.map((candle, index) => {
    if (index === 0) return candle.high - candle.low;
    const previousClose = candles[index - 1].close;
    return Math.max(
      candle.high - candle.low,
      Math.abs(candle.high - previousClose),
      Math.abs(candle.low - previousClose),
    );
  });
  let atr = trueRanges.slice(1, period + 1).reduce((sum, value) => sum + value, 0) / period;
  result[period] = atr;
  for (let i = period + 1; i < candles.length; i += 1) {
    atr = (atr * (period - 1) + trueRanges[i]) / period;
    result[i] = atr;
  }
  return result;
}

export function vwapSeries(candles: CandleLike[]): NumericSeries {
  let cumulativeValue = 0;
  let cumulativeVolume = 0;
  return candles.map((candle) => {
    const typical = (candle.high + candle.low + candle.close) / 3;
    const volume = Math.max(0, candle.volume || 0);
    cumulativeValue += typical * volume;
    cumulativeVolume += volume;
    return cumulativeVolume > 0 ? cumulativeValue / cumulativeVolume : null;
  });
}

export interface StochasticSeries {
  k: NumericSeries;
  d: NumericSeries;
}

export function stochasticSeries(candles: CandleLike[], period = 14, smoothing = 3): StochasticSeries {
  const k: NumericSeries = candles.map((candle, index) => {
    if (index < period - 1) return null;
    const window = candles.slice(index - period + 1, index + 1);
    const highest = Math.max(...window.map((item) => item.high));
    const lowest = Math.min(...window.map((item) => item.low));
    return highest === lowest ? 50 : ((candle.close - lowest) / (highest - lowest)) * 100;
  });
  const compact = k.filter((value): value is number => value !== null);
  const compactD = smaSeries(compact, smoothing);
  const d: NumericSeries = candles.map(() => null);
  let compactIndex = 0;
  k.forEach((value, index) => {
    if (value === null) return;
    d[index] = compactD[compactIndex];
    compactIndex += 1;
  });
  return { k, d };
}

export interface CandleSummary {
  changePct: number | null;
  rangePct: number | null;
  volatilityPct: number | null;
  averageVolume: number | null;
  volumeRatio: number | null;
  support: number | null;
  resistance: number | null;
  trend: 'صاعد' | 'هابط' | 'جانبي' | 'غير كافٍ';
}

export function summarizeCandles(candles: CandleLike[]): CandleSummary {
  const valid = candles.filter((candle) => (
    [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) &&
    candle.close > 0 && candle.high >= candle.low
  ));
  if (valid.length < 2) {
    return {
      changePct: null, rangePct: null, volatilityPct: null, averageVolume: null,
      volumeRatio: null, support: null, resistance: null, trend: 'غير كافٍ',
    };
  }
  const first = valid[0];
  const last = valid[valid.length - 1];
  const returns = valid.slice(1).map((candle, index) => (
    Math.log(candle.close / valid[index].close)
  )).filter(Number.isFinite);
  const meanReturn = returns.reduce((sum, value) => sum + value, 0) / Math.max(1, returns.length);
  const variance = returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) /
    Math.max(1, returns.length);
  const volumes = clean(valid.map((candle) => candle.volume)).filter((value) => value >= 0);
  const averageVolume = volumes.length
    ? volumes.reduce((sum, value) => sum + value, 0) / volumes.length
    : null;
  const recent = valid.slice(-50);
  const closes = valid.map((candle) => candle.close);
  const ema9 = lastValue(emaSeries(closes, 9));
  const ema21 = lastValue(emaSeries(closes, 21));
  const trend = ema9 === null || ema21 === null
    ? 'غير كافٍ'
    : Math.abs(ema9 - ema21) / last.close < 0.001
      ? 'جانبي'
      : ema9 > ema21 ? 'صاعد' : 'هابط';

  return {
    changePct: ((last.close - first.open) / first.open) * 100,
    rangePct: ((Math.max(...recent.map((c) => c.high)) - Math.min(...recent.map((c) => c.low))) / last.close) * 100,
    volatilityPct: Math.sqrt(variance) * 100,
    averageVolume,
    volumeRatio: averageVolume && averageVolume > 0 ? last.volume / averageVolume : null,
    support: Math.min(...recent.map((candle) => candle.low)),
    resistance: Math.max(...recent.map((candle) => candle.high)),
    trend,
  };
}

export interface CandlePattern {
  name: string;
  bias: 'صاعد' | 'هابط' | 'محايد';
  explanation: string;
}

/** Simple last-candle descriptions; patterns are context, never a guarantee. */
export function detectCandlePattern(candles: CandleLike[]): CandlePattern | null {
  if (candles.length === 0) return null;
  const current = candles[candles.length - 1];
  const previous = candles[candles.length - 2];
  const range = current.high - current.low;
  if (range <= 0) return null;
  const body = Math.abs(current.close - current.open);
  const upperWick = current.high - Math.max(current.open, current.close);
  const lowerWick = Math.min(current.open, current.close) - current.low;

  if (previous) {
    const previousBullish = previous.close > previous.open;
    const currentBullish = current.close > current.open;
    if (!previousBullish && currentBullish &&
        current.open <= previous.close && current.close >= previous.open) {
      return { name: 'ابتلاع صاعد', bias: 'صاعد', explanation: 'جسم الشمعة الحالية يبتلع جسم الشمعة الهابطة السابقة.' };
    }
    if (previousBullish && !currentBullish &&
        current.open >= previous.close && current.close <= previous.open) {
      return { name: 'ابتلاع هابط', bias: 'هابط', explanation: 'جسم الشمعة الحالية يبتلع جسم الشمعة الصاعدة السابقة.' };
    }
  }
  if (body / range <= 0.1) {
    return { name: 'دوجي', bias: 'محايد', explanation: 'الافتتاح والإغلاق متقاربان، ما يعكس ترددًا قصير الأجل.' };
  }
  if (lowerWick >= body * 2 && upperWick <= body * 0.5) {
    return { name: 'مطرقة / ذيل سفلي طويل', bias: 'صاعد', explanation: 'رفض السعر مستويات أدنى وأغلق قرب الأعلى.' };
  }
  if (upperWick >= body * 2 && lowerWick <= body * 0.5) {
    return { name: 'نجمة ساقطة / ذيل علوي طويل', bias: 'هابط', explanation: 'رفض السعر مستويات أعلى وأغلق قرب الأدنى.' };
  }
  return {
    name: current.close >= current.open ? 'شمعة صاعدة' : 'شمعة هابطة',
    bias: current.close >= current.open ? 'صاعد' : 'هابط',
    explanation: 'لا يظهر نمط انعكاس بسيط واضح في آخر شمعة.',
  };
}

/** Rate of change (%) over `period` closes. Ported concept from the old
 * chart-indicators branch registry; null until enough closes exist. */
export function rocSeries(values: number[], period = 12): NumericSeries {
  return values.map((value, index) => {
    if (!Number.isInteger(period) || period <= 0 || index < period) return null;
    const base = values[index - period];
    if (!Number.isFinite(value) || !Number.isFinite(base) || base <= 0) return null;
    return ((value - base) / base) * 100;
  });
}

export interface AdxSeries {
  adx: NumericSeries;
  plusDi: NumericSeries;
  minusDi: NumericSeries;
}

/**
 * Wilder ADX with +DI/-DI. ADX measures trend strength (not direction):
 * readings under ~20 usually mean a weak/range-bound trend, over ~25 a
 * stronger trend. Returns nulls until 2*period candles exist.
 */
export function adxSeries(candles: CandleLike[], period = 14): AdxSeries {
  const adx: NumericSeries = candles.map(() => null);
  const plusDi: NumericSeries = candles.map(() => null);
  const minusDi: NumericSeries = candles.map(() => null);
  if (!Number.isInteger(period) || period <= 0 || candles.length < period * 2 + 1) {
    return { adx, plusDi, minusDi };
  }

  const trueRanges: number[] = [];
  const plusDm: number[] = [];
  const minusDm: number[] = [];
  for (let i = 1; i < candles.length; i += 1) {
    const current = candles[i];
    const previous = candles[i - 1];
    trueRanges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    ));
    const upMove = current.high - previous.high;
    const downMove = previous.low - current.low;
    plusDm.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDm.push(downMove > upMove && downMove > 0 ? downMove : 0);
  }

  const wilderSum = (values: number[], endExclusive: number) => {
    let sum = values.slice(0, period).reduce((total, value) => total + value, 0);
    for (let i = period; i < endExclusive; i += 1) {
      sum = sum - sum / period + values[i];
    }
    return sum;
  };

  const dxValues: number[] = [];
  for (let i = period; i < trueRanges.length; i += 1) {
    const smoothedTr = wilderSum(trueRanges, i + 1);
    const smoothedPlus = wilderSum(plusDm, i + 1);
    const smoothedMinus = wilderSum(minusDm, i + 1);
    const candleIndex = i + 1;
    if (smoothedTr <= 0) continue;
    const plus = (smoothedPlus / smoothedTr) * 100;
    const minus = (smoothedMinus / smoothedTr) * 100;
    plusDi[candleIndex] = plus;
    minusDi[candleIndex] = minus;
    const denominator = plus + minus;
    dxValues.push(denominator === 0 ? 0 : (Math.abs(plus - minus) / denominator) * 100);
    if (dxValues.length >= period) {
      const window = dxValues.slice(-period);
      adx[candleIndex] = window.reduce((total, value) => total + value, 0) / period;
    }
  }
  return { adx, plusDi, minusDi };
}

export function lastValue(series: NumericSeries): number | null {
  for (let i = series.length - 1; i >= 0; i -= 1) {
    if (series[i] !== null && Number.isFinite(series[i])) return series[i];
  }
  return null;
}
