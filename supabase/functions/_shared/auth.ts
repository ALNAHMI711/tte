import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

/**
 * Edge Functions use the service role for database work, so they must verify
 * the caller themselves. A Supabase anon key is a valid JWT for verify_jwt,
 * but it is not an operator session and must never authorize these actions.
 */
export async function requireAdmin(req: Request): Promise<boolean> {
  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.startsWith('Bearer ')) return false;

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !anonKey) return false;

  const client = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authorization } },
  });
  const { data, error } = await client.auth.getUser();
  return !error && data.user?.app_metadata?.role === 'admin';
}

export function unauthorizedResponse(corsHeaders: Record<string, string>): Response {
  return new Response(
    JSON.stringify({ error: 'يلزم تسجيل الدخول بحساب إداري.' }),
    {
      status: 401,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    },
  );
}
