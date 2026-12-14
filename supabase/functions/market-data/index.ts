import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdmin, unauthorizedResponse } from '../_shared/auth.ts';

// Fire-and-forget external webhook notification (same contract as place-order).
// The URL is stored in security_settings and validated server-side.
async function notifyWebhook(supabase: ReturnType<typeof createClient<any>>, payload: Record<string, unknown>): Promise<void> {
  try {
    const { data: settings } = await supabase
      .from('security_settings')
      .select('webhook_enabled, webhook_url')
      .eq('id', 1)
      .maybeSingle();
    if (!settings?.webhook_enabled || !settings.webhook_url) return;
    let url: URL;
    try {
      url = new URL(String(settings.webhook_url));
    } catch {
      return;
    }
    const host = url.hostname.toLowerCase();
    const isPrivate =
      (/^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^0\./.test(host) ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal'));
    if (url.protocol !== 'https:' || isPrivate) return;
    await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'tte-platform', sent_at: new Date().toISOString(), ...payload }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    // Notifications must never break the data flow.
  }
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const ALLOWED_HOSTS = new Set(['api.binance.com', 'testnet.binance.vision']);
const ALLOWED_TIMEFRAMES = new Map<string, number>([
  ['1m', 60_000],
  ['5m', 5 * 60_000],
  ['15m', 15 * 60_000],
  ['30m', 30 * 60_000],
  ['1h', 60 * 60_000],
  ['4h', 4 * 60 * 60_000],
  ['1d', 24 * 60 * 60_000],
]);

// Rough technical-indicator calculations over Binance klines.
interface Kline {
  open: number; high: number; low: number; close: number; volume: number;
}

function sma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function rsi(closes: number[], period = 14): number | null {
  if (closes.length < period + 1) return null;
  let gains = 0;
  let losses = 0;
  for (let i = closes.length - period; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }
  const avgGain = gains / period;
  const avgLoss = losses / period;
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

function macd(closes: number[]): { macd: number | null; signal: number | null } {
  const ema = (period: number): number[] => {
    const k = 2 / (period + 1);
    const out: number[] = [];
    let prev = closes[0];
    out.push(prev);
    for (let i = 1; i < closes.length; i++) {
      prev = closes[i] * k + prev * (1 - k);
      out.push(prev);
    }
    return out;
  };
  if (closes.length < 35) return { macd: null, signal: null };
  const ema12 = ema(12);
  const ema26 = ema(26);
  const macdLine = ema12.map((v, i) => v - ema26[i]).slice(-14);
  const macdVal = macdLine[macdLine.length - 1];
  const signalVal = macdLine.reduce((a, b) => a + b, 0) / macdLine.length;
  return { macd: macdVal, signal: signalVal };
}

function bollinger(closes: number[], period = 20, mult = 2) {
  const mid = sma(closes, period);
  if (mid === null) return null;
  const slice = closes.slice(-period);
  const variance = slice.reduce((a, b) => a + (b - mid) ** 2, 0) / period;
  const sd = Math.sqrt(variance);
  return { upper: mid + mult * sd, lower: mid - mult * sd, mid };
}

async function fetchKlines(
  host: string,
  symbol: string,
  interval: string,
  limit: number
): Promise<Kline[] | null> {
  if (!ALLOWED_HOSTS.has(host)) return null;
  try {
    const res = await fetch(
      `https://${host}/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const raw = await res.json();
    if (!Array.isArray(raw)) return null;
    return (raw as unknown[][]).map((k) => ({
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]),
    }));
  } catch {
    return null;
  }
}

async function fetchPrice(host: string, symbol: string): Promise<number | null> {
  if (!ALLOWED_HOSTS.has(host)) return null;
  try {
    const res = await fetch(`https://${host}/api/v3/ticker/price?symbol=${encodeURIComponent(symbol)}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const price = Number(json?.price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch {
    return null;
  }
}

async function fetchOrderBook(
  host: string,
  symbol: string,
  limit = 10
): Promise<{ bids: [number, number][]; asks: [number, number][]; spread: number | null } | null> {
  if (!ALLOWED_HOSTS.has(host)) return null;
  try {
    const res = await fetch(
      `https://${host}/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=${limit}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return null;
    const json = await res.json();
    const bids: [number, number][] = (json?.bids ?? []).slice(0, limit).map((b: string[]) => [Number(b[0]), Number(b[1])]);
    const asks: [number, number][] = (json?.asks ?? []).slice(0, limit).map((a: string[]) => [Number(a[0]), Number(a[1])]);
    if (bids.length === 0 || asks.length === 0) return { bids, asks, spread: null };
    const bestBid = bids[0][0];
    const bestAsk = asks[0][0];
    return { bids, asks, spread: bestAsk > 0 ? ((bestAsk - bestBid) / bestAsk) * 100 : null };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (!(await requireAdmin(req))) return unauthorizedResponse(corsHeaders);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const url = new URL(req.url);
    let symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
    let timeframe = url.searchParams.get('timeframe') ?? '1h';
    const requestedLimit = Number(url.searchParams.get('limit') ?? 60);
    const candleLimit = Number.isFinite(requestedLimit)
      ? Math.min(500, Math.max(60, Math.trunc(requestedLimit)))
      : 60;

    if (!ALLOWED_TIMEFRAMES.has(timeframe)) {
      return new Response(JSON.stringify({ error: 'إطار زمني غير مدعوم.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (symbol && !/^[A-Z0-9]{5,20}$/.test(symbol)) {
      return new Response(JSON.stringify({ error: 'رمز سوق غير صالح.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Sweep mode: no symbol given (background heartbeat) — check prices for
    // ALL watched symbols so alerts and paper limit orders fire on any of them.
    if (!symbol) {
      const { data: watched } = await supabase.from('markets').select('symbol').eq('enabled', true);
      const sweepSymbols = [...new Set((watched ?? []).map((m) => String(m.symbol).toUpperCase()))]
        .filter((sym) => /^[A-Z0-9]{5,20}$/.test(sym));
      const triggeredAlertsSweep: { symbol: string; condition: string; target: number; price: number }[] = [];
      const filledLimitsSweep: { id: string; symbol: string; side: string; price: number }[] = [];
      const sweepResults = await Promise.all(
        sweepSymbols.map(async (sym) => {
          const p = await fetchPrice('api.binance.com', sym);
          return { sym, p };
        })
      );
      const priceBySymbol = new Map(sweepResults.filter((r) => r.p !== null).map((r) => [r.sym, r.p!]));

      const { data: allAlerts } = await supabase
        .from('price_alerts')
        .select('id, symbol, condition, target_price')
        .eq('active', true);
      for (const a of allAlerts ?? []) {
        const p = priceBySymbol.get(a.symbol);
        if (p === undefined) continue;
        const hit =
          (a.condition === 'above' && p >= Number(a.target_price)) ||
          (a.condition === 'below' && p <= Number(a.target_price));
        if (hit) {
          await supabase.from('price_alerts').update({ active: false, triggered_at: new Date().toISOString() }).eq('id', a.id);
          await supabase.from('alerts').insert({
            title: `تنبيه سعر ${a.symbol}`,
            message: `السعر ${p} ${a.condition === 'above' ? 'ارتفع فوق' : 'هبط تحت'} ${a.target_price}.`,
            severity: 'warning',
          });
          triggeredAlertsSweep.push({ symbol: a.symbol, condition: a.condition, target: Number(a.target_price), price: p });
        }
      }

      const { data: allPendingLimits } = await supabase
        .from('orders')
        .select('id, symbol, side, price, quantity')
        .eq('status', 'pending')
        .eq('order_type', 'limit')
        .eq('mode', 'paper');
      for (const o of allPendingLimits ?? []) {
        const p = priceBySymbol.get(o.symbol);
        if (p === undefined) continue;
        const target = Number(o.price);
        const hit = o.side === 'buy' ? p <= target : p >= target;
        if (hit) {
          await supabase.from('orders').update({ status: 'filled' }).eq('id', o.id);
          await supabase.from('audit_logs').insert({
            category: 'orders',
            action: `أمر محدد (Limit) ${o.side === 'buy' ? 'شراء' : 'بيع'} على ${o.symbol} تفعّل عند السعر ${target} (السعر الحالي ${p})`,
            severity: 'info',
          });
          filledLimitsSweep.push({ id: o.id, symbol: o.symbol, side: o.side, price: target });
        }
      }

      return new Response(
        JSON.stringify({
          sweep: true,
          checked_symbols: sweepSymbols,
          triggered_alerts: triggeredAlertsSweep,
          filled_limit_orders: filledLimitsSweep,
          source: 'binance',
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    let timeframe2: string;
    if (!symbol) {
      const { data: first } = await supabase
        .from('markets')
        .select('symbol, timeframe')
        .eq('enabled', true)
        .limit(1)
        .maybeSingle();
      symbol = first?.symbol ?? 'BTCUSDT';
      timeframe2 = first?.timeframe ?? '1h';
    } else {
      timeframe2 = timeframe;
    }
    timeframe = timeframe2;

    const host = 'api.binance.com';
    const [price, klines, book] = await Promise.all([
      fetchPrice(host, symbol),
      fetchKlines(host, symbol, timeframe, candleLimit),
      fetchOrderBook(host, symbol, 10),
    ]);

    let indicators: Record<string, unknown> | null = null;
    if (klines && klines.length > 0) {
      const closes = klines.map((k) => k.close);
      const m = macd(closes);
      indicators = {
        sma20: sma(closes, 20),
        sma50: sma(closes, 50),
        rsi14: rsi(closes),
        macd: m.macd,
        macd_signal: m.signal,
        bollinger: bollinger(closes),
      };
    }

    // Evaluate pending price alerts against the live price.
    const triggeredAlerts: { symbol: string; condition: string; target: number; price: number }[] = [];
    // Activated limit orders (paper mode).
    const filledLimits: { id: string; symbol: string; side: string; price: number }[] = [];
    if (price !== null) {
      const { data: pending } = await supabase
        .from('price_alerts')
        .select('id, symbol, condition, target_price')
        .eq('active', true);
      for (const a of pending ?? []) {
        const hit =
          (a.condition === 'above' && price >= Number(a.target_price)) ||
          (a.condition === 'below' && price <= Number(a.target_price));
        if (hit) {
          await supabase
            .from('price_alerts')
            .update({ active: false, triggered_at: new Date().toISOString() })
            .eq('id', a.id);
          await supabase.from('alerts').insert({
            title: `تنبيه سعر ${a.symbol}`,
            message: `السعر ${price} ${a.condition === 'above' ? 'ارتفع فوق' : 'هبط تحت'} ${a.target_price}.`,
            severity: 'warning',
          });
          triggeredAlerts.push({ symbol: a.symbol, condition: a.condition, target: Number(a.target_price), price });
        }
      }

      // Activate pending paper limit orders whose target price has been reached.
      const { data: pendingLimits } = await supabase
        .from('orders')
        .select('id, symbol, side, price, quantity')
        .eq('status', 'pending')
        .eq('order_type', 'limit')
        .eq('mode', 'paper');
      for (const o of pendingLimits ?? []) {
        const target = Number(o.price);
        // Buy limits fill when price drops to/below target; sells when price rises to/above target.
        const hit = o.side === 'buy' ? price <= target : price >= target;
        if (hit) {
          await supabase
            .from('orders')
            .update({ status: 'filled' })
            .eq('id', o.id);
          await supabase.from('audit_logs').insert({
            category: 'orders',
            action: `أمر محدد (Limit) ${o.side === 'buy' ? 'شراء' : 'بيع'} على ${o.symbol} تفعّل عند السعر ${target} (السعر الحالي ${price})`,
            severity: 'info',
          });
          filledLimits.push({ id: o.id, symbol: o.symbol, side: o.side, price: target });
        }
      }
    }

    // Automatic circuit breaker: if 24h change exceeds the configured threshold,
    // flip the system to emergency mode and record the event once.
    let circuitBreakerTriggered = false;
    if (klines && klines.length >= 2 && price !== null) {
      const { data: limitsRow } = await supabase
        .from('risk_limits')
        .select('circuit_breaker_threshold_pct')
        .limit(1)
        .maybeSingle();
      const threshold = Number(limitsRow?.circuit_breaker_threshold_pct ?? 0);
      if (threshold > 0) {
        const firstClose = Number(klines[0].close);
        const changePct = firstClose > 0 ? ((price - firstClose) / firstClose) * 100 : 0;
        if (Math.abs(changePct) >= threshold) {
          const { data: stateRow } = await supabase
            .from('system_state')
            .select('id, mode, kill_switch')
            .limit(1)
            .maybeSingle();
          if (stateRow && stateRow.mode !== 'emergency') {
            await supabase
              .from('system_state')
              .update({ mode: 'emergency', kill_switch: true })
              .eq('id', stateRow.id);
            await supabase.from('audit_logs').insert({
              category: 'risk',
              action: `تفعيل قاطع الدائرة تلقائيًا: تغيّر السعر خلال فترة الرسم ${changePct.toFixed(2)}% تجاوز عتبة ${threshold}% — تحويل النظام إلى وضع الطوارئ وإيقاف التداول`,
              severity: 'critical',
            });
            await supabase.from('alerts').insert({
              title: 'قاطع الدائرة',
              message: `تغيّر حاد في السعر (${changePct.toFixed(2)}%) تجاوز عتبة ${threshold}%. تم إيقاف التداول تلقائيًا.`,
              severity: 'critical',
            });
            await notifyWebhook(supabase, {
              event: 'circuit_breaker_triggered',
              symbol,
              changePct: Number(changePct.toFixed(2)),
              threshold,
            });
            circuitBreakerTriggered = true;
          }
        }
      }
    }

    return new Response(
      JSON.stringify({
        symbol,
        timeframe,
        price,
        indicators,
        order_book: book
          ? {
              bids: book.bids,
              asks: book.asks,
              best_bid: book.bids[0]?.[0] ?? null,
              best_ask: book.asks[0]?.[0] ?? null,
              spread_pct: book.spread,
            }
          : null,
        klines: klines
          ? klines.map((k, i) => ({ ...k, opened_at: new Date(Date.now() - (klines.length - 1 - i) * (ALLOWED_TIMEFRAMES.get(timeframe) ?? 3600_000)).toISOString() }))
          : null,
        triggered_alerts: triggeredAlerts,
        filled_limit_orders: filledLimits,
        circuit_breaker_triggered: circuitBreakerTriggered,
        source: 'binance',
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'خطأ غير معروف' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
