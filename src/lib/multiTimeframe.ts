import {
  adxSeries,
  emaSeries,
  lastValue,
  rocSeries,
  rsiSeries,
  summarizeCandles,
  type CandleLike,
} from './indicators';

/**
 * Descriptive multi-timeframe context. The last candle of a live feed is
 * usually still forming, so summaries use closed candles only (all but the
 * final one) when enough history exists. Alignment counts describe how the
 * sampled timeframes currently lean; they are not a trade signal.
 */

export interface TimeframeSummary {
  timeframe: string;
  candlesUsed: number;
  trend: 'صاعد' | 'هابط' | 'جانبي' | 'غير كافٍ';
  close: number | null;
  emaDistancePct: number | null;
  rsi14: number | null;
  adx14: number | null;
  roc12: number | null;
  support: number | null;
  resistance: number | null;
  changePct: number | null;
}

export function summarizeTimeframe(timeframe: string, candles: CandleLike[]): TimeframeSummary {
  const closed = candles.length > 30 ? candles.slice(0, -1) : candles;
  const summary = summarizeCandles(closed);
  const closes = closed.map((candle) => candle.close);
  const ema9 = lastValue(emaSeries(closes, 9));
  const ema21 = lastValue(emaSeries(closes, 21));
  const close = closes.length ? closes[closes.length - 1] : null;
  return {
    timeframe,
    candlesUsed: closed.length,
    trend: summary.trend,
    close,
    emaDistancePct: ema9 !== null && ema21 !== null && close
      ? ((ema9 - ema21) / close) * 100
      : null,
    rsi14: lastValue(rsiSeries(closes, 14)),
    adx14: lastValue(adxSeries(closed, 14).adx),
    roc12: lastValue(rocSeries(closes, 12)),
    support: summary.support,
    resistance: summary.resistance,
    changePct: summary.changePct,
  };
}

export interface TimeframeAlignment {
  up: number;
  down: number;
  sideways: number;
  insufficient: number;
  /** Arabic descriptive label, never a recommendation. */
  label: string;
}

export function timeframeAlignment(rows: TimeframeSummary[]): TimeframeAlignment {
  const up = rows.filter((row) => row.trend === 'صاعد').length;
  const down = rows.filter((row) => row.trend === 'هابط').length;
  const sideways = rows.filter((row) => row.trend === 'جانبي').length;
  const insufficient = rows.filter((row) => row.trend === 'غير كافٍ').length;
  const decided = up + down;
  const label = decided === 0
    ? 'لا اتجاه واضح في الأطر المعروضة'
    : up === decided
      ? 'كل الأطر ذات الاتجاه تميل للصعود حاليًا'
      : down === decided
        ? 'كل الأطر ذات الاتجاه تميل للهبوط حاليًا'
        : 'الأطر متعارضة حاليًا';
  return { up, down, sideways, insufficient, label };
}
