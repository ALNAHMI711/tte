import type { LiveDepth, LiveTrade } from './liveStream';

/**
 * Descriptive order-book / trade-tape summaries from public Binance data.
 * These describe the visible book at one instant; they are not signals and
 * the book can change or be spoofed between snapshots.
 */

export interface DepthSummary {
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  spreadPct: number;
  bidNotional: number;
  askNotional: number;
  /** (bid - ask) / (bid + ask) over the sampled levels, in [-1, 1]. */
  imbalance: number;
  levelsUsed: number;
}

export function summarizeDepth(depth: LiveDepth, maxLevels = 10): DepthSummary | null {
  const levels = Math.max(1, Math.min(20, Math.floor(maxLevels) || 10));
  const bids = depth.bids.slice(0, levels);
  const asks = depth.asks.slice(0, levels);
  if (bids.length === 0 || asks.length === 0) return null;
  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  if (!(bestBid > 0) || !(bestAsk > bestBid)) return null;
  const bidNotional = bids.reduce((sum, level) => sum + level.price * level.quantity, 0);
  const askNotional = asks.reduce((sum, level) => sum + level.price * level.quantity, 0);
  const total = bidNotional + askNotional;
  if (!(total > 0) || !Number.isFinite(total)) return null;
  const midPrice = (bestBid + bestAsk) / 2;
  return {
    bestBid,
    bestAsk,
    midPrice,
    spreadPct: ((bestAsk - bestBid) / midPrice) * 100,
    bidNotional,
    askNotional,
    imbalance: (bidNotional - askNotional) / total,
    levelsUsed: Math.min(bids.length, asks.length),
  };
}

export interface TapeSummary {
  trades: number;
  buyNotional: number;
  sellNotional: number;
  /** Share of sampled notional initiated by buyers, in [0, 1]. */
  buyShare: number | null;
  vwap: number | null;
  largestNotional: number;
}

export function summarizeTape(trades: LiveTrade[]): TapeSummary {
  const valid = trades.filter((trade) => (
    Number.isFinite(trade.price) && trade.price > 0 &&
    Number.isFinite(trade.quantity) && trade.quantity > 0
  )).slice(-200);
  let buyNotional = 0;
  let sellNotional = 0;
  let quantity = 0;
  let largestNotional = 0;
  for (const trade of valid) {
    const notional = trade.price * trade.quantity;
    if (trade.side === 'buy') buyNotional += notional;
    else sellNotional += notional;
    quantity += trade.quantity;
    largestNotional = Math.max(largestNotional, notional);
  }
  const total = buyNotional + sellNotional;
  return {
    trades: valid.length,
    buyNotional,
    sellNotional,
    buyShare: total > 0 ? buyNotional / total : null,
    vwap: quantity > 0 ? total / quantity : null,
    largestNotional,
  };
}

/** Appends trades newest-last, de-duplicated by aggregate id, hard-capped. */
export function mergeTape(existing: LiveTrade[], incoming: LiveTrade[], cap = 40): LiveTrade[] {
  const limit = Math.max(1, Math.min(200, Math.floor(cap) || 40));
  const seen = new Set(existing.map((trade) => trade.aggregateId));
  const merged = [...existing];
  for (const trade of incoming) {
    if (seen.has(trade.aggregateId)) continue;
    seen.add(trade.aggregateId);
    merged.push(trade);
  }
  merged.sort((a, b) => a.tradeTime - b.tradeTime || a.aggregateId - b.aggregateId);
  return merged.slice(-limit);
}
