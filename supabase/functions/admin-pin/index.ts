import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import { requireAdmin, unauthorizedResponse } from '../_shared/auth.ts';
import { hashAdminPin, isValidAdminPin, verifyAdminPin } from '../_shared/validation.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 5;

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
    const action = body.action as 'status' | 'verify' | 'change' | 'setup';

    const { data: state, error: stateErr } = await supabase
      .from('system_state')
      .select('admin_pin_hash, admin_pin_salt, admin_pin_attempts, admin_pin_locked_until')
      .eq('id', 1)
      .maybeSingle();
    if (stateErr || !state) {
      return new Response(JSON.stringify({ error: 'تعذر قراءة حالة النظام' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const pinConfigured = Boolean(state.admin_pin_hash && state.admin_pin_salt);
    if (action === 'status') {
      return new Response(JSON.stringify({ ok: true, setup_required: !pinConfigured }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!pinConfigured && action !== 'setup') {
      return new Response(
        JSON.stringify({ error: 'لم يُضبط رمز إداري بعد.', setup_required: true }),
        { status: 409, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    if (pinConfigured && action === 'setup') {
      return new Response(JSON.stringify({ error: 'الرمز الإداري مضبوط مسبقًا.' }), {
        status: 409,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Lockout check
    if (state.admin_pin_locked_until && new Date(state.admin_pin_locked_until) > new Date()) {
      return new Response(
        JSON.stringify({ error: 'تم قفل التحقق مؤقتًا بسبب محاولات فاشلة متكررة. حاول بعد قليل.' }),
        { status: 429, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const verifyPin = (pin: string) =>
      verifyAdminPin(pin, String(state.admin_pin_hash), String(state.admin_pin_salt));

    const registerFailure = async () => {
      const attempts = (state.admin_pin_attempts ?? 0) + 1;
      const patch: Record<string, unknown> = { admin_pin_attempts: attempts };
      if (attempts >= MAX_ATTEMPTS) {
        patch.admin_pin_locked_until = new Date(Date.now() + LOCK_MINUTES * 60_000).toISOString();
        patch.admin_pin_attempts = 0;
        await supabase.from('audit_logs').insert({
          category: 'security',
          action: `قفل التحقق الإداري 5 دقائق بعد ${MAX_ATTEMPTS} محاولات فاشلة`,
          severity: 'critical',
        });
      }
      await supabase.from('system_state').update(patch).eq('id', 1);
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: `محاولة تحقق إداري فاشلة (${attempts}/${MAX_ATTEMPTS})`,
        severity: 'warning',
      });
    };

    if (action === 'verify') {
      const pin = String(body.pin ?? '');
      const { ok, needsUpgrade } = await verifyPin(pin);
      if (!ok) {
        await registerFailure();
        return new Response(JSON.stringify({ error: 'رمز التحقق غير صحيح.' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      // Transparently re-hash legacy SHA-256 PIN hashes with PBKDF2.
      const patch: Record<string, unknown> = { admin_pin_attempts: 0 };
      if (needsUpgrade) {
        patch.admin_pin_hash = await hashAdminPin(pin, String(state.admin_pin_salt));
      }
      await supabase.from('system_state').update(patch).eq('id', 1);
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: 'تحقق إداري ناجح عبر الخادم',
        severity: 'critical',
      });
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'setup') {
      const newPin = String(body.new_pin ?? '');
      if (!isValidAdminPin(newPin)) {
        return new Response(
          JSON.stringify({ error: 'الرمز الجديد يجب أن يكون من 4 إلى 8 أرقام.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const saltHex = [...salt].map((b) => b.toString(16).padStart(2, '0')).join('');
      const newHash = await hashAdminPin(newPin, saltHex);
      await supabase
        .from('system_state')
        .update({
          admin_pin_hash: newHash,
          admin_pin_salt: saltHex,
          admin_pin_attempts: 0,
          admin_pin_locked_until: null,
        })
        .eq('id', 1);
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: 'تم إنشاء رمز الدخول الإداري لأول مرة',
        severity: 'critical',
      });
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (action === 'change') {
      const { ok: currentOk } = await verifyPin(String(body.current_pin ?? ''));
      if (!currentOk) {
        await registerFailure();
        return new Response(JSON.stringify({ error: 'الرمز الحالي غير صحيح.' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const newPin = String(body.new_pin ?? '');
      if (!isValidAdminPin(newPin)) {
        return new Response(
          JSON.stringify({ error: 'الرمز الجديد يجب أن يكون من 4 إلى 8 أرقام.' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      const salt = crypto.getRandomValues(new Uint8Array(16));
      const saltHex = [...salt].map((b) => b.toString(16).padStart(2, '0')).join('');
      const newHash = await hashAdminPin(newPin, saltHex);
      await supabase
        .from('system_state')
        .update({
          admin_pin_hash: newHash,
          admin_pin_salt: saltHex,
          admin_pin_attempts: 0,
          admin_pin_locked_until: null,
        })
        .eq('id', 1);
      await supabase.from('audit_logs').insert({
        category: 'security',
        action: 'تم تغيير رمز الدخول الإداري',
        severity: 'critical',
      });
      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: 'إجراء غير معروف' }), {
      status: 400,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'خطأ غير معروف' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
