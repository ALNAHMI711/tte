/**
 * Binance public market-data WebSocket (no API key, read-only).
 *
 * The stream only carries public ticker/kline data. It never sends orders
 * and never sees credentials. If it drops, callers keep their REST polling
 * fallback; this client reconnects with capped exponential backoff + jitter
 * and gives up cleanly when stopped.
 */

export type LiveStreamStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface LiveTicker {
  symbol: string;
  price: number;
  open24h: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  changePct24h: number;
  eventTime: number;
}

export interface LiveKline {
  symbol: string;
  timeframe: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  openedAt: string;
  isClosed: boolean;
}

export interface LiveDepthLevel {
  price: number;
  quantity: number;
}

export interface LiveDepth {
  symbol: string;
  lastUpdateId: number;
  bids: LiveDepthLevel[];
  asks: LiveDepthLevel[];
}

export interface LiveTrade {
  symbol: string;
  price: number;
  quantity: number;
  /** Aggressor side inferred from Binance's buyer-is-maker flag. */
  side: 'buy' | 'sell';
  tradeTime: number;
  aggregateId: number;
}

export type LiveStreamMessage =
  | { type: 'ticker'; ticker: LiveTicker }
  | { type: 'kline'; kline: LiveKline }
  | { type: 'depth'; depth: LiveDepth }
  | { type: 'trade'; trade: LiveTrade };

const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;
export const LIVE_TIMEFRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;

export function isStreamSymbol(symbol: string): boolean {
  return SYMBOL_PATTERN.test(symbol);
}

function toFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

export function parseMiniTicker(raw: unknown): LiveTicker | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const symbol = typeof data.s === 'string' ? data.s.toUpperCase() : '';
  const price = toFiniteNumber(data.c);
  const open24h = toFiniteNumber(data.o);
  const high24h = toFiniteNumber(data.h);
  const low24h = toFiniteNumber(data.l);
  const volume24h = toFiniteNumber(data.v);
  const eventTime = toFiniteNumber(data.E);
  if (!isStreamSymbol(symbol) || price === null || price <= 0 ||
      open24h === null || open24h <= 0 || high24h === null || low24h === null ||
      volume24h === null || eventTime === null) {
    return null;
  }
  return {
    symbol,
    price,
    open24h,
    high24h,
    low24h,
    volume24h,
    changePct24h: Number((((price - open24h) / open24h) * 100).toFixed(3)),
    eventTime,
  };
}

export function parseKline(raw: unknown): LiveKline | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const kline = data.k;
  if (!kline || typeof kline !== 'object') return null;
  const k = kline as Record<string, unknown>;
  const symbol = typeof k.s === 'string' ? k.s.toUpperCase() : '';
  const timeframe = typeof k.i === 'string' ? k.i : '';
  const open = toFiniteNumber(k.o);
  const high = toFiniteNumber(k.h);
  const low = toFiniteNumber(k.l);
  const close = toFiniteNumber(k.c);
  const volume = toFiniteNumber(k.v);
  const startTime = toFiniteNumber(k.t);
  if (!isStreamSymbol(symbol) ||
      !(LIVE_TIMEFRAMES as readonly string[]).includes(timeframe) ||
      open === null || high === null || low === null || close === null ||
      volume === null || startTime === null ||
      open <= 0 || high < low || close <= 0 || volume < 0) {
    return null;
  }
  return {
    symbol,
    timeframe,
    open,
    high,
    low,
    close,
    volume,
    openedAt: new Date(startTime).toISOString(),
    isClosed: k.x === true,
  };
}

function parseDepthLevels(raw: unknown): LiveDepthLevel[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) return null;
  const levels: LiveDepthLevel[] = [];
  for (const entry of raw.slice(0, 20)) {
    if (!Array.isArray(entry) || entry.length < 2) return null;
    const price = toFiniteNumber(entry[0]);
    const quantity = toFiniteNumber(entry[1]);
    if (price === null || quantity === null || price <= 0 || quantity < 0) return null;
    if (quantity > 0) levels.push({ price, quantity });
  }
  return levels.length > 0 ? levels : null;
}

/**
 * Parses a partial-book depth snapshot (`<symbol>@depth20@100ms`). That
 * payload carries no symbol/event fields, so the symbol must come from the
 * combined-stream name; crossed or unsorted books are rejected outright.
 */
export function parseDepthSnapshot(raw: unknown, symbol: string): LiveDepth | null {
  if (!raw || typeof raw !== 'object' || !isStreamSymbol(symbol)) return null;
  const data = raw as Record<string, unknown>;
  const lastUpdateId = toFiniteNumber(data.lastUpdateId);
  const bids = parseDepthLevels(data.bids);
  const asks = parseDepthLevels(data.asks);
  if (lastUpdateId === null || !bids || !asks) return null;
  for (let i = 1; i < bids.length; i += 1) if (bids[i].price > bids[i - 1].price) return null;
  for (let i = 1; i < asks.length; i += 1) if (asks[i].price < asks[i - 1].price) return null;
  if (bids[0].price >= asks[0].price) return null;
  return { symbol, lastUpdateId, bids, asks };
}

export function parseAggTrade(raw: unknown): LiveTrade | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  const symbol = typeof data.s === 'string' ? data.s.toUpperCase() : '';
  const price = toFiniteNumber(data.p);
  const quantity = toFiniteNumber(data.q);
  const tradeTime = toFiniteNumber(data.T);
  const aggregateId = toFiniteNumber(data.a);
  if (!isStreamSymbol(symbol) || price === null || price <= 0 ||
      quantity === null || quantity <= 0 || tradeTime === null ||
      aggregateId === null || typeof data.m !== 'boolean') {
    return null;
  }
  // m=true means the buyer was the maker, so the aggressor was a seller.
  return { symbol, price, quantity, side: data.m ? 'sell' : 'buy', tradeTime, aggregateId };
}

/** Parses a raw combined-stream frame; returns null for anything unexpected. */
export function parseStreamMessage(raw: unknown): LiveStreamMessage | null {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const frame = parsed as Record<string, unknown>;
  const data = 'data' in frame ? frame.data : frame;
  if (!data || typeof data !== 'object') return null;
  const eventType = (data as Record<string, unknown>).e;
  if (eventType === '24hrMiniTicker') {
    const ticker = parseMiniTicker(data);
    return ticker ? { type: 'ticker', ticker } : null;
  }
  if (eventType === 'kline') {
    const kline = parseKline(data);
    return kline ? { type: 'kline', kline } : null;
  }
  if (eventType === 'aggTrade') {
    const trade = parseAggTrade(data);
    return trade ? { type: 'trade', trade } : null;
  }
  // Partial-book depth snapshots have no event type; the stream name is the
  // only symbol source, and it must match the strict depth pattern.
  const streamName = typeof frame.stream === 'string' ? frame.stream : '';
  const depthMatch = /^([a-z0-9]{5,20})@depth20@100ms$/.exec(streamName);
  if (depthMatch && eventType === undefined) {
    const depth = parseDepthSnapshot(data, depthMatch[1].toUpperCase());
    return depth ? { type: 'depth', depth } : null;
  }
  return null;
}

export function buildStreamUrl(streams: string[]): string | null {
  const valid = streams.filter((stream) => /^[a-z0-9]{5,20}@(miniTicker|aggTrade|depth20@100ms|kline_(1m|5m|15m|1h|4h|1d))$/.test(stream));
  if (valid.length === 0 || valid.length !== streams.length) return null;
  return `wss://stream.binance.com:9443/stream?streams=${valid.join('/')}`;
}

export function tickerStreamName(symbol: string): string | null {
  return isStreamSymbol(symbol) ? `${symbol.toLowerCase()}@miniTicker` : null;
}

export function klineStreamName(symbol: string, timeframe: string): string | null {
  if (!isStreamSymbol(symbol) ||
      !(LIVE_TIMEFRAMES as readonly string[]).includes(timeframe)) {
    return null;
  }
  return `${symbol.toLowerCase()}@kline_${timeframe}`;
}

export function depthStreamName(symbol: string): string | null {
  return isStreamSymbol(symbol) ? `${symbol.toLowerCase()}@depth20@100ms` : null;
}

export function tradeStreamName(symbol: string): string | null {
  return isStreamSymbol(symbol) ? `${symbol.toLowerCase()}@aggTrade` : null;
}

interface WebSocketLike {
  readyState: number;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: (() => void) | null;
  onclose: (() => void) | null;
  close: () => void;
}

export interface BinanceLiveStreamOptions {
  streams: string[];
  onMessage: (message: LiveStreamMessage) => void;
  onStatus?: (status: LiveStreamStatus) => void;
  /** Injectable for tests; defaults to the browser WebSocket. */
  webSocketFactory?: (url: string) => WebSocketLike;
  maxBackoffMs?: number;
  staleAfterMs?: number;
  random?: () => number;
}

const WS_OPEN = 1;

/**
 * Reconnecting public-stream client. `stop()` is final: no reconnect timer
 * survives it, so React effect cleanup cannot leak sockets.
 */
export class BinanceLiveStream {
  private socket: WebSocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private staleTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private readonly url: string | null;

  constructor(private readonly options: BinanceLiveStreamOptions) {
    this.url = buildStreamUrl(options.streams);
  }

  start(): void {
    if (!this.url || !this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.socket) {
      this.socket.onopen = null;
      this.socket.onmessage = null;
      this.socket.onerror = null;
      this.socket.onclose = null;
      try {
        this.socket.close();
      } catch {
        // Already closed; nothing to clean up.
      }
      this.socket = null;
    }
    this.options.onStatus?.('closed');
  }

  private clearTimers(): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.staleTimer) clearTimeout(this.staleTimer);
    this.reconnectTimer = null;
    this.staleTimer = null;
  }

  private connect(): void {
    if (this.stopped || !this.url) return;
    this.options.onStatus?.(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const factory = this.options.webSocketFactory ??
      ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    let socket: WebSocketLike;
    try {
      socket = factory(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    socket.onopen = () => {
      if (this.stopped || this.socket !== socket) return;
      this.attempt = 0;
      this.options.onStatus?.('open');
      this.armStaleTimer(socket);
    };
    socket.onmessage = (event) => {
      if (this.stopped || this.socket !== socket) return;
      this.armStaleTimer(socket);
      const message = parseStreamMessage(event.data);
      if (message) this.options.onMessage(message);
    };
    socket.onerror = () => {
      // A close event follows; reconnect is handled there exactly once.
    };
    socket.onclose = () => {
      if (this.socket === socket) this.socket = null;
      if (this.staleTimer) clearTimeout(this.staleTimer);
      this.staleTimer = null;
      if (!this.stopped) this.scheduleReconnect();
    };
  }

  private armStaleTimer(socket: WebSocketLike): void {
    if (this.staleTimer) clearTimeout(this.staleTimer);
    const staleAfterMs = this.options.staleAfterMs ?? 60_000;
    this.staleTimer = setTimeout(() => {
      // No frames for a full minute on a ticker stream means a dead socket
      // that never fired close; force it closed so reconnect can run.
      if (!this.stopped && this.socket === socket) {
        try {
          socket.close();
        } catch {
          this.scheduleReconnect();
        }
      }
    }, staleAfterMs);
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.options.onStatus?.('reconnecting');
    const maxBackoffMs = this.options.maxBackoffMs ?? 30_000;
    const base = Math.min(maxBackoffMs, 1_000 * 2 ** this.attempt);
    const jitter = base * 0.25 * (this.options.random ?? Math.random)();
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, base + jitter);
  }

  get isOpen(): boolean {
    return this.socket?.readyState === WS_OPEN;
  }
}
