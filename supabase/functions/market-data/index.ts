import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const ALLOWED_HOSTS = new Set(['api.binance.com', 'testnet.binance.vision']);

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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const url = new URL(req.url);
    let symbol = (url.searchParams.get('symbol') ?? '').toUpperCase();
    let timeframe = url.searchParams.get('timeframe') ?? '1h';

    if (!symbol) {
      const { data: first } = await supabase
        .from('markets')
        .select('symbol, timeframe')
        .eq('enabled', true)
        .limit(1)
        .maybeSingle();
      symbol = first?.symbol ?? 'BTCUSDT';
      timeframe = first?.timeframe ?? '1h';
    }

    const host = 'api.binance.com';
    const [price, klines] = await Promise.all([
      fetchPrice(host, symbol),
      fetchKlines(host, symbol, timeframe, 60),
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

    return new Response(
      JSON.stringify({
        symbol,
        timeframe,
        price,
        indicators,
        klines: klines
          ? klines.map((k, i) => ({ ...k, opened_at: new Date(Date.now() - (klines.length - 1 - i) * 3600_000).toISOString() }))
          : null,
        triggered_alerts: triggeredAlerts,
        filled_limit_orders: filledLimits,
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
