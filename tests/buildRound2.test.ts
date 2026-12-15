import { describe, expect, it } from 'vitest';
import {
  buildStreamUrl,
  depthStreamName,
  parseAggTrade,
  parseDepthSnapshot,
  parseStreamMessage,
  tradeStreamName,
  type LiveTrade,
} from '../src/lib/liveStream';
import { mergeTape, summarizeDepth, summarizeTape } from '../src/lib/marketMicrostructure';
import { summarizeTimeframe, timeframeAlignment } from '../src/lib/multiTimeframe';
import {
  escapeCsvCell,
  paperPositionsToCsv,
  paperPositionsToJson,
  parseJournalNotes,
} from '../src/lib/paperJournal';
import { filterQuickNav, wrapIndex } from '../src/lib/quickNav';
import type { CandleLike } from '../src/lib/indicators';
import type { PaperPosition } from '../src/lib/types';

const depthFrame = {
  stream: 'btcusdt@depth20@100ms',
  data: {
    lastUpdateId: 42,
    bids: [['100', '2'], ['99', '1']],
    asks: [['101', '1'], ['102', '3']],
  },
};

describe('live depth and trade tape parsing', () => {
  it('parses a partial-book depth snapshot using the stream-name symbol', () => {
    const message = parseStreamMessage(depthFrame);
    expect(message?.type).toBe('depth');
    if (message?.type === 'depth') {
      expect(message.depth.symbol).toBe('BTCUSDT');
      expect(message.depth.bids[0]).toEqual({ price: 100, quantity: 2 });
    }
  });

  it('rejects crossed, unsorted and symbol-less depth', () => {
    expect(parseDepthSnapshot({ lastUpdateId: 1, bids: [['101', '1']], asks: [['100', '1']] }, 'BTCUSDT')).toBeNull();
    expect(parseDepthSnapshot({ lastUpdateId: 1, bids: [['99', '1'], ['100', '1']], asks: [['102', '1']] }, 'BTCUSDT')).toBeNull();
    expect(parseStreamMessage({ data: depthFrame.data })).toBeNull();
    expect(parseStreamMessage({ stream: 'btcusdt@depthUpdate', data: depthFrame.data })).toBeNull();
  });

  it('parses aggTrade aggressor side from the buyer-is-maker flag', () => {
    const buy = parseAggTrade({ s: 'BTCUSDT', p: '100', q: '0.5', T: 1000, a: 7, m: false });
    const sell = parseAggTrade({ s: 'BTCUSDT', p: '100', q: '0.5', T: 1001, a: 8, m: true });
    expect(buy?.side).toBe('buy');
    expect(sell?.side).toBe('sell');
    expect(parseAggTrade({ s: 'BTCUSDT', p: '-1', q: '1', T: 1, a: 1, m: false })).toBeNull();
    expect(parseAggTrade({ s: 'BTCUSDT', p: '1', q: '1', T: 1, a: 1, m: 'no' })).toBeNull();
  });

  it('builds only validated depth/trade stream names', () => {
    expect(depthStreamName('BTCUSDT')).toBe('btcusdt@depth20@100ms');
    expect(tradeStreamName('BTCUSDT')).toBe('btcusdt@aggTrade');
    expect(depthStreamName('BTC/USDT')).toBeNull();
    expect(buildStreamUrl(['btcusdt@depth20@100ms', 'btcusdt@aggTrade']))
      .toContain('btcusdt@depth20@100ms/btcusdt@aggTrade');
    expect(buildStreamUrl(['btcusdt@depth100@100ms'])).toBeNull();
  });

  it('summarizes depth imbalance and spread', () => {
    const depth = parseDepthSnapshot(depthFrame.data, 'BTCUSDT')!;
    const summary = summarizeDepth(depth, 10)!;
    expect(summary.midPrice).toBe(100.5);
    expect(summary.bidNotional).toBe(299);
    expect(summary.askNotional).toBe(407);
    expect(summary.imbalance).toBeCloseTo((299 - 407) / 706);
    expect(summary.spreadPct).toBeCloseTo((1 / 100.5) * 100);
  });

  it('merges tape de-duplicated and capped, and summarizes flow', () => {
    const trade = (id: number, side: 'buy' | 'sell', qty = 1): LiveTrade => ({
      symbol: 'BTCUSDT', price: 100, quantity: qty, side, tradeTime: id, aggregateId: id,
    });
    const merged = mergeTape([trade(1, 'buy')], [trade(1, 'buy'), trade(2, 'sell', 3)], 40);
    expect(merged.map((t) => t.aggregateId)).toEqual([1, 2]);
    const summary = summarizeTape(merged);
    expect(summary.buyShare).toBe(0.25);
    expect(summary.vwap).toBe(100);
    expect(mergeTape([], Array.from({ length: 50 }, (_, i) => trade(i, 'buy')), 40)).toHaveLength(40);
  });
});

function candles(count: number, drift: number): CandleLike[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index * drift;
    return { open: close - drift / 2, high: close + 1, low: close - 1, close, volume: 1000 };
  });
}

describe('multi-timeframe summaries', () => {
  it('uses closed candles only and reports trend context', () => {
    const row = summarizeTimeframe('1h', candles(80, 0.5));
    expect(row.candlesUsed).toBe(79);
    expect(row.trend).toBe('صاعد');
    expect(row.rsi14).not.toBeNull();
    expect(row.support).not.toBeNull();
  });

  it('labels alignment descriptively, including conflict', () => {
    const up = summarizeTimeframe('1h', candles(80, 0.5));
    const down = summarizeTimeframe('4h', candles(80, -0.5));
    expect(timeframeAlignment([up, up]).label).toContain('للصعود');
    expect(timeframeAlignment([up, down]).label).toContain('متعارضة');
    expect(timeframeAlignment([]).label).toContain('لا اتجاه');
  });
});

const position: PaperPosition = {
  id: 'pos-1',
  symbol: 'BTCUSDT',
  side: 'long',
  quantity: 500,
  entry_price: 100,
  current_price: 110,
  pnl: 50,
  status: 'closed',
  opened_at: '2026-12-15T00:00:00.000Z',
  closed_at: '2026-12-15T01:00:00.000Z',
};

describe('paper journal export and notes', () => {
  it('escapes CSV formulas, quotes and newlines', () => {
    expect(escapeCsvCell('=2+2')).toBe("'=2+2");
    expect(escapeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(escapeCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(12.5)).toBe('12.5');
  });

  it('exports CSV with BOM, return pct and journal note', () => {
    const csv = paperPositionsToCsv([position], { 'pos-1': 'خطة, منضبطة' });
    expect(csv.startsWith('\uFEFFid,symbol')).toBe(true);
    expect(csv).toContain('BTCUSDT,long,closed,500,100,110');
    expect(csv).toContain(',10,');
    expect(csv).toContain('"خطة, منضبطة"');
  });

  it('exports versioned JSON without extra position fields', () => {
    const parsed = JSON.parse(paperPositionsToJson([position], {}, '2026-12-15T02:00:00.000Z'));
    expect(parsed.kind).toBe('tte-paper-journal');
    expect(parsed.positions[0].return_pct).toBe(10);
    expect(parsed.positions[0]).not.toHaveProperty('client_order_id');
  });

  it('strictly validates stored journal notes', () => {
    expect(parseJournalNotes('not json')).toEqual({});
    expect(parseJournalNotes(JSON.stringify({
      'pos-1': '  ملاحظة  ',
      'bad key!': 'x',
      'pos-2': 42,
      'pos-3': 'y'.repeat(600),
    }))).toEqual({ 'pos-1': 'ملاحظة', 'pos-3': 'y'.repeat(500) });
  });
});

describe('quick navigation filter', () => {
  const items = [
    { id: 'markets', label: 'الأسواق والشموع' },
    { id: 'risks', label: 'إدارة المخاطر', sensitive: true },
    { id: 'paper', label: 'Paper Trading' },
  ];

  it('matches Arabic variants and latin ids', () => {
    expect(filterQuickNav(items, 'اسواق').map((i) => i.id)).toEqual(['markets']);
    expect(filterQuickNav(items, 'مخاطر').map((i) => i.id)).toEqual(['risks']);
    expect(filterQuickNav(items, 'paper').map((i) => i.id)).toEqual(['paper']);
    expect(filterQuickNav(items, '')).toHaveLength(3);
    expect(filterQuickNav(items, 'غير موجود')).toEqual([]);
  });

  it('wraps highlight indexes', () => {
    expect(wrapIndex(3, 3)).toBe(0);
    expect(wrapIndex(-1, 3)).toBe(2);
    expect(wrapIndex(5, 0)).toBe(0);
  });
});
