import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdmin, unauthorizedResponse } from '../_shared/auth.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

// Outbound calls are restricted to these allowlisted hosts.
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

interface CheckResult {
  ok: boolean;
  status: 'connected' | 'error';
  message: string;
}

async function checkBinance(
  apiKey: string,
  apiSecret: string,
  environment: 'testnet' | 'live'
): Promise<CheckResult> {
  const host = environment === 'live' ? 'api.binance.com' : 'testnet.binance.vision';
  if (!ALLOWED_HOSTS.has(host)) {
    return { ok: false, status: 'error', message: 'مضيف غير مسموح.' };
  }

  try {
    if (!apiKey || !apiSecret) {
      return { ok: false, status: 'error', message: 'المفاتيح غير مُدخلة.' };
    }

    // Step 1: unauthenticated ping — network reachability only.
    const pingRes = await fetch(`https://${host}/api/v3/ping`, { signal: AbortSignal.timeout(8000) });
    if (!pingRes.ok) {
      return { ok: false, status: 'error', message: `الخادم غير مستجيب (HTTP ${pingRes.status}).` };
    }

    // Step 2: signed account request — proves the key + secret are valid and trade perms exist.
    const timestamp = Date.now();
    const query = `timestamp=${timestamp}&recvWindow=5000`;
    const signature = await hmacSha256Hex(apiSecret, query);
    const accountRes = await fetch(`https://${host}/api/v3/account?${query}&signature=${signature}`, {
      headers: { 'X-MBX-APIKEY': apiKey },
      signal: AbortSignal.timeout(8000),
    });

    if (accountRes.status === 401 || accountRes.status === 403) {
      return { ok: false, status: 'error', message: 'المفاتيح مرفوضة (غير صالحة أو بدون صلاحية مناسبة).' };
    }
    if (accountRes.status === 418 || accountRes.status === 429) {
      return { ok: false, status: 'error', message: 'تم تجاوز حد الطلبات مؤقتًا، أعد المحاولة لاحقًا.' };
    }
    if (!accountRes.ok) {
      return { ok: false, status: 'error', message: `فشل التحقق من الحساب (HTTP ${accountRes.status}).` };
    }

    const account = await accountRes.json();
    if (!account || typeof account.canTrade !== 'boolean') {
      return { ok: false, status: 'error', message: 'استجابة غير متوقعة من المنصة.' };
    }
    if (!account.canTrade) {
      return { ok: false, status: 'error', message: 'المفتاح متصل لكن صلاحية التداول مُعطّلة على المنصة.' };
    }

    return { ok: true, status: 'connected', message: 'المفاتيح صالحة وصلاحية التداول فعّالة.' };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'TimeoutError' ? 'انتهت مهلة الاتصال.' : 'فشل الاتصال بالمنصة.';
    return { ok: false, status: 'error', message: msg };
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

    const { platform_id: platformId } = await req.json().catch(() => ({ platform_id: null }));
    if (!platformId) {
      return new Response(JSON.stringify({ error: 'معرّف المنصة مطلوب' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: platform, error } = await supabase
      .from('platforms')
      .select('id, name, exchange, environment, api_key, api_secret, read_perm, trade_perm')
      .eq('id', platformId)
      .maybeSingle();
    if (error || !platform) {
      return new Response(JSON.stringify({ error: 'المنصة غير موجودة' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await supabase.from('platforms').update({ connection_status: 'testing' }).eq('id', platformId);

    let result: CheckResult;
    if (platform.exchange === 'binance') {
      result = await checkBinance(platform.api_key ?? '', platform.api_secret ?? '', platform.environment);
    } else {
      // Manual platforms: no server-side protocol to test against.
      result = {
        ok: Boolean(platform.api_key),
        status: platform.api_key ? 'connected' : 'error',
        message: platform.api_key
          ? 'منصة يدوية: تسجيل المفتاح موجود (لا يوجد بروتوكول فحص مباشر).'
          : 'المفاتيح غير مُدخلة.',
      };
    }

    await supabase
      .from('platforms')
      .update({
        connection_status: result.status,
        last_checked_at: new Date().toISOString(),
        last_check_error: result.ok ? null : result.message,
      })
      .eq('id', platformId);

    await supabase.from('audit_logs').insert({
      category: 'platforms',
      action: `فحص اتصال حقيقي للمنصة ${platform.name}: ${result.message}`,
      severity: result.ok ? 'info' : 'warning',
    });

    return new Response(JSON.stringify({ ok: result.ok, message: result.message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'خطأ غير معروف' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
