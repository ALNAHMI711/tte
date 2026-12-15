import type { PaperPosition } from './types';

/**
 * Descriptive risk view over OPEN Paper Trading positions: exposure,
 * concentration and planned loss/reward at the recorded stop/target.
 * Pure arithmetic over recorded rows — it never opens, closes or sizes
 * a trade, and concentration figures describe the current book only;
 * they are not a prediction or a recommendation.
 */

export interface PaperSymbolExposure {
  symbol: string;
  positions: number;
  /** Gross notional (USD) across long and short rows of this symbol. */
  exposure: number;
  /** Share of gross exposure, 0..100. */
  sharePct: number;
  longExposure: number;
  shortExposure: number;
  unrealizedPnl: number;
}

export interface PaperPortfolioRisk {
  openPositions: number;
  /** Sum of |notional| over open rows. */
  grossExposure: number;
  /** Gross exposure as % of equity; null when equity is not positive. */
  grossExposurePct: number | null;
  longExposure: number;
  shortExposure: number;
  /** Long minus short notional; positive means net long. */
  netExposure: number;
  netExposurePct: number | null;
  unrealizedPnl: number;
  bySymbol: PaperSymbolExposure[];
  largestSymbol: string | null;
  largestSharePct: number | null;
  /**
   * Herfindahl-Hirschman concentration over symbol shares, 0..10000.
   * 10000 = everything in one symbol; lower = more spread out.
   */
  concentrationHhi: number | null;
  /** 1 / sum(share^2): how many equal-sized symbols the book behaves like. */
  effectiveSymbols: number | null;
  /** Open rows with a usable stop-loss price recorded. */
  positionsWithStop: number;
  positionsWithoutStop: number;
  exposureWithoutStop: number;
  /**
   * Planned loss if every recorded stop is hit, from entry price:
   * sum(notional * |entry-stop| / entry) over rows that have a stop.
   * Rows without a stop contribute nothing here, so this is a floor,
   * not a worst case — see exposureWithoutStop.
   */
  plannedLossAtStops: number;
  plannedLossPct: number | null;
  /** Planned gain if every recorded target is hit (rows with a target). */
  plannedGainAtTargets: number;
  positionsWithTarget: number;
  /** plannedGain / plannedLoss when both exist. */
  aggregateRewardRisk: number | null;
  /** Arabic descriptive warnings; empty when nothing stands out. */
  warnings: string[];
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function usablePrice(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

export function analyzePaperPortfolioRisk(
  positions: PaperPosition[],
  equity: number,
): PaperPortfolioRisk {
  const open = positions.filter(
    (p) => p.status === 'open' && Number.isFinite(p.quantity) && p.quantity > 0,
  );
  const equityOk = Number.isFinite(equity) && equity > 0;

  let longExposure = 0;
  let shortExposure = 0;
  let unrealizedPnl = 0;
  let positionsWithStop = 0;
  let exposureWithoutStop = 0;
  let plannedLossAtStops = 0;
  let positionsWithTarget = 0;
  let plannedGainAtTargets = 0;
  const symbolMap = new Map<string, PaperSymbolExposure>();

  for (const p of open) {
    const notional = p.quantity;
    if (p.side === 'long') longExposure += notional;
    else shortExposure += notional;
    if (Number.isFinite(p.pnl)) unrealizedPnl += p.pnl;

    const row = symbolMap.get(p.symbol) ?? {
      symbol: p.symbol, positions: 0, exposure: 0, sharePct: 0,
      longExposure: 0, shortExposure: 0, unrealizedPnl: 0,
    };
    row.positions += 1;
    row.exposure += notional;
    if (p.side === 'long') row.longExposure += notional;
    else row.shortExposure += notional;
    if (Number.isFinite(p.pnl)) row.unrealizedPnl += p.pnl;
    symbolMap.set(p.symbol, row);

    // Planned loss/gain are measured from entry, matching how the risk
    // gates sized the trade; a stop on the wrong side of entry (data
    // error) is ignored rather than counted as negative risk.
    if (usablePrice(p.entry_price) && usablePrice(p.stop_loss_price)) {
      const stopDistance = p.side === 'long'
        ? p.entry_price - p.stop_loss_price
        : p.stop_loss_price - p.entry_price;
      if (stopDistance > 0) {
        positionsWithStop += 1;
        plannedLossAtStops += notional * (stopDistance / p.entry_price);
      } else {
        exposureWithoutStop += notional;
      }
    } else {
      exposureWithoutStop += notional;
    }

    if (usablePrice(p.entry_price) && usablePrice(p.take_profit_price)) {
      const targetDistance = p.side === 'long'
        ? p.take_profit_price - p.entry_price
        : p.entry_price - p.take_profit_price;
      if (targetDistance > 0) {
        positionsWithTarget += 1;
        plannedGainAtTargets += notional * (targetDistance / p.entry_price);
      }
    }
  }

  const grossExposure = longExposure + shortExposure;
  const bySymbol = [...symbolMap.values()]
    .map((row) => ({
      ...row,
      exposure: round2(row.exposure),
      longExposure: round2(row.longExposure),
      shortExposure: round2(row.shortExposure),
      unrealizedPnl: round2(row.unrealizedPnl),
      sharePct: grossExposure > 0 ? round2((row.exposure / grossExposure) * 100) : 0,
    }))
    .sort((a, b) => b.exposure - a.exposure);

  const shares = bySymbol.map((row) => (grossExposure > 0 ? row.exposure / grossExposure : 0));
  const sumSquares = shares.reduce((sum, share) => sum + share * share, 0);
  const largest = bySymbol[0] ?? null;
  const positionsWithoutStop = open.length - positionsWithStop;

  const warnings: string[] = [];
  if (largest && largest.sharePct > 40) {
    warnings.push(
      `تركيز مرتفع: ${largest.symbol} يمثل ${largest.sharePct}% من التعرض المفتوح (حد بوابة المخاطر للرمز الواحد 40% عند الفتح).`,
    );
  }
  if (equityOk && grossExposure > equity) {
    warnings.push('التعرض الإجمالي المفتوح أكبر من صافي قيمة الحساب التجريبي.');
  }
  if (positionsWithoutStop > 0) {
    warnings.push(
      `${positionsWithoutStop} صفقة مفتوحة بلا وقف خسارة مسجل؛ الخسارة المخططة المعروضة لا تشملها.`,
    );
  }
  if (equityOk && plannedLossAtStops / equity > 0.03) {
    warnings.push('الخسارة المخططة عند ضرب كل الوقوف المسجلة تتجاوز 3% من صافي القيمة.');
  }

  return {
    openPositions: open.length,
    grossExposure: round2(grossExposure),
    grossExposurePct: equityOk ? round2((grossExposure / equity) * 100) : null,
    longExposure: round2(longExposure),
    shortExposure: round2(shortExposure),
    netExposure: round2(longExposure - shortExposure),
    netExposurePct: equityOk ? round2(((longExposure - shortExposure) / equity) * 100) : null,
    unrealizedPnl: round2(unrealizedPnl),
    bySymbol,
    largestSymbol: largest?.symbol ?? null,
    largestSharePct: largest ? largest.sharePct : null,
    concentrationHhi: grossExposure > 0 ? Math.round(sumSquares * 10_000) : null,
    effectiveSymbols: sumSquares > 0 ? round2(1 / sumSquares) : null,
    positionsWithStop,
    positionsWithoutStop,
    exposureWithoutStop: round2(exposureWithoutStop),
    plannedLossAtStops: round2(plannedLossAtStops),
    plannedLossPct: equityOk ? round2((plannedLossAtStops / equity) * 100) : null,
    plannedGainAtTargets: round2(plannedGainAtTargets),
    positionsWithTarget,
    aggregateRewardRisk: plannedLossAtStops > 0 && plannedGainAtTargets > 0
      ? round2(plannedGainAtTargets / plannedLossAtStops)
      : null,
    warnings,
  };
}
