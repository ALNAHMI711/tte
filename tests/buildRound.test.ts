import { describe, expect, it, vi } from 'vitest';
import {
  BinanceLiveStream,
  buildStreamUrl,
  klineStreamName,
  parseMiniTicker,
  parseStreamMessage,
  tickerStreamName,
  type LiveStreamStatus,
} from '../src/lib/liveStream';
import {
  compareStrategies,
  sweepParameters,
  walkForward,
} from '../src/lib/backtestAnalytics';
import { analyzePaperPositions } from '../src/lib/paperAnalytics';
import type { CandleLike } from '../src/lib/indicators';
import type { PaperPosition } from '../src/lib/types';

function trendingCandles(count: number, drift = 0.4): CandleLike[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index * drift + Math.sin(index / 6) * 2;
    return {
      open: close - drift / 2,
      high: close + 1,
      low: close - 1,
      close,
      volume: 1000 + index,
    };
  });
}

describe('Binance public live stream parsing', () => {
  it('parses a miniTicker frame and computes 24h change', () => {
    const message = parseStreamMessage(JSON.stringify({
      stream: 'btcusdt@miniTicker',
      data: { e: '24hrMiniTicker', E: 1_700_000_000_000, s: 'BTCUSDT', c: '110', o: '100', h: '112', l: '98', v: '1234' },
    }));
    expect(message?.type).toBe('ticker');
    if (message?.type === 'ticker') {
      expect(message.ticker.price).toBe(110);
      expect(message.ticker.changePct24h).toBe(10);
    }
  });

  it('parses a kline frame with closed flag', () => {
    const message = parseStreamMessage({
      stream: 'ethusdt@kline_1h',
      data: {
        e: 'kline', s: 'ETHUSDT',
        k: { t: 1_700_000_000_000, i: '1h', s: 'ETHUSDT', o: '10', c: '11', h: '12', l: '9', v: '50', x: true },
      },
    });
    expect(message?.type).toBe('kline');
    if (message?.type === 'kline') {
      expect(message.kline.close).toBe(11);
      expect(message.kline.isClosed).toBe(true);
      expect(message.kline.openedAt).toBe(new Date(1_700_000_000_000).toISOString());
    }
  });

  it('rejects malformed, negative and unknown frames', () => {
    expect(parseStreamMessage('not json')).toBeNull();
    expect(parseStreamMessage({ data: { e: 'depthUpdate' } })).toBeNull();
    expect(parseMiniTicker({ s: 'BTCUSDT', c: '-1', o: '100', h: '1', l: '1', v: '1', E: 1 })).toBeNull();
    expect(parseMiniTicker({ s: 'btc usdt', c: '1', o: '1', h: '1', l: '1', v: '1', E: 1 })).toBeNull();
    expect(parseStreamMessage(null)).toBeNull();
  });

  it('builds only validated stream URLs', () => {
    expect(tickerStreamName('BTCUSDT')).toBe('btcusdt@miniTicker');
    expect(tickerStreamName('BTC/USDT')).toBeNull();
    expect(klineStreamName('ETHUSDT', '1h')).toBe('ethusdt@kline_1h');
    expect(klineStreamName('ETHUSDT', '3d')).toBeNull();
    expect(buildStreamUrl(['btcusdt@miniTicker', 'ethusdt@kline_1h']))
      .toBe('wss://stream.binance.com:9443/stream?streams=btcusdt@miniTicker/ethusdt@kline_1h');
    expect(buildStreamUrl(['evil@miniTicker'])).toBeNull();
    expect(buildStreamUrl([])).toBeNull();
  });

  it('reconnects with backoff after close and stops cleanly', () => {
    vi.useFakeTimers();
    try {
      const sockets: Array<{
        readyState: number;
        onopen: (() => void) | null;
        onmessage: ((event: { data: unknown }) => void) | null;
        onerror: (() => void) | null;
        onclose: (() => void) | null;
        close: () => void;
      }> = [];
      const statuses: LiveStreamStatus[] = [];
      const stream = new BinanceLiveStream({
        streams: ['btcusdt@miniTicker'],
        onMessage: () => undefined,
        onStatus: (status) => statuses.push(status),
        random: () => 0,
        webSocketFactory: () => {
          const socket = {
            readyState: 0,
            onopen: null as (() => void) | null,
            onmessage: null as ((event: { data: unknown }) => void) | null,
            onerror: null as (() => void) | null,
            onclose: null as (() => void) | null,
            close: vi.fn(),
          };
          sockets.push(socket);
          return socket;
        },
      });
      stream.start();
      expect(sockets).toHaveLength(1);
      sockets[0].readyState = 1;
      sockets[0].onopen?.();
      expect(statuses).toContain('open');

      sockets[0].onclose?.();
      expect(statuses).toContain('reconnecting');
      vi.advanceTimersByTime(1_000);
      expect(sockets).toHaveLength(2);

      stream.stop();
      sockets[1].onclose?.();
      vi.advanceTimersByTime(60_000);
      expect(sockets).toHaveLength(2);
      expect(statuses[statuses.length - 1]).toBe('closed');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('backtest analytics', () => {
  const candles = trendingCandles(400);

  it('compares all nine presets on identical data, sorted by return', () => {
    const rows = compareStrategies(candles, { feePct: 0.1, slippagePct: 0.02 });
    expect(rows).toHaveLength(9);
    for (let index = 1; index < rows.length; index += 1) {
      expect(rows[index - 1].totalReturnPct).toBeGreaterThanOrEqual(rows[index].totalReturnPct);
    }
    expect(rows.every((row) => Number.isFinite(row.totalReturnPct))).toBe(true);
  });

  it('sweeps parameters, skipping invalid cross combinations', () => {
    const rows = sweepParameters(candles, 'sma_cross', [5, 20, 50], [21, 50], { feePct: 0.1 });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.fastPeriod < row.slowPeriod)).toBe(true);
    expect(rows[0].score).toBeGreaterThanOrEqual(rows[rows.length - 1].score);
    expect(rows[0].score).toBeCloseTo(rows[0].totalReturnPct - rows[0].maxDrawdownPct, 1);
  });

  it('walk-forward chooses parameters only from preceding data', () => {
    const result = walkForward(candles, 'ema_cross', [5, 9, 14], [21, 30, 50], { feePct: 0.1 }, 4);
    expect(result).not.toBeNull();
    expect(result?.folds).toHaveLength(3);
    expect(result?.folds[0].trainCandles).toBe(100);
    expect(result?.folds[0].testCandles).toBe(100);
    expect(result?.folds[2].trainCandles).toBe(300);
    expect(Number.isFinite(result?.compoundedReturnPct)).toBe(true);
  });

  it('walk-forward refuses insufficient data', () => {
    expect(walkForward(trendingCandles(60), 'ema_cross', [5], [21], {}, 4)).toBeNull();
  });
});

function paperPosition(partial: Partial<PaperPosition>): PaperPosition {
  return {
    id: Math.random().toString(36).slice(2),
    symbol: 'BTCUSDT',
    side: 'long',
    quantity: 500,
    entry_price: 100,
    current_price: 100,
    pnl: 0,
    status: 'closed',
    opened_at: '2026-12-01T00:00:00.000Z',
    closed_at: '2026-12-02T00:00:00.000Z',
    ...partial,
  };
}

describe('paper analytics', () => {
  it('computes equity curve, drawdown, streaks and breakdowns', () => {
    const positions = [
      paperPosition({ pnl: 100, closed_at: '2026-12-02T00:00:00.000Z' }),
      paperPosition({ pnl: 50, closed_at: '2026-12-03T00:00:00.000Z' }),
      paperPosition({ pnl: -80, symbol: 'ETHUSDT', side: 'short', closed_at: '2026-12-04T00:00:00.000Z' }),
      paperPosition({ pnl: -20, closed_at: '2026-12-05T00:00:00.000Z' }),
      paperPosition({ pnl: 30, closed_at: '2026-12-06T00:00:00.000Z' }),
      paperPosition({ pnl: 999, status: 'open', closed_at: null }),
    ];
    const result = analyzePaperPositions(positions, 100_000);
    expect(result.closedTrades).toBe(5);
    expect(result.wins).toBe(3);
    expect(result.winRatePct).toBe(60);
    expect(result.totalPnl).toBe(80);
    expect(result.profitFactor).toBe(1.8);
    expect(result.expectancy).toBe(16);
    expect(result.maxDrawdown).toBe(100);
    expect(result.longestWinStreak).toBe(2);
    expect(result.longestLossStreak).toBe(2);
    expect(result.currentStreak).toEqual({ kind: 'win', length: 1 });
    expect(result.equityCurve[result.equityCurve.length - 1].equity).toBe(100_080);
    expect(result.bySymbol[0].symbol).toBe('BTCUSDT');
    expect(result.bySide.short.totalPnl).toBe(-80);
  });

  it('handles no closed trades without NaN', () => {
    const result = analyzePaperPositions([], 100_000);
    expect(result.closedTrades).toBe(0);
    expect(result.winRatePct).toBeNull();
    expect(result.profitFactor).toBeNull();
    expect(result.equityCurve).toEqual([]);
    expect(result.currentStreak).toEqual({ kind: 'none', length: 0 });
  });
});
