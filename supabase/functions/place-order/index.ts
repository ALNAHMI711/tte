import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdmin, unauthorizedResponse } from '../_shared/auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const ALLOWED_HOSTS = new Set(['api.binance.com', 'testnet.binance.vision']);

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

interface PlaceResult {
  ok: boolean;
  status: 'filled' | 'rejected' | 'error' | 'pending';
  message: string;
  exchangeOrderId?: string;
  executedQty?: number;
  price?: number;
}

async function binancePlaceOrder(params: {
  apiKey: string;
  apiSecret: string;
  environment: 'testnet' | 'live';
  symbol: string;
  side: 'buy' | 'sell';
  type: 'MARKET' | 'LIMIT' | 'STOP_LOSS_LIMIT' | 'TAKE_PROFIT_LIMIT';
  quantity: number;
  price?: number;
  stopPrice?: number;
}): Promise<PlaceResult> {
  const host = params.environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision';
  if (!ALLOWED_HOSTS.has(host)) {
    return { ok: false, status: 'error', message: 'مضيف غير مسموح.' };
  }

  const query = new URLSearchParams({
    symbol: params.symbol,
    side: params.side.toUpperCase(),
    type: params.type,
    quantity: String(params.quantity),
    timestamp: String(Date.now()),
    recvWindow: '5000',
  });
  if (params.type === 'MARKET') {
    query.set('newOrderRespType', 'FULL');
  } else {
    // Resting orders (Limit / Stop-Limit / TP-Limit) need a limit price, and
    // Stop/TP variants additionally need the trigger price. They stay on the
    // book until filled or cancelled, so we track them via exchange_order_id.
    query.set('timeInForce', 'GTC');
    if (params.price) query.set('price', String(params.price));
    if (params.stopPrice) query.set('stopPrice', String(params.stopPrice));
    query.set('newOrderRespType', 'ACK');
  }
  const signature = await hmacSha256Hex(params.apiSecret, query.toString());
  query.set('signature', signature);

  try {
    const res = await fetch(`https://${host}/api/v3/order`, {
      method: 'POST',
      headers: {
        'X-MBX-APIKEY': params.apiKey,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: query.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    const body = await res.json().catch(() => null);

    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: 'rejected', message: 'المفاتيح مرفوضة من المنصة.' };
    }
    if (res.status === 429 || res.status === 418) {
      return { ok: false, status: 'error', message: 'تم تجاوز حد الطلبات مؤقتًا، أعد المحاولة لاحقًا.' };
    }
    if (!res.ok) {
      const msg = body?.msg ?? `HTTP ${res.status}`;
      return { ok: false, status: 'rejected', message: `رفضت المنصة الأمر: ${msg}` };
    }
    if (!body || !body.orderId) {
      return { ok: false, status: 'error', message: 'استجابة غير متوقعة من المنصة.' };
    }

    const executedQty = Number(body.executedQty ?? 0);
    // A resting order (Limit/Stop) returns no fills yet — status NEW.
    if (body.status && body.status !== 'FILLED') {
      return {
        ok: true,
        status: 'pending',
        message: `أُرسل الأمر إلى المنصة وهو الآن معلّق على السلسلة (حالة: ${body.status}).`,
        exchangeOrderId: String(body.orderId),
      };
    }
    const price = Number(body.cummulativeQuoteQty ?? 0) / (executedQty || 1);
    return {
      ok: true,
      status: 'filled',
      message: 'تم التنفيذ على المنصة.',
      exchangeOrderId: String(body.orderId),
      executedQty,
      price: Number.isFinite(price) && price > 0 ? price : undefined,
    };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'TimeoutError' ? 'انتهت مهلة الاتصال بالمنصة.' : 'فشل الاتصال بالمنصة.';
    return { ok: false, status: 'error', message: msg };
  }
}

// Fire-and-forget external notification. The URL lives in security_settings and
// is validated here (HTTPS, no private/localhost hosts) — the browser never
// sees it. Failures are logged but never block the order flow.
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
      !['ip6-localhost', 'ip6-loopback'].includes(host) &&
      (/^127\.|^10\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^0\./.test(host) ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal'));
    if (url.protocol !== 'https:' || isPrivate) {
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: 'رفض إرسال إشعار Webhook: العنوان ليس HTTPS عامًا صالحًا.',
        severity: 'warning',
      });
      return;
    }
    const res = await fetch(url.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'tte-platform', sent_at: new Date().toISOString(), ...payload }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: `فشل إشعار Webhook الخارجي: استجابة ${res.status}.`,
        severity: 'warning',
      });
    }
  } catch {
    // Never let a notification failure break the order flow.
  }
}

// Signed GET to /api/v3/order for a live order's current status.
async function binanceQueryOrder(params: {
  apiKey: string;
  apiSecret: string;
  host: string;
  symbol: string;
  exchangeOrderId: string;
}): Promise<{ ok: boolean; status?: string; executedQty?: number; price?: number; error?: string }> {
  if (!ALLOWED_HOSTS.has(params.host)) return { ok: false, error: 'مضيف غير مسموح.' };
  const query = new URLSearchParams({
    symbol: params.symbol,
    origClientOrderId: '',
    orderId: params.exchangeOrderId,
    timestamp: String(Date.now()),
    recvWindow: '5000',
  });
  const signature = await hmacSha256Hex(params.apiSecret, query.toString());
  query.set('signature', signature);
  try {
    const res = await fetch(`https://${params.host}/api/v3/order?${query.toString()}`, {
      headers: { 'X-MBX-APIKEY': params.apiKey },
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.status) return { ok: false, error: `استجابة ${res.status}` };
    const executedQty = Number(body.executedQty ?? 0);
    const quoteQty = Number(body.cummulativeQuoteQty ?? 0);
    const avgPrice = executedQty > 0 ? quoteQty / executedQty : Number(body.price ?? 0);
    return {
      ok: true,
      status: String(body.status),
      executedQty,
      price: Number.isFinite(avgPrice) && avgPrice > 0 ? avgPrice : undefined,
    };
  } catch {
    return { ok: false, error: 'فشل الاتصال بالمنصة.' };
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

    const body = await req.json().catch(() => ({}));

    // Status polling: with action === 'check_pending', verify every live
    // Limit/Stop order that is resting on Binance and update its status locally.
    if (body.action === 'check_pending') {
      const { data: pendingOrders } = await supabase
        .from('orders')
        .select('id, platform_id, symbol, side, quantity, price, exchange_order_id, status')
        .eq('mode', 'live')
        .eq('status', 'pending')
        .not('exchange_order_id', 'is', null);
      const updated: { id: string; status: string }[] = [];
      for (const o of pendingOrders ?? []) {
        if (!o.exchange_order_id || !o.platform_id) continue;
        const { data: platform } = await supabase
          .from('platforms')
          .select('name, environment, api_key, api_secret')
          .eq('id', o.platform_id)
          .maybeSingle();
        if (!platform?.api_key || !platform.api_secret) continue;
        const host = platform.environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision';
        const result = await binanceQueryOrder({
          apiKey: platform.api_key,
          apiSecret: platform.api_secret,
          host,
          symbol: o.symbol,
          exchangeOrderId: o.exchange_order_id,
        });
        if (!result.ok || !result.status) continue;
        if (result.status === 'FILLED' || result.status === 'CANCELED' || result.status === 'EXPIRED' || result.status === 'REJECTED') {
          const newStatus = result.status === 'FILLED' ? 'filled' : result.status === 'REJECTED' ? 'rejected' : 'cancelled';
          await supabase.from('orders').update({ status: newStatus }).eq('id', o.id);
          await supabase.from('audit_logs').insert({
            category: 'orders',
            action: `تحديث أمر حقيقي معلّق على ${o.symbol}: ${o.side === 'buy' ? 'شراء' : 'بيع'} — الحالة النهائية ${result.status}${result.price ? ` بسعر ${result.price}` : ''}`,
            severity: newStatus === 'filled' ? 'critical' : 'warning',
          });
          if (newStatus === 'filled') {
            await supabase.from('alerts').insert({
              title: 'تنفيذ أمر حقيقي معلّق',
              message: `${o.side === 'buy' ? 'شراء' : 'بيع'} بقيمة ${o.quantity}$ من ${o.symbol} نُفّذ على المنصة.`,
              severity: 'critical',
            });
            await notifyWebhook(supabase, { event: 'live_order_filled', symbol: o.symbol, side: o.side, quantity: o.quantity, orderId: o.id });
          }
          updated.push({ id: o.id, status: newStatus });
        }
      }
      return new Response(JSON.stringify({ ok: true, updated }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const platformId = body.platform_id as string | undefined;
    const symbol = String(body.symbol ?? '').toUpperCase();
    const side = body.side === 'sell' ? 'sell' : 'buy';
    const rawType = String(body.order_type ?? 'market');
    const orderType = ['market', 'limit', 'stop'].includes(rawType) ? rawType : 'market';
    const quantity = Number(body.quantity);
    const limitPrice = Number(body.limit_price);
    const stopPrice = Number(body.stop_price);
    const adminPin = String(body.admin_pin ?? '');

    if (!platformId || !/^[A-Z0-9]{5,20}$/.test(symbol) || !Number.isFinite(quantity) || quantity <= 0) {
      return new Response(JSON.stringify({ error: 'بيانات الأمر غير مكتملة' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (orderType === 'limit' && (!Number.isFinite(limitPrice) || limitPrice <= 0)) {
      return new Response(JSON.stringify({ error: 'أمر Limit يتطلب سعرًا مستهدفًا صالحًا.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (orderType === 'stop' && (!Number.isFinite(stopPrice) || stopPrice <= 0)) {
      return new Response(JSON.stringify({ error: 'أمر Stop يتطلب سعر تفعّل صالحًا.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 1. Verify admin PIN (server-side, same hash as the sensitive gate).
    const { data: state } = await supabase
      .from('system_state')
      .select('admin_pin_hash, admin_pin_salt, admin_pin_attempts, admin_pin_locked_until, mode, kill_switch, live_trading_enabled')
      .eq('id', 1)
      .maybeSingle();
    if (!state) {
      return new Response(JSON.stringify({ error: 'تعذر قراءة حالة النظام' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!state.admin_pin_hash || !state.admin_pin_salt) {
      return new Response(
        JSON.stringify({ error: 'لم يُضبط رمز إداري بعد. أنشئه من قسم حساس أولًا.' }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (state.admin_pin_locked_until && new Date(state.admin_pin_locked_until) > new Date()) {
      return new Response(JSON.stringify({ error: 'التحقق الإداري مقفل مؤقتًا. حاول بعد قليل.' }), {
        status: 429,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const pinHash = await sha256Hex(`${adminPin}:${state.admin_pin_salt}`);
    if (pinHash !== state.admin_pin_hash) {
      const attempts = (state.admin_pin_attempts ?? 0) + 1;
      await supabase
        .from('system_state')
        .update({
          admin_pin_attempts: attempts >= 5 ? 0 : attempts,
          admin_pin_locked_until: attempts >= 5 ? new Date(Date.now() + 5 * 60_000).toISOString() : null,
        })
        .eq('id', 1);
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: `محاولة إرسال أمر حقيقي برمز إداري خاطئ (${attempts}/5)`,
        severity: 'critical',
      });
      return new Response(JSON.stringify({ error: 'رمز التحقق الإداري غير صحيح.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // 2. Hard gate: live mode + live trading enabled + no kill switch / emergency.
    if (state.kill_switch || state.mode === 'emergency') {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: 'رفض أمر حقيقي: مفتاح الإيقاف يعمل أو النظام في وضع الطوارئ',
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: مفتاح الإيقاف يعمل أو النظام في وضع الطوارئ.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Testnet execution only requires live-trading enablement (fake money).
    // Live-money execution additionally requires the system to be in live mode.

    // 3. Risk engine checks.
    const { data: limits } = await supabase.from('risk_limits').select('*').eq('id', 1).maybeSingle();
    if (limits) {
      const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();
      const { count } = await supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .gte('created_at', oneHourAgo)
        .eq('mode', 'live');
      if ((count ?? 0) >= limits.max_orders_per_hour) {
        await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
        await supabase.from('audit_logs').insert({
          category: 'risk',
          action: `رفض أمر حقيقي على ${symbol}: تجاوز حد ${limits.max_orders_per_hour} ألف/ساعة`,
          severity: 'warning',
        });
        return new Response(JSON.stringify({ error: 'مرفوض بمحرك المخاطر: تجاوزت حد عدد الأوامر في الساعة.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      if (quantity > limits.max_order_size) {
        await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
        await supabase.from('audit_logs').insert({
          category: 'risk',
          action: `رفض أمر حقيقي على ${symbol}: الحجم ${quantity}$ يتجاوز الحد ${limits.max_order_size}$`,
          severity: 'warning',
        });
        return new Response(JSON.stringify({ error: `مرفوض بمحرك المخاطر: الحجم يتجاوز الحد الأقصى (${limits.max_order_size}$).` }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: openPositions } = await supabase.from('paper_positions').select('quantity').eq('status', 'open');
      // Live exposure approximated by sum of today's live buys minus sells + open paper exposure proxy is out of scope;
      // we track signed quote value of today's live orders as current exposure.
      const dayStart = new Date();
      dayStart.setHours(0, 0, 0, 0);
      const { data: todayLive } = await supabase
        .from('orders')
        .select('side, quantity')
        .eq('mode', 'live')
        .eq('status', 'filled')
        .gte('created_at', dayStart.toISOString());
      let exposure = (openPositions ?? []).reduce((a, p) => a + Number(p.quantity), 0);
      for (const o of todayLive ?? []) {
        exposure += o.side === 'buy' ? Number(o.quantity) : -Number(o.quantity);
      }
      if (exposure + quantity > limits.max_exposure) {
        await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
        await supabase.from('audit_logs').insert({
          category: 'risk',
          action: `رفض أمر حقيقي على ${symbol}: التعرض بعد الأمر (${(exposure + quantity).toFixed(2)}$) يتجاوز الحد ${limits.max_exposure}$`,
          severity: 'warning',
        });
        return new Response(JSON.stringify({ error: 'مرفوض بمحرك المخاطر: التعرض الإجمالي سيتجاوز الحد المسموح.' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
    }

    // 4. Load the platform and verify it is live, connected, and trade-permitted.
    const { data: platform } = await supabase
      .from('platforms')
      .select('id, name, exchange, environment, api_key, api_secret, connection_status, trade_perm')
      .eq('id', platformId)
      .maybeSingle();
    if (!platform) {
      return new Response(JSON.stringify({ error: 'المنصة غير موجودة' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (platform.environment !== 'testnet' && platform.environment !== 'live') {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: `رفض أمر حقيقي: بيئة المنصة ${platform.name} غير معروفة`,
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: بيئة المنصة غير صالحة.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    // Live money requires the system in live mode + live trading explicitly on;
    // testnet keys only require live trading enabled (money there is fake).
    if (platform.environment === 'live' && (state.mode !== 'live' || !state.live_trading_enabled)) {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: 'رفض أمر على حساب حقيقي: النظام ليس في وضع Live أو التداول الحقيقي غير مُفعّل',
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: التنفيذ على حساب حقيقي يتطلب تفعيل Live Trading أولًا.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (!state.live_trading_enabled) {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: 'رفض أمر حقيقي: التداول الحقيقي (حتى على Testnet) غير مُفعّل',
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: فعّل Live Trading أولًا (حتى للتجربة على Testnet).' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (platform.connection_status !== 'connected' || !platform.trade_perm) {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: `رفض أمر حقيقي: المنصة ${platform.name} غير جاهزة (بيئة/اتصال/صلاحية)`,
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: المنصة يجب أن تكون متصلة وبصلاحية تداول. اضغط «اختبار الاتصال» أولًا.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 5. Place the order. Limit and Stop orders rest on the book and are
    // tracked by exchange_order_id until market-data polls their status.
    if (platform.exchange !== 'binance') {
      return new Response(JSON.stringify({ error: 'التنفيذ الحقيقي مدعوم حاليًا لمنصات Binance فقط.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Quantity on Binance is in base asset; the operator enters a quote (USDT) value.
    // We convert using the latest price, then round to the symbol's step size.
    const priceRes = await fetch(
      `https://${platform.environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision'}/api/v3/ticker/price?symbol=${symbol}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!priceRes.ok) {
      return new Response(JSON.stringify({ error: `تعذر جلب سعر ${symbol} من المنصة.` }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const priceJson = await priceRes.json();
    const marketPrice = Number(priceJson?.price);
    if (!Number.isFinite(marketPrice) || marketPrice <= 0) {
      return new Response(JSON.stringify({ error: 'سعر غير صالح من المنصة.' }), {
        status: 502,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const exchangeInfo = await fetch(
      `https://${platform.environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision'}/api/v3/exchangeInfo?symbol=${symbol}`,
      { signal: AbortSignal.timeout(8000) }
    );
    const info = await exchangeInfo.json().catch(() => null);
    // Fail closed on exchange filters (ported from the old order_filters
    // branch): never guess step/tick/minimums for a real order.
    const symbolFilters = info?.symbols?.[0]?.filters as
      | { filterType: string; [key: string]: unknown }[]
      | undefined;
    const lotFilter = symbolFilters?.find((f) => f.filterType === 'LOT_SIZE');
    const tickFilter = symbolFilters?.find((f) => f.filterType === 'PRICE_FILTER');
    const notionalFilter = symbolFilters?.find(
      (f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL',
    );
    const stepSize = Number(lotFilter?.stepSize);
    const minQty = Number(lotFilter?.minQty);
    const maxQty = Number(lotFilter?.maxQty);
    const tickSize = Number(tickFilter?.tickSize);
    const minNotional = Number(notionalFilter?.minNotional);
    if (
      !exchangeInfo.ok || !lotFilter || !tickFilter ||
      ![stepSize, minQty, tickSize].every((v) => Number.isFinite(v) && v > 0)
    ) {
      await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
      return new Response(
        JSON.stringify({ error: `تعذر التحقق من فلاتر ${symbol} لدى المنصة؛ رُفض الأمر احتياطيًا.` }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    // For resting orders the operator's target price IS the reference price;
    // market orders use the live ticker for the USD -> base quantity conversion.
    let referencePrice = marketPrice;
    if (orderType === 'limit' && Number.isFinite(limitPrice)) referencePrice = limitPrice;
    if (orderType === 'stop' && Number.isFinite(stopPrice)) referencePrice = stopPrice;
    let baseQty = quantity / referencePrice;
    baseQty = Math.floor(baseQty / stepSize) * stepSize;
    // Trim floating point noise to the step's decimals.
    const decimals = (String(lotFilter.stepSize).split('.')[1] ?? '').length;
    baseQty = Number(baseQty.toFixed(decimals));
    const finalNotional = baseQty * referencePrice;
    if (
      baseQty <= 0 || baseQty < minQty ||
      (Number.isFinite(maxQty) && maxQty > 0 && baseQty > maxQty) ||
      (Number.isFinite(minNotional) && minNotional > 0 && finalNotional < minNotional)
    ) {
      await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
      return new Response(
        JSON.stringify({
          error: `الحجم لا يجتاز فلاتر ${symbol} (أدنى كمية ${minQty}` +
            `${Number.isFinite(minNotional) && minNotional > 0 ? `، أدنى قيمة ${minNotional}$` : ''}). أدخل قيمة أكبر.`,
        }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Round the trigger/limit prices to the symbol's price tick (PRICE_FILTER).
    const tickDecimals = (String(tickFilter.tickSize).split('.')[1] ?? '').length;
    const roundToTick = (p: number) => Number((Math.floor(p / tickSize) * tickSize).toFixed(tickDecimals));

    const binanceType =
      orderType === 'market'
        ? 'MARKET'
        : orderType === 'limit'
          ? 'LIMIT'
          : side === 'sell'
            ? 'STOP_LOSS_LIMIT'
            : 'TAKE_PROFIT_LIMIT';
    const result = await binancePlaceOrder({
      apiKey: platform.api_key ?? '',
      apiSecret: platform.api_secret ?? '',
      environment: platform.environment,
      symbol,
      side,
      type: binanceType,
      quantity: baseQty,
      price: orderType !== 'market' ? roundToTick(referencePrice) : undefined,
      stopPrice: orderType === 'stop' ? roundToTick(stopPrice) : undefined,
    });

    // 6. Record the order + audit trail regardless of outcome.
    await supabase.from('orders').insert({
      platform_id: platformId,
      symbol,
      side,
      order_type: orderType,
      quantity,
      price: orderType !== 'market' ? referencePrice : result.price ?? marketPrice,
      stop_price: orderType === 'stop' ? stopPrice : null,
      exchange_order_id: result.exchangeOrderId ?? null,
      status: result.status === 'filled' ? 'filled' : result.status === 'pending' ? 'pending' : result.status === 'rejected' ? 'rejected' : 'pending',
      mode: 'live',
      // environment recorded via audit details below
    });

    await supabase.from('audit_logs').insert({
      category: 'orders',
      action: !result.ok
        ? `فشل أمر حقيقي على ${symbol} عبر ${platform.name} (بيئة ${platform.environment === 'testnet' ? 'Testnet' : 'Live'}): ${result.message}`
        : result.status === 'pending'
          ? `أمر حقيقي معلّق (${orderType === 'limit' ? 'Limit' : 'Stop'}) على ${platform.environment === 'testnet' ? 'Testnet' : 'حساب حقيقي'}: ${side === 'buy' ? 'شراء' : 'بيع'} ${quantity}$ من ${symbol} عبر ${platform.name} — يُتابَع حتى التنفيذ (معرّف المنصة: ${result.exchangeOrderId})`
          : `أمر حقيقي منفّذ على ${platform.environment === 'testnet' ? 'Testnet' : 'حساب حقيقي'}: ${side === 'buy' ? 'شراء' : 'بيع'} ${quantity}$ من ${symbol} عبر ${platform.name} (معرّف المنصة: ${result.exchangeOrderId})`,
      severity: result.ok ? 'critical' : 'warning',
      details: { baseQty, marketPrice, referencePrice, exchangeOrderId: result.exchangeOrderId ?? null, environment: platform.environment },
    });

    if (result.ok) {
      const envLabel = platform.environment === 'testnet' ? 'تجريبي على Testnet' : 'حقيقي';
      await supabase.from('alerts').insert({
        title: result.status === 'pending' ? `أمر ${envLabel} معلّق` : `أمر ${envLabel} منفّذ`,
        message:
          result.status === 'pending'
            ? `${side === 'buy' ? 'شراء' : 'بيع'} بقيمة ${quantity}$ من ${symbol} على ${platform.name} — ${orderType === 'limit' ? 'أمر Limit' : 'أمر Stop'} معلّق على المنصة.`
            : `${side === 'buy' ? 'شراء' : 'بيع'} بقيمة ${quantity}$ من ${symbol} على ${platform.name}.`,
        severity: platform.environment === 'testnet' ? 'warning' : 'critical',
      });
      await notifyWebhook(supabase, {
        event: result.status === 'pending' ? 'live_order_pending' : 'live_order_filled',
        symbol,
        side,
        quantity,
        orderType,
        platform: platform.name,
        exchangeOrderId: result.exchangeOrderId ?? null,
      });
      return new Response(
        JSON.stringify({
          ok: true,
          message: result.message,
          pending: result.status === 'pending',
          exchangeOrderId: result.exchangeOrderId,
          price: result.price ?? marketPrice,
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: result.message }), {
      status: result.status === 'error' ? 502 : 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'خطأ غير معروف' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
