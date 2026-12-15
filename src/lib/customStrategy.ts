import {
  adxSeries,
  emaSeries,
  macdSeries,
  rocSeries,
  rsiSeries,
  smaSeries,
  type CandleLike,
  type NumericSeries,
} from './indicators';
import { cciSeries, donchianSeries, superTrendSeries } from './advancedIndicators';
import {
  runBacktestWithSignals,
  type SignalBacktestOptions,
  type StrategyBacktestResult,
} from './strategyEngine';

/**
 * Composable custom strategy rules, evaluated on closed candles only.
 * A config is plain data (no code, no eval): it can be saved in this
 * browser, exported/imported as JSON, and is strictly re-validated on
 * every load because local storage and imported files are user-editable.
 * Backtest results are historical analysis, never a profit promise, and
 * running a custom backtest does not save or activate any strategy.
 */

export const CUSTOM_STRATEGY_STORAGE_KEY = 'tte-custom-strategy-v1';
export const MAX_RULES_PER_SIDE = 8;
export const MAX_IMPORT_CHARS = 20_000;

export type RuleType =
  | 'price_above_sma' | 'price_below_sma'
  | 'price_above_ema' | 'price_below_ema'
  | 'sma_cross_up' | 'sma_cross_down'
  | 'ema_cross_up' | 'ema_cross_down'
  | 'rsi_above' | 'rsi_below' | 'rsi_cross_up' | 'rsi_cross_down'
  | 'macd_cross_up' | 'macd_cross_down'
  | 'adx_above' | 'volume_ratio_above'
  | 'roc_above' | 'roc_below'
  | 'cci_above' | 'cci_below'
  | 'donchian_breakout' | 'donchian_breakdown'
  | 'supertrend_up' | 'supertrend_down';

export interface StrategyRule {
  type: RuleType;
  /** Main indicator period (2..200). */
  period: number;
  /** Second period for cross rules (slow MA / MACD slow). */
  period2?: number;
  /** Threshold for rsi/adx/roc/cci/volume rules; multiplier for supertrend. */
  threshold?: number;
}

export type RuleLogic = 'all' | 'any';

export interface CustomStrategyConfig {
  version: 1;
  name: string;
  entryLogic: RuleLogic;
  exitLogic: RuleLogic;
  entryRules: StrategyRule[];
  exitRules: StrategyRule[];
  stopLossPct: number;
  takeProfitPct: number;
  trailingStopPct: number;
}

export const RULE_LABELS: Record<RuleType, string> = {
  price_above_sma: 'الإغلاق فوق SMA',
  price_below_sma: 'الإغلاق تحت SMA',
  price_above_ema: 'الإغلاق فوق EMA',
  price_below_ema: 'الإغلاق تحت EMA',
  sma_cross_up: 'تقاطع SMA سريع فوق بطيء',
  sma_cross_down: 'تقاطع SMA سريع تحت بطيء',
  ema_cross_up: 'تقاطع EMA سريع فوق بطيء',
  ema_cross_down: 'تقاطع EMA سريع تحت بطيء',
  rsi_above: 'RSI فوق حد',
  rsi_below: 'RSI تحت حد',
  rsi_cross_up: 'عبور RSI فوق حد',
  rsi_cross_down: 'عبور RSI تحت حد',
  macd_cross_up: 'عبور MACD فوق الإشارة',
  macd_cross_down: 'عبور MACD تحت الإشارة',
  adx_above: 'ADX فوق حد (قوة اتجاه)',
  volume_ratio_above: 'حجم أعلى من متوسطه ×',
  roc_above: 'ROC فوق حد %',
  roc_below: 'ROC تحت حد %',
  cci_above: 'CCI فوق حد',
  cci_below: 'CCI تحت حد',
  donchian_breakout: 'اختراق قناة دونشيان العليا',
  donchian_breakdown: 'كسر قناة دونشيان السفلى',
  supertrend_up: 'نظام Supertrend صاعد',
  supertrend_down: 'نظام Supertrend هابط',
};

const RULE_TYPES = Object.keys(RULE_LABELS) as RuleType[];
export function ruleNeedsPeriod2(type: RuleType): boolean {
  return CROSS_TYPES.includes(type);
}

export function ruleNeedsThreshold(type: RuleType): boolean {
  return type in THRESHOLD_RANGES;
}

const CROSS_TYPES: RuleType[] = [
  'sma_cross_up', 'sma_cross_down', 'ema_cross_up', 'ema_cross_down',
  'macd_cross_up', 'macd_cross_down',
];
const THRESHOLD_RANGES: Partial<Record<RuleType, [number, number]>> = {
  rsi_above: [0, 100], rsi_below: [0, 100],
  rsi_cross_up: [0, 100], rsi_cross_down: [0, 100],
  adx_above: [0, 100],
  volume_ratio_above: [0, 20],
  roc_above: [-100, 100], roc_below: [-100, 100],
  cci_above: [-300, 300], cci_below: [-300, 300],
  supertrend_up: [0.5, 10], supertrend_down: [0.5, 10],
};

export function defaultRule(type: RuleType = 'ema_cross_up'): StrategyRule {
  const rule: StrategyRule = { type, period: 9 };
  if (CROSS_TYPES.includes(type)) rule.period2 = type.startsWith('macd') ? 26 : 21;
  if (type.startsWith('macd')) rule.period = 12;
  if (type.startsWith('rsi')) { rule.period = 14; rule.threshold = 30; }
  if (type === 'adx_above') { rule.period = 14; rule.threshold = 25; }
  if (type === 'volume_ratio_above') { rule.period = 20; rule.threshold = 1.5; }
  if (type.startsWith('roc')) { rule.period = 12; rule.threshold = 0; }
  if (type.startsWith('cci')) { rule.period = 20; rule.threshold = type === 'cci_above' ? 100 : -100; }
  if (type.startsWith('donchian')) rule.period = 20;
  if (type.startsWith('supertrend')) { rule.period = 10; rule.threshold = 3; }
  if (type.includes('_sma') && !CROSS_TYPES.includes(type)) rule.period = 50;
  if (type.includes('_ema') && !CROSS_TYPES.includes(type)) rule.period = 21;
  return rule;
}

export const DEFAULT_CUSTOM_STRATEGY: CustomStrategyConfig = {
  version: 1,
  name: 'استراتيجيتي المخصصة',
  entryLogic: 'all',
  exitLogic: 'any',
  entryRules: [defaultRule('ema_cross_up'), { type: 'rsi_above', period: 14, threshold: 50 }],
  exitRules: [defaultRule('ema_cross_down')],
  stopLossPct: 2,
  takeProfitPct: 6,
  trailingStopPct: 1.5,
};

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function parseRule(value: unknown): StrategyRule | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (!RULE_TYPES.includes(raw.type as RuleType)) return null;
  const type = raw.type as RuleType;
  if (!isIntIn(raw.period, 2, 200)) return null;
  const rule: StrategyRule = { type, period: raw.period };
  if (CROSS_TYPES.includes(type)) {
    if (!isIntIn(raw.period2, 2, 300) || raw.period2 <= raw.period) return null;
    rule.period2 = raw.period2;
  }
  const range = THRESHOLD_RANGES[type];
  if (range) {
    if (typeof raw.threshold !== 'number' || !Number.isFinite(raw.threshold) ||
        raw.threshold < range[0] || raw.threshold > range[1]) return null;
    rule.threshold = raw.threshold;
  }
  return rule;
}

function parseRules(value: unknown, min: number): StrategyRule[] | null {
  if (!Array.isArray(value) || value.length < min || value.length > MAX_RULES_PER_SIDE) return null;
  const rules: StrategyRule[] = [];
  for (const item of value) {
    const rule = parseRule(item);
    if (!rule) return null;
    rules.push(rule);
  }
  return rules;
}

function pctIn(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

/** Strict validation; returns null for anything malformed or out of range. */
export function parseCustomStrategy(value: unknown): CustomStrategyConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.version !== 1) return null;
  if (typeof raw.name !== 'string') return null;
  const name = raw.name.trim();
  // eslint-disable-next-line no-control-regex
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) return null;
  if (raw.entryLogic !== 'all' && raw.entryLogic !== 'any') return null;
  if (raw.exitLogic !== 'all' && raw.exitLogic !== 'any') return null;
  const entryRules = parseRules(raw.entryRules, 1);
  const exitRules = parseRules(raw.exitRules, 0);
  if (!entryRules || !exitRules) return null;
  if (!pctIn(raw.stopLossPct) || !pctIn(raw.takeProfitPct) || !pctIn(raw.trailingStopPct)) return null;
  return {
    version: 1,
    name,
    entryLogic: raw.entryLogic,
    exitLogic: raw.exitLogic,
    entryRules,
    exitRules,
    stopLossPct: raw.stopLossPct,
    takeProfitPct: raw.takeProfitPct,
    trailingStopPct: raw.trailingStopPct,
  };
}

export function parseCustomStrategyJson(text: string): CustomStrategyConfig | null {
  if (!text || text.length > MAX_IMPORT_CHARS) return null;
  try {
    return parseCustomStrategy(JSON.parse(text));
  } catch {
    return null;
  }
}

export function loadCustomStrategy(
  storage: Pick<Storage, 'getItem'> | null,
): CustomStrategyConfig {
  try {
    const raw = storage?.getItem(CUSTOM_STRATEGY_STORAGE_KEY);
    return (raw && parseCustomStrategyJson(raw)) || structuredClone(DEFAULT_CUSTOM_STRATEGY);
  } catch {
    return structuredClone(DEFAULT_CUSTOM_STRATEGY);
  }
}

export function saveCustomStrategy(
  storage: Pick<Storage, 'setItem'> | null,
  config: CustomStrategyConfig,
): boolean {
  const clean = parseCustomStrategy(config);
  if (!clean) return false;
  try {
    storage?.setItem(CUSTOM_STRATEGY_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function describeRule(rule: StrategyRule): string {
  const label = RULE_LABELS[rule.type];
  if (CROSS_TYPES.includes(rule.type)) return `${label} (${rule.period}/${rule.period2})`;
  if (rule.type.startsWith('supertrend')) return `${label} (ATR ${rule.period} × ${rule.threshold})`;
  if (rule.threshold !== undefined) return `${label} ${rule.threshold} (فترة ${rule.period})`;
  return `${label} ${rule.period}`;
}

export function describeRules(rules: StrategyRule[], logic: RuleLogic): string {
  if (rules.length === 0) return 'لا قواعد — الخروج بوقف الخسارة/جني الربح فقط.';
  return rules.map(describeRule).join(logic === 'all' ? ' و' : ' أو');
}

function crossed(
  fast: NumericSeries, slow: NumericSeries, index: number, up: boolean,
): boolean {
  if (index === 0) return false;
  const f0 = fast[index - 1]; const s0 = slow[index - 1];
  const f1 = fast[index]; const s1 = slow[index];
  if (f0 === null || s0 === null || f1 === null || s1 === null) return false;
  return up ? f0 <= s0 && f1 > s1 : f0 >= s0 && f1 < s1;
}

/** Boolean series for one rule over closed candles. */
export function ruleSignals(candles: CandleLike[], rule: StrategyRule): boolean[] {
  const closes = candles.map((c) => c.close);
  const out = candles.map(() => false);
  const { type, period } = rule;
  const threshold = rule.threshold ?? 0;

  if (type === 'price_above_sma' || type === 'price_below_sma' ||
      type === 'price_above_ema' || type === 'price_below_ema') {
    const series = type.endsWith('_sma') ? smaSeries(closes, period) : emaSeries(closes, period);
    const above = type.includes('_above_');
    candles.forEach((c, i) => {
      const v = series[i];
      out[i] = v !== null && (above ? c.close > v : c.close < v);
    });
  } else if (type.startsWith('sma_cross') || type.startsWith('ema_cross')) {
    const fn = type.startsWith('sma') ? smaSeries : emaSeries;
    const fast = fn(closes, period);
    const slow = fn(closes, rule.period2 ?? period + 1);
    candles.forEach((_, i) => { out[i] = crossed(fast, slow, i, type.endsWith('_up')); });
  } else if (type.startsWith('rsi_')) {
    const rsi = rsiSeries(closes, period);
    candles.forEach((_, i) => {
      const v = rsi[i];
      if (v === null) return;
      if (type === 'rsi_above') out[i] = v > threshold;
      else if (type === 'rsi_below') out[i] = v < threshold;
      else if (i > 0 && rsi[i - 1] !== null) {
        out[i] = type === 'rsi_cross_up'
          ? (rsi[i - 1] as number) <= threshold && v > threshold
          : (rsi[i - 1] as number) >= threshold && v < threshold;
      }
    });
  } else if (type.startsWith('macd_cross')) {
    const { macd, signal } = macdSeries(closes, period, rule.period2 ?? 26, 9);
    candles.forEach((_, i) => { out[i] = crossed(macd, signal, i, type.endsWith('_up')); });
  } else if (type === 'adx_above') {
    const { adx } = adxSeries(candles, period);
    candles.forEach((_, i) => { out[i] = adx[i] !== null && (adx[i] as number) > threshold; });
  } else if (type === 'volume_ratio_above') {
    candles.forEach((c, i) => {
      if (i < period) return;
      const prior = candles.slice(i - period, i);
      const avg = prior.reduce((sum, x) => sum + (x.volume ?? 0), 0) / period;
      out[i] = avg > 0 && (c.volume ?? 0) > avg * threshold;
    });
  } else if (type.startsWith('roc_')) {
    const roc = rocSeries(closes, period);
    candles.forEach((_, i) => {
      const v = roc[i];
      out[i] = v !== null && (type === 'roc_above' ? v > threshold : v < threshold);
    });
  } else if (type.startsWith('cci_')) {
    const cci = cciSeries(candles, period);
    candles.forEach((_, i) => {
      const v = cci[i];
      out[i] = v !== null && (type === 'cci_above' ? v > threshold : v < threshold);
    });
  } else if (type.startsWith('donchian_')) {
    const channel = donchianSeries(candles, period);
    candles.forEach((c, i) => {
      if (i === 0) return;
      // Compare with the prior candle's channel so the current candle
      // cannot widen its own breakout level (no look-ahead).
      const upper = channel.upper[i - 1];
      const lower = channel.lower[i - 1];
      out[i] = type === 'donchian_breakout'
        ? upper !== null && c.close > upper
        : lower !== null && c.close < lower;
    });
  } else if (type.startsWith('supertrend_')) {
    const { direction } = superTrendSeries(candles, period, threshold || 3);
    const want = type === 'supertrend_up' ? 1 : -1;
    candles.forEach((_, i) => { out[i] = direction[i] === want; });
  }
  return out;
}

function combine(seriesList: boolean[][], logic: RuleLogic, length: number): boolean[] {
  if (seriesList.length === 0) return Array.from({ length }, () => false);
  return Array.from({ length }, (_, i) => (
    logic === 'all'
      ? seriesList.every((s) => s[i])
      : seriesList.some((s) => s[i])
  ));
}

export function customStrategySignals(
  candles: CandleLike[],
  config: CustomStrategyConfig,
): { entries: boolean[]; exits: boolean[] } {
  return {
    entries: combine(config.entryRules.map((r) => ruleSignals(candles, r)), config.entryLogic, candles.length),
    exits: combine(config.exitRules.map((r) => ruleSignals(candles, r)), config.exitLogic, candles.length),
  };
}

export function runCustomBacktest(
  candles: CandleLike[],
  config: CustomStrategyConfig,
  options: Pick<SignalBacktestOptions, 'feePct' | 'slippagePct' | 'periodsPerYear'> = {},
): StrategyBacktestResult {
  const { entries, exits } = customStrategySignals(candles, config);
  return runBacktestWithSignals(candles, entries, exits, {
    ...options,
    stopLossPct: config.stopLossPct || null,
    takeProfitPct: config.takeProfitPct || null,
    trailingStopPct: config.trailingStopPct || null,
  }, 'custom');
}
