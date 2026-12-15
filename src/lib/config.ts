export interface SupabaseConfig {
  url: string;
  anonKey: string;
  errors: string[];
}

const PLACEHOLDER_VALUES = new Set([
  'your-project-ref.supabase.co',
  'your-supabase-anon-key',
  'ci-placeholder-anon-key',
  'missing-anon-key',
]);

function isLocalHostname(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
}

/**
 * Validate only browser-safe configuration. JWT payloads are not decoded for
 * authorization decisions in the browser; the real boundary remains Supabase
 * Auth + RLS + Edge Function admin checks.
 */
export function validateSupabaseConfig(
  rawUrl: string | undefined,
  rawAnonKey: string | undefined,
): SupabaseConfig {
  const url = rawUrl?.trim() ?? '';
  const anonKey = rawAnonKey?.trim() ?? '';
  const errors: string[] = [];

  if (!url) {
    errors.push('VITE_SUPABASE_URL غير مضبوط.');
  } else if (PLACEHOLDER_VALUES.has(url) || url.includes('your-project-ref')) {
    errors.push('VITE_SUPABASE_URL ما يزال قيمة مثال؛ استبدله بعنوان مشروع Supabase الحقيقي.');
  } else {
    try {
      const parsed = new URL(url);
      const localHttp = parsed.protocol === 'http:' && isLocalHostname(parsed.hostname);
      if (parsed.protocol !== 'https:' && !localHttp) {
        errors.push('VITE_SUPABASE_URL يجب أن يستخدم HTTPS (أو HTTP على localhost أثناء التطوير فقط).');
      }
      if (parsed.username || parsed.password) {
        errors.push('VITE_SUPABASE_URL يجب ألا يحتوي على اسم مستخدم أو كلمة مرور.');
      }
      if (parsed.pathname !== '/' && parsed.pathname !== '') {
        errors.push('VITE_SUPABASE_URL يجب أن يكون أصل المشروع فقط دون مسار إضافي.');
      }
    } catch {
      errors.push('VITE_SUPABASE_URL ليس عنوان URL صالحًا.');
    }
  }

  if (!anonKey) {
    errors.push('VITE_SUPABASE_ANON_KEY غير مضبوط.');
  } else if (PLACEHOLDER_VALUES.has(anonKey)) {
    errors.push('VITE_SUPABASE_ANON_KEY ما يزال قيمة مثال؛ استبدله بالمفتاح العام للمشروع.');
  } else if (anonKey.length < 20 || /\s/.test(anonKey)) {
    errors.push('VITE_SUPABASE_ANON_KEY يبدو غير مكتمل أو يحتوي على مسافات.');
  }

  return { url: url.replace(/\/$/, ''), anonKey, errors };
}
