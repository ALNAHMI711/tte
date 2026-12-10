import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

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
  status: 'filled' | 'rejected' | 'error';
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
  quantity: number;
}): Promise<PlaceResult> {
  const host = params.environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision';
  if (!ALLOWED_HOSTS.has(host)) {
    return { ok: false, status: 'error', message: 'مضيف غير مسموح.' };
  }

  const query = new URLSearchParams({
    symbol: params.symbol,
    side: params.side.toUpperCase(),
    type: 'MARKET',
    quantity: String(params.quantity),
    timestamp: String(Date.now()),
    recvWindow: '5000',
  });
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

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    const body = await req.json().catch(() => ({}));
    const platformId = body.platform_id as string | undefined;
    const symbol = String(body.symbol ?? '').toUpperCase();
    const side = body.side === 'sell' ? 'sell' : 'buy';
    const orderType = body.order_type === 'limit' ? 'limit' : 'market';
    const quantity = Number(body.quantity);
    const adminPin = String(body.admin_pin ?? '');

    if (!platformId || !symbol || !Number.isFinite(quantity) || quantity <= 0) {
      return new Response(JSON.stringify({ error: 'بيانات الأمر غير مكتملة' }), {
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
    if (state.kill_switch || state.mode === 'emergency' || state.mode !== 'live' || !state.live_trading_enabled) {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: 'رفض أمر حقيقي: النظام ليس في وضع التداول الحقيقي أو مفتاح الإيقاف مُفعّل',
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: التداول الحقيقي غير مُفعّل أو مفتاح الإيقاف يعمل.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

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
    if (platform.environment !== 'live' || platform.connection_status !== 'connected' || !platform.trade_perm) {
      await supabase.from('audit_logs').insert({
        category: 'orders',
        action: `رفض أمر حقيقي: المنصة ${platform.name} غير جاهزة (بيئة/اتصال/صلاحية)`,
        severity: 'critical',
      });
      return new Response(
        JSON.stringify({ error: 'مرفوض: المنصة يجب أن تكون حقيقية، متصلة، وبصلاحية تداول. اضغط «اختبار الاتصال» أولًا.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 5. Place the order — market orders only for now; limit orders need a price param.
    if (orderType === 'limit') {
      return new Response(JSON.stringify({ error: 'الأوامر المحددة (Limit) غير مدعومة بعد — استخدم أوامر السوق.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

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
    const lotFilter = info?.symbols?.[0]?.filters?.find((f: { filterType: string }) => f.filterType === 'LOT_SIZE');
    const stepSize = Number(lotFilter?.stepSize ?? 0.0001);
    let baseQty = quantity / marketPrice;
    baseQty = Math.floor(baseQty / stepSize) * stepSize;
    // Trim floating point noise to the step's decimals.
    const decimals = (String(lotFilter?.stepSize ?? '0.0001').split('.')[1] ?? '').length;
    baseQty = Number(baseQty.toFixed(decimals));
    if (baseQty <= 0) {
      await supabase.from('orders').insert({ platform_id: platformId, symbol, side, order_type: orderType, quantity, status: 'rejected', mode: 'live' });
      return new Response(
        JSON.stringify({ error: `الحجم صغير جدًا لـ ${symbol}. أدخل قيمة أكبر.` }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const result = await binancePlaceOrder({
      apiKey: platform.api_key ?? '',
      apiSecret: platform.api_secret ?? '',
      environment: platform.environment,
      symbol,
      side,
      quantity: baseQty,
    });

    // 6. Record the order + audit trail regardless of outcome.
    await supabase.from('orders').insert({
      platform_id: platformId,
      symbol,
      side,
      order_type: orderType,
      quantity,
      price: result.price ?? marketPrice,
      status: result.status === 'filled' ? 'filled' : result.status === 'rejected' ? 'rejected' : 'pending',
      mode: 'live',
    });

    await supabase.from('audit_logs').insert({
      category: 'orders',
      action: result.ok
        ? `أمر حقيقي منفّذ: ${side === 'buy' ? 'شراء' : 'بيع'} ${quantity}$ من ${symbol} على ${platform.name} (معرّف المنصة: ${result.exchangeOrderId})`
        : `فشل أمر حقيقي على ${symbol} عبر ${platform.name}: ${result.message}`,
      severity: result.ok ? 'critical' : 'warning',
      details: { baseQty, marketPrice, exchangeOrderId: result.exchangeOrderId ?? null },
    });

    if (result.ok) {
      await supabase.from('alerts').insert({
        title: 'أمر حقيقي منفّذ',
        message: `${side === 'buy' ? 'شراء' : 'بيع'} بقيمة ${quantity}$ من ${symbol} على ${platform.name}.`,
        severity: 'critical',
      });
      return new Response(JSON.stringify({ ok: true, message: result.message, exchangeOrderId: result.exchangeOrderId, price: result.price ?? marketPrice }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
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
