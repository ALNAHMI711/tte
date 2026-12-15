export interface IndicatorSnapshot {
  sma20?: number | null;
  sma50?: number | null;
  rsi14?: number | null;
  macd?: number | null;
  macd_signal?: number | null;
  bollinger?: { upper: number; lower: number; mid: number } | null;
  ema9?: number | null;
  ema21?: number | null;
  stochastic_k?: number | null;
  volume_ratio?: number | null;
}

export interface SignalEvaluation {
  direction: 'long' | 'short' | 'neutral';
  confidence: number;
  score: number;
  reasons: string[];
}

export interface BacktestOptions {
  fastPeriod?: number;
  slowPeriod?: number;
  stopLossPct?: number | null;
  takeProfitPct?: number | null;
  feePct?: number;
}

export interface BacktestResult {
  total_trades: number;
  win_rate: number;
  profit_factor: number;
  max_drawdown_pct: number;
  total_return_pct: number;
  final_equity: number;
}

const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

export function normalizeSymbol(value: string): string {
  return value.trim().toUpperCase();
}

export function isValidSymbol(value: string): boolean {
  return SYMBOL_PATTERN.test(normalizeSymbol(value));
}

export function calculatePaperPnl(
  side: 'long' | 'short',
  notionalUsd: number,
  entryPrice: number,
  exitPrice: number,
): number {
  if (![notionalUsd, entryPrice, exitPrice].every(Number.isFinite)) return 0;
  if (notionalUsd <= 0 || entryPrice <= 0 || exitPrice <= 0) return 0;
  const movePct = (exitPrice - entryPrice) / entryPrice;
  return notionalUsd * (side === 'long' ? movePct : -movePct);
}

/**
 * Deterministic, explainable signal scoring from real indicator values.
 * Missing indicators contribute no vote; with no usable data the result is
 * neutral rather than an invented/random direction.
 */
export function evaluateSignal(
  price: number | null | undefined,
  indicators: IndicatorSnapshot | null | undefined,
): SignalEvaluation {
  const reasons: string[] = [];
  let score = 0;
  let votes = 0;

  const addVote = (vote: number, reason: string) => {
    score += vote;
    votes += 1;
    reasons.push(reason);
  };

  if (indicators?.sma20 != null && indicators?.sma50 != null) {
    if (indicators.sma20 > indicators.sma50) {
      addVote(1, 'المتوسط المتحرك 20 أعلى من المتوسط 50، ما يشير إلى اتجاه صاعد.');
    } else if (indicators.sma20 < indicators.sma50) {
      addVote(-1, 'المتوسط المتحرك 20 أدنى من المتوسط 50، ما يشير إلى اتجاه هابط.');
    }
  }

  if (indicators?.rsi14 != null) {
    const rsi = indicators.rsi14;
    if (rsi <= 30) addVote(1, `RSI عند ${rsi.toFixed(1)} في منطقة تشبع بيعي.`);
    else if (rsi >= 70) addVote(-1, `RSI عند ${rsi.toFixed(1)} في منطقة تشبع شرائي.`);
    else if (rsi > 55) addVote(0.5, `RSI عند ${rsi.toFixed(1)} ويميل إلى الزخم الصاعد.`);
    else if (rsi < 45) addVote(-0.5, `RSI عند ${rsi.toFixed(1)} ويميل إلى الزخم الهابط.`);
  }

  if (indicators?.macd != null && indicators?.macd_signal != null) {
    if (indicators.macd > indicators.macd_signal) {
      addVote(1, 'MACD أعلى من خط الإشارة، ما يدعم الزخم الصاعد.');
    } else if (indicators.macd < indicators.macd_signal) {
      addVote(-1, 'MACD أدنى من خط الإشارة، ما يدعم الزخم الهابط.');
    }
  }

  if (price != null && indicators?.bollinger) {
    if (price <= indicators.bollinger.lower) {
      addVote(0.5, 'السعر عند الحد السفلي لنطاق بولينجر أو أدنى منه.');
    } else if (price >= indicators.bollinger.upper) {
      addVote(-0.5, 'السعر عند الحد العلوي لنطاق بولينجر أو أعلى منه.');
    }
  }

  if (indicators?.ema9 != null && indicators?.ema21 != null) {
    if (indicators.ema9 > indicators.ema21) {
      addVote(0.75, 'EMA 9 أعلى من EMA 21، ما يدعم اتجاهًا قصير الأجل صاعدًا.');
    } else if (indicators.ema9 < indicators.ema21) {
      addVote(-0.75, 'EMA 9 أدنى من EMA 21، ما يدعم اتجاهًا قصير الأجل هابطًا.');
    }
  }

  if (indicators?.stochastic_k != null) {
    const stochastic = indicators.stochastic_k;
    if (stochastic <= 20) addVote(0.5, `Stochastic عند ${stochastic.toFixed(1)} قرب منطقة تشبع بيعي.`);
    else if (stochastic >= 80) addVote(-0.5, `Stochastic عند ${stochastic.toFixed(1)} قرب منطقة تشبع شرائي.`);
  }

  if (indicators?.volume_ratio != null && indicators.volume_ratio >= 1.5 && score !== 0) {
    // Volume confirms an existing directional read; it never creates one.
    addVote(Math.sign(score) * 0.25, `حجم آخر شمعة ${indicators.volume_ratio.toFixed(2)}× المتوسط، ما يؤكد قوة الحركة الحالية.`);
  }

  if (votes === 0 || score === 0) {
    return {
      direction: 'neutral',
      confidence: 50,
      score: 0,
      reasons: reasons.length ? reasons : ['لا توجد مؤشرات كافية لتكوين إشارة موثوقة.'],
    };
  }

  const agreement = Math.min(1, Math.abs(score) / votes);
  const confidence = Math.round(55 + agreement * 37);
  return {
    direction: score > 0 ? 'long' : 'short',
    confidence,
    score,
    reasons,
  };
}

function sma(values: number[], endExclusive: number, period: number): number | null {
  if (endExclusive < period) return null;
  let total = 0;
  for (let i = endExclusive - period; i < endExclusive; i += 1) total += values[i];
  return total / period;
}

/**
 * Long-only SMA-crossover backtest over closed candle prices.
 * One unit of starting equity is compounded trade by trade. Fees are charged
 * on entry and exit. Stop-loss/take-profit are evaluated on candle closes,
 * which is intentionally conservative about intra-candle price paths.
 */
export function runSmaBacktest(closes: number[], options: BacktestOptions = {}): BacktestResult {
  const fastPeriod = options.fastPeriod ?? 20;
  const slowPeriod = options.slowPeriod ?? 50;
  const feeRate = (options.feePct ?? 0.1) / 100;
  const stopLossRate = options.stopLossPct == null ? null : Math.abs(options.stopLossPct) / 100;
  const takeProfitRate = options.takeProfitPct == null ? null : Math.abs(options.takeProfitPct) / 100;
  const prices = closes.filter((value) => Number.isFinite(value) && value > 0);

  let equity = 1;
  let peak = 1;
  let maxDrawdown = 0;
  let entryPrice: number | null = null;
  let wins = 0;
  let trades = 0;
  let grossProfit = 0;
  let grossLoss = 0;

  const closeTrade = (exitPrice: number) => {
    if (entryPrice === null) return;
    const grossReturn = exitPrice / entryPrice;
    const netReturn = grossReturn * (1 - feeRate) * (1 - feeRate);
    const pnl = netReturn - 1;
    equity *= netReturn;
    trades += 1;
    if (pnl > 0) {
      wins += 1;
      grossProfit += pnl;
    } else {
      grossLoss += Math.abs(pnl);
    }
    entryPrice = null;
  };

  for (let i = 1; i < prices.length; i += 1) {
    const price = prices[i];

    if (entryPrice !== null) {
      const move = (price - entryPrice) / entryPrice;
      if ((stopLossRate !== null && move <= -stopLossRate) ||
          (takeProfitRate !== null && move >= takeProfitRate)) {
        closeTrade(price);
      }
    }

    const fastNow = sma(prices, i + 1, fastPeriod);
    const slowNow = sma(prices, i + 1, slowPeriod);
    const fastBefore = sma(prices, i, fastPeriod);
    const slowBefore = sma(prices, i, slowPeriod);
    if (fastNow === null || slowNow === null || fastBefore === null || slowBefore === null) {
      continue;
    }

    const crossedUp = fastBefore <= slowBefore && fastNow > slowNow;
    const crossedDown = fastBefore >= slowBefore && fastNow < slowNow;
    if (entryPrice === null && crossedUp) entryPrice = price;
    else if (entryPrice !== null && crossedDown) closeTrade(price);

    const markedEquity = entryPrice === null
      ? equity
      : equity * (price / entryPrice) * (1 - feeRate) * (1 - feeRate);
    peak = Math.max(peak, markedEquity);
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - markedEquity) / peak);
  }

  if (entryPrice !== null && prices.length > 0) closeTrade(prices[prices.length - 1]);
  peak = Math.max(peak, equity);
  if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);

  return {
    total_trades: trades,
    win_rate: trades ? Math.round((wins / trades) * 100) : 0,
    profit_factor: grossLoss > 0
      ? Number((grossProfit / grossLoss).toFixed(2))
      : grossProfit > 0 ? 999 : 0,
    max_drawdown_pct: Number((maxDrawdown * 100).toFixed(1)),
    total_return_pct: Number(((equity - 1) * 100).toFixed(2)),
    final_equity: Number(equity.toFixed(6)),
  };
}

export interface RiskLimitValues {
  max_order_size: number;
  max_exposure: number;
  max_daily_loss_pct: number;
  max_slippage_pct: number;
  max_orders_per_hour: number;
  circuit_breaker_threshold_pct: number;
  max_weekly_loss_pct?: number;
  max_open_positions?: number;
  max_symbol_exposure_pct?: number;
  risk_per_trade_pct?: number;
  min_reward_risk?: number;
}

/**
 * Client-side sanity checks for risk settings. Server-side order checks remain
 * authoritative; these rules stop obviously unsafe/meaningless values (zero,
 * negative, >100% loss thresholds, fractional order counts) before saving.
 */
export function validateRiskLimits(limits: RiskLimitValues): string[] {
  const errors: string[] = [];
  const entries = Object.entries(limits) as [keyof RiskLimitValues, number][];
  if (entries.some(([, value]) => value !== undefined && !Number.isFinite(value))) {
    return ['أدخل قيمًا رقمية صالحة في جميع حدود المخاطر.'];
  }
  if (limits.max_order_size <= 0) errors.push('أقصى حجم للصفقة يجب أن يكون أكبر من صفر.');
  if (limits.max_exposure <= 0) errors.push('أقصى تعرض إجمالي يجب أن يكون أكبر من صفر.');
  if (limits.max_exposure < limits.max_order_size) {
    errors.push('أقصى تعرض يجب أن يكون مساويًا لأقصى حجم صفقة أو أكبر منه.');
  }
  if (limits.max_daily_loss_pct <= 0 || limits.max_daily_loss_pct > 100) {
    errors.push('أقصى خسارة يومية يجب أن تكون أكبر من صفر ولا تتجاوز 100%.');
  }
  if (limits.max_slippage_pct < 0 || limits.max_slippage_pct > 100) {
    errors.push('أقصى Slippage يجب أن يكون بين صفر و100%.');
  }
  if (!Number.isInteger(limits.max_orders_per_hour) ||
      limits.max_orders_per_hour < 1 || limits.max_orders_per_hour > 1000) {
    errors.push('أقصى عدد أوامر في الساعة يجب أن يكون عددًا صحيحًا بين 1 و1000.');
  }
  if (limits.circuit_breaker_threshold_pct <= 0 ||
      limits.circuit_breaker_threshold_pct > 100) {
    errors.push('عتبة قاطع الدائرة يجب أن تكون أكبر من صفر ولا تتجاوز 100%.');
  }
  if (limits.max_weekly_loss_pct !== undefined &&
      (limits.max_weekly_loss_pct <= 0 || limits.max_weekly_loss_pct > 100)) {
    errors.push('أقصى خسارة أسبوعية يجب أن تكون أكبر من صفر ولا تتجاوز 100%.');
  }
  if (limits.max_weekly_loss_pct !== undefined &&
      limits.max_weekly_loss_pct < limits.max_daily_loss_pct) {
    errors.push('حد الخسارة الأسبوعية يجب أن يكون مساويًا لحد الخسارة اليومية أو أكبر منه.');
  }
  if (limits.max_open_positions !== undefined &&
      (!Number.isInteger(limits.max_open_positions) ||
        limits.max_open_positions < 1 || limits.max_open_positions > 100)) {
    errors.push('أقصى عدد صفقات مفتوحة يجب أن يكون عددًا صحيحًا بين 1 و100.');
  }
  if (limits.max_symbol_exposure_pct !== undefined &&
      (limits.max_symbol_exposure_pct <= 0 || limits.max_symbol_exposure_pct > 100)) {
    errors.push('أقصى تعرض لرمز واحد يجب أن يكون أكبر من صفر ولا يتجاوز 100% من صافي القيمة.');
  }
  if (limits.risk_per_trade_pct !== undefined &&
      (limits.risk_per_trade_pct <= 0 || limits.risk_per_trade_pct > 10)) {
    errors.push('مخاطرة الصفقة الواحدة يجب أن تكون أكبر من صفر ولا تتجاوز 10%.');
  }
  if (limits.min_reward_risk !== undefined &&
      (limits.min_reward_risk <= 0 || limits.min_reward_risk > 20)) {
    errors.push('أدنى عائد مقابل مخاطرة يجب أن يكون أكبر من صفر ولا يتجاوز 20.');
  }
  return errors;
}
