import {
  atrSeries,
  emaSeries,
  macdSeries,
  rsiSeries,
  smaSeries,
  type CandleLike,
} from './indicators';
import {
  cciSeries,
  donchianSeries,
  ichimokuSeries,
  superTrendSeries,
} from './advancedIndicators';

export type StrategyKind = 'sma_cross' | 'ema_cross' | 'rsi_reversion' | 'breakout' | 'macd_cross'
  | 'supertrend' | 'donchian_breakout' | 'ichimoku_trend' | 'cci_reversion';

export interface StrategyPreset {
  kind: StrategyKind;
  name: string;
  description: string;
  entryRules: string;
  exitRules: string;
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopPct: number;
  fastPeriod: number;
  slowPeriod: number;
}

export const STRATEGY_PRESETS: StrategyPreset[] = [
  {
    kind: 'sma_cross',
    name: 'تقاطع المتوسطات SMA',
    description: 'تتبع اتجاه بسيط: دخول عند تجاوز SMA السريع للبطيء وخروج عند العكس.',
    entryRules: 'تقاطع SMA 20 فوق SMA 50 على شمعة مغلقة.',
    exitRules: 'تقاطع SMA 20 تحت SMA 50 أو وقف الخسارة/جني الربح.',
    stopLossPct: 2, takeProfitPct: 6, trailingStopPct: 1.5, fastPeriod: 20, slowPeriod: 50,
  },
  {
    kind: 'ema_cross',
    name: 'تقاطع EMA السريع',
    description: 'استجابة أسرع للاتجاه باستخدام EMA 9/21، مع ضوضاء أعلى من SMA.',
    entryRules: 'تقاطع EMA 9 فوق EMA 21 على شمعة مغلقة.',
    exitRules: 'تقاطع EMA 9 تحت EMA 21 أو وقف الخسارة/جني الربح.',
    stopLossPct: 1.5, takeProfitPct: 4.5, trailingStopPct: 1, fastPeriod: 9, slowPeriod: 21,
  },
  {
    kind: 'rsi_reversion',
    name: 'ارتداد RSI',
    description: 'شراء ارتداد من تشبع بيعي فقط بعد عودة RSI فوق 30، وخروج قرب التشبع الشرائي.',
    entryRules: 'عبور RSI 14 من 30 أو أقل إلى أعلى من 30.',
    exitRules: 'وصول RSI إلى 65 أو وقف الخسارة/جني الربح.',
    stopLossPct: 2, takeProfitPct: 4, trailingStopPct: 1, fastPeriod: 14, slowPeriod: 30,
  },
  {
    kind: 'breakout',
    name: 'اختراق نطاق 20 شمعة',
    description: 'دخول عند إغلاق فوق أعلى 20 شمعة سابقة، وخروج عند كسر أدنى 10 شموع.',
    entryRules: 'إغلاق فوق أعلى سعر لآخر 20 شمعة مغلقة سابقة.',
    exitRules: 'إغلاق تحت أدنى سعر لآخر 10 شموع أو وقف الخسارة/جني الربح.',
    stopLossPct: 2.5, takeProfitPct: 7.5, trailingStopPct: 2, fastPeriod: 20, slowPeriod: 10,
  },
  {
    kind: 'macd_cross',
    name: 'تقاطع MACD',
    description: 'دخول عند عبور MACD فوق خط الإشارة وخروج عند العبور العكسي.',
    entryRules: 'عبور MACD فوق خط الإشارة على شمعة مغلقة.',
    exitRules: 'عبور MACD تحت خط الإشارة أو وقف الخسارة/جني الربح.',
    stopLossPct: 2, takeProfitPct: 5, trailingStopPct: 1.25, fastPeriod: 12, slowPeriod: 26,
  },
  {
    kind: 'supertrend',
    name: 'اتجاه Supertrend',
    description: 'تتبع نظام الاتجاه بمؤشر Supertrend (ATR × المضاعف)؛ الفترة السريعة هي فترة ATR والبطيئة هي المضاعف.',
    entryRules: 'انقلاب Supertrend إلى نظام صاعد على شمعة مغلقة.',
    exitRules: 'انقلاب Supertrend إلى نظام هابط أو وقف الخسارة/جني الربح.',
    stopLossPct: 2, takeProfitPct: 6, trailingStopPct: 1.5, fastPeriod: 10, slowPeriod: 3,
  },
  {
    kind: 'donchian_breakout',
    name: 'اختراق دونشيان',
    description: 'دخول عند إغلاق فوق القناة العليا السابقة وخروج عند كسر القناة السفلى الأقصر.',
    entryRules: 'إغلاق فوق أعلى قناة دونشيان للفترة السريعة (قبل الشمعة الحالية).',
    exitRules: 'إغلاق تحت أدنى قناة دونشيان للفترة البطيئة أو وقف الخسارة/جني الربح.',
    stopLossPct: 2.5, takeProfitPct: 7.5, trailingStopPct: 2, fastPeriod: 20, slowPeriod: 10,
  },
  {
    kind: 'ichimoku_trend',
    name: 'اتجاه إيشيموكو',
    description: 'دخول عند إغلاق فوق سحابة إيشيموكو مع خط تحويل فوق خط الأساس.',
    entryRules: 'عبور الإغلاق فوق أعلى السحابة وخط التحويل فوق خط الأساس.',
    exitRules: 'إغلاق تحت أدنى السحابة أو وقف الخسارة/جني الربح.',
    stopLossPct: 2.5, takeProfitPct: 7, trailingStopPct: 2, fastPeriod: 9, slowPeriod: 26,
  },
  {
    kind: 'cci_reversion',
    name: 'ارتداد CCI',
    description: 'شراء عودة CCI من تحت ‎-100‎ إلى فوقها، وخروج عند بلوغ ‎+100‎.',
    entryRules: 'عبور CCI للفترة السريعة من ‎-100‎ أو أقل إلى أعلى منها.',
    exitRules: 'وصول CCI إلى ‎+100‎ أو وقف الخسارة/جني الربح.',
    stopLossPct: 2, takeProfitPct: 4, trailingStopPct: 1, fastPeriod: 20, slowPeriod: 20,
  },
];

export interface StrategyBacktestOptions {
  kind: StrategyKind;
  fastPeriod?: number;
  slowPeriod?: number;
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  trailingStopPct?: number | null;
  feePct?: number;
  slippagePct?: number;
  /** Candles per year, used only to annualize Sharpe when timeframe is known. */
  periodsPerYear?: number;
}

export interface BacktestTrade {
  entryIndex: number;
  exitIndex: number;
  entryPrice: number;
  exitPrice: number;
  returnPct: number;
  reason: 'signal' | 'stop_loss' | 'take_profit' | 'trailing_stop' | 'end_of_data';
}

export interface StrategyBacktestResult {
  strategy_kind: StrategyKind | 'custom';
  total_trades: number;
  win_rate: number;
  profit_factor: number;
  max_drawdown_pct: number;
  total_return_pct: number;
  buy_hold_return_pct: number;
  alpha_pct: number;
  final_equity: number;
  expectancy_pct: number;
  average_win_pct: number;
  average_loss_pct: number;
  exposure_pct: number;
  sharpe_ratio: number | null;
  equity_curve: number[];
  trades: BacktestTrade[];
}

function crossedUp(fast: (number | null)[], slow: (number | null)[], index: number): boolean {
  const f0 = fast[index - 1]; const s0 = slow[index - 1];
  const f1 = fast[index]; const s1 = slow[index];
  return f0 !== null && s0 !== null && f1 !== null && s1 !== null && f0 <= s0 && f1 > s1;
}

function crossedDown(fast: (number | null)[], slow: (number | null)[], index: number): boolean {
  const f0 = fast[index - 1]; const s0 = slow[index - 1];
  const f1 = fast[index]; const s1 = slow[index];
  return f0 !== null && s0 !== null && f1 !== null && s1 !== null && f0 >= s0 && f1 < s1;
}

export function strategySignals(
  candles: CandleLike[],
  kind: StrategyKind,
  fastPeriod: number,
  slowPeriod: number,
): { entries: boolean[]; exits: boolean[] } {
  const closes = candles.map((candle) => candle.close);
  const entries = candles.map(() => false);
  const exits = candles.map(() => false);

  if (kind === 'sma_cross' || kind === 'ema_cross') {
    const series = kind === 'sma_cross' ? smaSeries : emaSeries;
    const fast = series(closes, fastPeriod);
    const slow = series(closes, slowPeriod);
    candles.forEach((_, index) => {
      if (index === 0) return;
      entries[index] = crossedUp(fast, slow, index);
      exits[index] = crossedDown(fast, slow, index);
    });
  } else if (kind === 'rsi_reversion') {
    const rsi = rsiSeries(closes, Math.max(2, fastPeriod));
    candles.forEach((_, index) => {
      if (index === 0) return;
      entries[index] = (rsi[index - 1] ?? 100) <= 30 && (rsi[index] ?? 0) > 30;
      exits[index] = (rsi[index] ?? 0) >= 65;
    });
  } else if (kind === 'breakout') {
    const lookback = Math.max(2, fastPeriod);
    const exitLookback = Math.max(2, slowPeriod);
    candles.forEach((candle, index) => {
      if (index >= lookback) {
        const priorHigh = Math.max(...candles.slice(index - lookback, index).map((item) => item.high));
        entries[index] = candle.close > priorHigh;
      }
      if (index >= exitLookback) {
        const priorLow = Math.min(...candles.slice(index - exitLookback, index).map((item) => item.low));
        exits[index] = candle.close < priorLow;
      }
    });
  } else if (kind === 'supertrend') {
    const { direction } = superTrendSeries(candles, fastPeriod, Math.max(1, slowPeriod));
    candles.forEach((_, index) => {
      if (index === 0) return;
      entries[index] = direction[index - 1] === -1 && direction[index] === 1;
      exits[index] = direction[index - 1] === 1 && direction[index] === -1;
    });
  } else if (kind === 'donchian_breakout') {
    const entryChannel = donchianSeries(candles, fastPeriod);
    const exitChannel = donchianSeries(candles, slowPeriod);
    candles.forEach((candle, index) => {
      if (index === 0) return;
      const priorUpper = entryChannel.upper[index - 1];
      const priorLower = exitChannel.lower[index - 1];
      entries[index] = priorUpper !== null && candle.close > priorUpper;
      exits[index] = priorLower !== null && candle.close < priorLower;
    });
  } else if (kind === 'ichimoku_trend') {
    const ichimoku = ichimokuSeries(candles);
    candles.forEach((candle, index) => {
      if (index === 0) return;
      const top = ichimoku.cloudTop[index];
      const bottom = ichimoku.cloudBottom[index];
      const conversion = ichimoku.conversion[index];
      const base = ichimoku.base[index];
      const priorTop = ichimoku.cloudTop[index - 1];
      entries[index] = top !== null && priorTop !== null && conversion !== null && base !== null &&
        candles[index - 1].close <= priorTop && candle.close > top && conversion > base;
      exits[index] = bottom !== null && candle.close < bottom;
    });
  } else if (kind === 'cci_reversion') {
    const cci = cciSeries(candles, fastPeriod);
    candles.forEach((_, index) => {
      if (index === 0) return;
      entries[index] = (cci[index - 1] ?? 0) <= -100 && (cci[index] ?? -101) > -100;
      exits[index] = (cci[index] ?? 0) >= 100;
    });
  } else {
    const { macd, signal } = macdSeries(closes, fastPeriod, slowPeriod, 9);
    candles.forEach((_, index) => {
      if (index === 0) return;
      entries[index] = crossedUp(macd, signal, index);
      exits[index] = crossedDown(macd, signal, index);
    });
  }
  return { entries, exits };
}

/**
 * Long-only, one-position backtest on closed candles. Signals are evaluated
 * at a candle close and filled at that close plus configured slippage/fees;
 * stop checks also use closes, so intra-candle wick behavior is not invented.
 */
export interface SignalBacktestOptions {
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  trailingStopPct?: number | null;
  feePct?: number;
  slippagePct?: number;
  periodsPerYear?: number;
}

export function runStrategyBacktest(
  inputCandles: CandleLike[],
  options: StrategyBacktestOptions,
): StrategyBacktestResult {
  const preset = STRATEGY_PRESETS.find((item) => item.kind === options.kind);
  const fastPeriod = Math.max(2, Math.round(options.fastPeriod ?? preset?.fastPeriod ?? 20));
  const slowPeriod = Math.max(2, Math.round(options.slowPeriod ?? preset?.slowPeriod ?? 50));
  const candles = validCandles(inputCandles);
  const { entries, exits } = strategySignals(candles, options.kind, fastPeriod, slowPeriod);
  return runBacktestWithSignals(candles, entries, exits, options, options.kind);
}

function validCandles(inputCandles: CandleLike[]): CandleLike[] {
  return inputCandles.filter((candle) => (
    [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite) &&
    candle.close > 0 && candle.high >= candle.low
  ));
}

/**
 * Shared long-only backtest core for preset and custom rule strategies.
 * Entries/exits are boolean series aligned with the (closed) candles.
 */
export function runBacktestWithSignals(
  inputCandles: CandleLike[],
  entries: boolean[],
  exits: boolean[],
  options: SignalBacktestOptions,
  kind: StrategyKind | 'custom' = 'custom',
): StrategyBacktestResult {
  const candles = validCandles(inputCandles);
  const feeRate = Math.max(0, options.feePct ?? 0.1) / 100;
  const slippageRate = Math.max(0, options.slippagePct ?? 0.02) / 100;
  const stopLossRate = options.stopLossPct == null ? null : Math.abs(options.stopLossPct) / 100;
  const takeProfitRate = options.takeProfitPct == null ? null : Math.abs(options.takeProfitPct) / 100;
  const trailingRate = options.trailingStopPct == null ? null : Math.abs(options.trailingStopPct) / 100;

  let equity = 1;
  let peak = 1;
  let maxDrawdown = 0;
  let entryIndex: number | null = null;
  let entryPrice = 0;
  let highestSinceEntry = 0;
  let exposedCandles = 0;
  const trades: BacktestTrade[] = [];
  const equityCurve: number[] = [];

  const closeTrade = (index: number, rawExitPrice: number, reason: BacktestTrade['reason']) => {
    if (entryIndex === null) return;
    const exitPrice = rawExitPrice * (1 - slippageRate);
    const netReturn = (exitPrice / entryPrice) * (1 - feeRate) * (1 - feeRate);
    equity *= netReturn;
    trades.push({
      entryIndex,
      exitIndex: index,
      entryPrice: Number(entryPrice.toFixed(8)),
      exitPrice: Number(exitPrice.toFixed(8)),
      returnPct: Number(((netReturn - 1) * 100).toFixed(4)),
      reason,
    });
    entryIndex = null;
    highestSinceEntry = 0;
  };

  candles.forEach((candle, index) => {
    if (entryIndex !== null) {
      exposedCandles += 1;
      highestSinceEntry = Math.max(highestSinceEntry, candle.close);
      const move = (candle.close - entryPrice) / entryPrice;
      const trailingMove = highestSinceEntry > 0
        ? (candle.close - highestSinceEntry) / highestSinceEntry
        : 0;
      if (stopLossRate !== null && stopLossRate > 0 && move <= -stopLossRate) {
        closeTrade(index, candle.close, 'stop_loss');
      } else if (takeProfitRate !== null && takeProfitRate > 0 && move >= takeProfitRate) {
        closeTrade(index, candle.close, 'take_profit');
      } else if (trailingRate !== null && trailingRate > 0 &&
          highestSinceEntry > entryPrice && trailingMove <= -trailingRate) {
        closeTrade(index, candle.close, 'trailing_stop');
      } else if (exits[index]) {
        closeTrade(index, candle.close, 'signal');
      }
    }

    if (entryIndex === null && entries[index] && index < candles.length - 1) {
      entryIndex = index;
      entryPrice = candle.close * (1 + slippageRate);
      highestSinceEntry = candle.close;
    }

    const markedEquity = entryIndex === null
      ? equity
      : equity * (candle.close / entryPrice) * (1 - feeRate) * (1 - feeRate);
    equityCurve.push(Number(markedEquity.toFixed(6)));
    peak = Math.max(peak, markedEquity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - markedEquity) / peak);
  });

  if (entryIndex !== null && candles.length > 0) {
    closeTrade(candles.length - 1, candles[candles.length - 1].close, 'end_of_data');
    equityCurve[equityCurve.length - 1] = Number(equity.toFixed(6));
  }

  const wins = trades.filter((trade) => trade.returnPct > 0);
  const losses = trades.filter((trade) => trade.returnPct <= 0);
  const grossProfit = wins.reduce((sum, trade) => sum + trade.returnPct, 0);
  const grossLoss = Math.abs(losses.reduce((sum, trade) => sum + trade.returnPct, 0));
  const buyHold = candles.length > 1
    ? ((candles[candles.length - 1].close / candles[0].close) - 1) * 100
    : 0;
  const totalReturn = (equity - 1) * 100;

  let sharpe: number | null = null;
  if (options.periodsPerYear && equityCurve.length > 2) {
    const returns = equityCurve.slice(1).map((value, index) => (
      equityCurve[index] > 0 ? Math.log(value / equityCurve[index]) : 0
    ));
    const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length;
    const deviation = Math.sqrt(variance);
    sharpe = deviation > 0
      ? Number(((mean / deviation) * Math.sqrt(options.periodsPerYear)).toFixed(2))
      : null;
  }

  return {
    strategy_kind: kind,
    total_trades: trades.length,
    win_rate: trades.length ? Math.round((wins.length / trades.length) * 100) : 0,
    profit_factor: grossLoss > 0
      ? Number((grossProfit / grossLoss).toFixed(2))
      : grossProfit > 0 ? 999 : 0,
    max_drawdown_pct: Number((maxDrawdown * 100).toFixed(2)),
    total_return_pct: Number(totalReturn.toFixed(2)),
    buy_hold_return_pct: Number(buyHold.toFixed(2)),
    alpha_pct: Number((totalReturn - buyHold).toFixed(2)),
    final_equity: Number(equity.toFixed(6)),
    expectancy_pct: trades.length
      ? Number((trades.reduce((sum, trade) => sum + trade.returnPct, 0) / trades.length).toFixed(3))
      : 0,
    average_win_pct: wins.length
      ? Number((grossProfit / wins.length).toFixed(3))
      : 0,
    average_loss_pct: losses.length
      ? Number((-grossLoss / losses.length).toFixed(3))
      : 0,
    exposure_pct: candles.length ? Number(((exposedCandles / candles.length) * 100).toFixed(1)) : 0,
    sharpe_ratio: sharpe,
    equity_curve: equityCurve,
    trades,
  };
}

export interface PositionSizeResult {
  riskAmount: number;
  quantity: number;
  notional: number;
  stopDistancePct: number;
  errors: string[];
}

/** Risk-first sizing: quantity is derived from the stop distance, not desire. */
export function calculatePositionSize(
  accountBalance: number,
  riskPct: number,
  entryPrice: number,
  stopPrice: number,
): PositionSizeResult {
  const errors: string[] = [];
  if (![accountBalance, riskPct, entryPrice, stopPrice].every(Number.isFinite)) {
    errors.push('أدخل قيمًا رقمية صالحة لحساب حجم الصفقة.');
  }
  if (accountBalance <= 0) errors.push('رصيد الحساب يجب أن يكون أكبر من صفر.');
  if (riskPct <= 0 || riskPct > 10) errors.push('نسبة المخاطرة يجب أن تكون أكبر من صفر ولا تتجاوز 10% في هذه الحاسبة.');
  if (entryPrice <= 0 || stopPrice <= 0) errors.push('سعر الدخول ووقف الخسارة يجب أن يكونا أكبر من صفر.');
  if (entryPrice === stopPrice) errors.push('وقف الخسارة لا يمكن أن يساوي سعر الدخول.');
  if (errors.length > 0) {
    return { riskAmount: 0, quantity: 0, notional: 0, stopDistancePct: 0, errors };
  }
  const riskAmount = accountBalance * (riskPct / 100);
  const distance = Math.abs(entryPrice - stopPrice);
  const quantity = riskAmount / distance;
  return {
    riskAmount: Number(riskAmount.toFixed(2)),
    quantity: Number(quantity.toFixed(8)),
    notional: Number((quantity * entryPrice).toFixed(2)),
    stopDistancePct: Number(((distance / entryPrice) * 100).toFixed(3)),
    errors: [],
  };
}

export function periodsPerYearForTimeframe(timeframe: string): number | undefined {
  const map: Record<string, number> = {
    '1m': 525_600,
    '5m': 105_120,
    '15m': 35_040,
    '1h': 8_760,
    '4h': 2_190,
    '1d': 365,
  };
  return map[timeframe];
}

export function atrStopSuggestion(candles: CandleLike[], multiplier = 2): number | null {
  const atr = atrSeries(candles, 14)[candles.length - 1];
  const last = candles[candles.length - 1];
  if (!atr || !last) return null;
  return Math.max(0, last.close - atr * multiplier);
}
