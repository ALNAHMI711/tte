/**
 * Deterministic paper-trading risk gates.
 *
 * Concepts ported from the old feat/paper-atomic-ledger branch
 * (trading/risk.py + trading/portfolio_risk.py) and adapted to the current
 * React/Supabase model, where paper_positions.quantity is USD notional at
 * entry. The same rules are enforced again inside the atomic Supabase RPC
 * (see supabase/migrations/20261215000000_paper_atomic_ledger.sql); this
 * client copy exists for immediate, explainable feedback and unit tests.
 * It never approves live trading.
 */

export interface PaperRiskLimits {
  max_order_size: number;
  max_exposure: number;
  max_daily_loss_pct: number;
  max_weekly_loss_pct: number;
  max_open_positions: number;
  /** Max share of account equity exposed to one symbol, percent. */
  max_symbol_exposure_pct: number;
  /** Max planned loss at stop-loss, percent of account equity. */
  risk_per_trade_pct: number;
  /** Minimum reward:risk when both stop and target are supplied. */
  min_reward_risk: number;
}

export interface OpenPaperPositionLike {
  symbol: string;
  side: 'long' | 'short';
  /** USD notional at entry (current schema semantics). */
  quantity: number;
  entry_price: number;
  current_price: number | null;
}

export interface ClosedPaperPositionLike {
  pnl: number;
  closed_at: string | null;
}

export interface PaperRiskInput {
  symbol: string;
  side: 'long' | 'short';
  /** USD notional of the proposed position. */
  notional: number;
  entryPrice: number;
  stopLossPrice?: number | null;
  takeProfitPrice?: number | null;
  accountBalance: number;
  accountEquity: number;
  openPositions: OpenPaperPositionLike[];
  closedPositions: ClosedPaperPositionLike[];
  killSwitch: boolean;
  emergencyMode: boolean;
  limits: PaperRiskLimits;
  now?: Date;
}

export interface PaperRiskDecision {
  approved: boolean;
  /** Arabic, operator-facing rejection reasons. Empty when approved. */
  reasons: string[];
  /** Gross marked exposure of open positions before this order (USD). */
  openExposure: number;
  /** Marked exposure already held in the proposed symbol (USD). */
  symbolExposure: number;
  /** Planned loss at the stop (USD), when a stop was supplied. */
  plannedRisk: number | null;
  rewardRisk: number | null;
}

/** Marked notional of an open position; null when it cannot be valued. */
export function markedExposure(position: OpenPaperPositionLike): number | null {
  if (
    !Number.isFinite(position.quantity) || position.quantity <= 0 ||
    !Number.isFinite(position.entry_price) || position.entry_price <= 0 ||
    position.current_price === null ||
    !Number.isFinite(position.current_price) || position.current_price <= 0
  ) {
    return null;
  }
  return position.quantity * (position.current_price / position.entry_price);
}

function realizedLossSince(
  closed: ClosedPaperPositionLike[],
  sinceMs: number,
): number {
  return closed.reduce((total, position) => {
    if (!position.closed_at || !Number.isFinite(position.pnl)) return total;
    const closedMs = Date.parse(position.closed_at);
    if (!Number.isFinite(closedMs) || closedMs < sinceMs) return total;
    return total + Math.min(0, position.pnl);
  }, 0);
}

export function evaluatePaperRisk(input: PaperRiskInput): PaperRiskDecision {
  const reasons: string[] = [];
  const now = input.now ?? new Date();
  const { limits } = input;

  let openExposure = 0;
  let symbolExposure = 0;
  let unvalued = 0;
  for (const position of input.openPositions) {
    const marked = markedExposure(position);
    if (marked === null) {
      unvalued += 1;
      continue;
    }
    openExposure += marked;
    if (position.symbol === input.symbol) symbolExposure += marked;
  }

  const stop = input.stopLossPrice ?? null;
  const target = input.takeProfitPrice ?? null;
  let plannedRisk: number | null = null;
  let rewardRisk: number | null = null;
  if (stop !== null && Number.isFinite(stop) && stop > 0 && input.entryPrice > 0) {
    plannedRisk = input.notional * Math.abs(input.entryPrice - stop) / input.entryPrice;
    if (target !== null && Number.isFinite(target) && target > 0 && plannedRisk > 0) {
      const plannedReward = input.notional * Math.abs(target - input.entryPrice) / input.entryPrice;
      rewardRisk = plannedReward / plannedRisk;
    }
  }

  if (input.killSwitch || input.emergencyMode) {
    reasons.push('مفتاح الإيقاف أو وضع الطوارئ مفعّل.');
  }
  if (!Number.isFinite(input.notional) || input.notional <= 0) {
    reasons.push('حجم الصفقة يجب أن يكون أكبر من صفر.');
  }
  if (!Number.isFinite(input.entryPrice) || input.entryPrice <= 0) {
    reasons.push('سعر الدخول غير صالح.');
  }
  if (!Number.isFinite(input.accountEquity) || input.accountEquity <= 0) {
    reasons.push('صافي قيمة الحساب التجريبي غير صالح.');
  }
  if (unvalued > 0) {
    // Fail closed: omitting an unvalued position would understate exposure
    // and could bypass the exposure limit (old portfolio_risk rule).
    reasons.push('توجد صفقة مفتوحة بلا سعر حالي صالح؛ حدّث الأسعار قبل فتح صفقة جديدة.');
  }
  if (input.notional > limits.max_order_size) {
    reasons.push(`الحجم يتجاوز أقصى حجم للصفقة (${limits.max_order_size}$).`);
  }
  if (openExposure + input.notional > limits.max_exposure) {
    reasons.push(`التعرض الإجمالي بعد الصفقة سيتجاوز الحد الأقصى (${limits.max_exposure}$).`);
  }
  if (openExposure + input.notional > input.accountBalance) {
    reasons.push('الحجم يتجاوز الرصيد المتاح بعد احتساب الصفقات المفتوحة.');
  }
  if (input.openPositions.length >= limits.max_open_positions) {
    reasons.push(`تم بلوغ أقصى عدد صفقات مفتوحة (${limits.max_open_positions}).`);
  }
  const symbolCap = input.accountEquity * (limits.max_symbol_exposure_pct / 100);
  if (symbolExposure + input.notional > symbolCap) {
    reasons.push(
      `تعرض ${input.symbol} سيتجاوز ${limits.max_symbol_exposure_pct}% من صافي القيمة.`,
    );
  }

  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dailyLoss = Math.abs(realizedLossSince(input.closedPositions, dayStart.getTime()));
  if (dailyLoss >= input.accountEquity * (limits.max_daily_loss_pct / 100)) {
    reasons.push(`تم بلوغ حد الخسارة اليومية (${limits.max_daily_loss_pct}%).`);
  }
  const weeklyLoss = Math.abs(
    realizedLossSince(input.closedPositions, now.getTime() - 7 * 24 * 60 * 60 * 1000),
  );
  if (weeklyLoss >= input.accountEquity * (limits.max_weekly_loss_pct / 100)) {
    reasons.push(`تم بلوغ حد الخسارة الأسبوعية (${limits.max_weekly_loss_pct}%).`);
  }

  if (stop !== null) {
    if (!Number.isFinite(stop) || stop <= 0) {
      reasons.push('سعر وقف الخسارة غير صالح.');
    } else if (input.side === 'long' && stop >= input.entryPrice) {
      reasons.push('وقف خسارة الشراء (Long) يجب أن يكون أدنى من سعر الدخول.');
    } else if (input.side === 'short' && stop <= input.entryPrice) {
      reasons.push('وقف خسارة البيع (Short) يجب أن يكون أعلى من سعر الدخول.');
    } else if (
      plannedRisk !== null &&
      plannedRisk > input.accountEquity * (limits.risk_per_trade_pct / 100)
    ) {
      reasons.push(
        `الخسارة المخططة عند الوقف تتجاوز ${limits.risk_per_trade_pct}% من صافي القيمة.`,
      );
    }
  }
  if (target !== null) {
    if (!Number.isFinite(target) || target <= 0) {
      reasons.push('سعر جني الربح غير صالح.');
    } else if (input.side === 'long' && target <= input.entryPrice) {
      reasons.push('هدف جني ربح الشراء (Long) يجب أن يكون أعلى من سعر الدخول.');
    } else if (input.side === 'short' && target >= input.entryPrice) {
      reasons.push('هدف جني ربح البيع (Short) يجب أن يكون أدنى من سعر الدخول.');
    } else if (rewardRisk !== null && rewardRisk < limits.min_reward_risk) {
      reasons.push(
        `العائد مقابل المخاطرة ${rewardRisk.toFixed(2)} أدنى من الحد الأدنى ${limits.min_reward_risk}.`,
      );
    }
  }

  return {
    approved: reasons.length === 0,
    reasons,
    openExposure,
    symbolExposure,
    plannedRisk,
    rewardRisk,
  };
}
