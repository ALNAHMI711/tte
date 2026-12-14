/*
# Secure single-operator access

The original single-tenant migration granted anonymous CRUD on every table.
That exposed exchange API secrets, the admin-PIN hash/salt, risk limits, and
live-trading state to anyone who knew the public Supabase URL and anon key.

This migration makes the console admin-only:
- RLS policies require an authenticated user whose app_metadata.role = admin.
- Anonymous table privileges are revoked.
- The browser can insert/update a platform API secret but cannot select it.
- The browser cannot select the admin-PIN hash, salt, attempts, or lock time.
- Audit logs remain append-only for the operator role.
- A still-default admin PIN (2468, published in the previous migration) is
  invalidated; the authenticated admin creates a new PIN in the UI.
- Withdraw permission is constrained to false at the database layer.

Before applying: create the operator in Supabase Auth, disable public sign-up,
and set that user's app_metadata to {"role":"admin"}.
*/

CREATE OR REPLACE FUNCTION public.is_tte_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public, auth
AS $$
  SELECT coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

REVOKE ALL ON FUNCTION public.is_tte_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_tte_admin() TO authenticated, service_role;

DO $$
DECLARE
  t text;
  policy_record record;
  tables text[] := ARRAY[
    'system_state', 'platforms', 'markets', 'candles', 'strategies',
    'ai_signals', 'risk_limits', 'orders', 'paper_accounts',
    'paper_positions', 'audit_logs', 'alerts', 'security_settings',
    'github_updates', 'price_alerts'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);

    FOR policy_record IN
      SELECT policyname
      FROM pg_policies
      WHERE schemaname = 'public' AND tablename = t
    LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_record.policyname, t);
    END LOOP;

    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_tte_admin())',
      'admin_select_' || t, t
    );
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_tte_admin())',
      'admin_insert_' || t, t
    );

    IF t <> 'audit_logs' THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.is_tte_admin()) WITH CHECK (public.is_tte_admin())',
        'admin_update_' || t, t
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_tte_admin())',
        'admin_delete_' || t, t
      );
    END IF;

    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO service_role', t);
  END LOOP;
END $$;

-- Ordinary operator tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.markets,
  public.candles,
  public.strategies,
  public.ai_signals,
  public.risk_limits,
  public.orders,
  public.paper_accounts,
  public.paper_positions,
  public.alerts,
  public.security_settings,
  public.github_updates,
  public.price_alerts
TO authenticated;

-- Append-only audit trail.
GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;

-- System state: never expose PIN verification material to the browser.
GRANT SELECT (id, mode, kill_switch, live_trading_enabled, updated_at)
  ON TABLE public.system_state TO authenticated;
GRANT INSERT (id, mode, kill_switch, live_trading_enabled, updated_at)
  ON TABLE public.system_state TO authenticated;
GRANT UPDATE (mode, kill_switch, live_trading_enabled, updated_at)
  ON TABLE public.system_state TO authenticated;

-- Platforms: the secret is write-only from the browser. Edge Functions read it
-- with the service role after verifying the caller is the admin operator.
GRANT SELECT (
  id, name, api_key, environment, read_perm, trade_perm, withdraw_perm,
  connection_status, exchange, last_check_error, last_checked_at, created_at
) ON TABLE public.platforms TO authenticated;
GRANT INSERT (
  id, name, api_key, api_secret, environment, read_perm, trade_perm,
  withdraw_perm, connection_status, exchange, last_check_error,
  last_checked_at, created_at
) ON TABLE public.platforms TO authenticated;
GRANT UPDATE (
  name, api_key, api_secret, environment, read_perm, trade_perm,
  withdraw_perm, connection_status, exchange, last_check_error,
  last_checked_at
) ON TABLE public.platforms TO authenticated;
GRANT DELETE ON TABLE public.platforms TO authenticated;

-- The product rule is absolute: exchange keys must never have withdraw access.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'platforms_withdraw_perm_always_false'
      AND conrelid = 'public.platforms'::regclass
  ) THEN
    ALTER TABLE public.platforms
      ADD CONSTRAINT platforms_withdraw_perm_always_false
      CHECK (withdraw_perm = false) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.platforms
  VALIDATE CONSTRAINT platforms_withdraw_perm_always_false;

-- Invalidate only the published default PIN. A PIN the operator already
-- changed is preserved.
UPDATE public.system_state
SET
  admin_pin_hash = NULL,
  admin_pin_salt = NULL,
  admin_pin_attempts = 0,
  admin_pin_locked_until = NULL
WHERE id = 1
  AND admin_pin_salt IS NOT NULL
  AND admin_pin_hash = encode(digest('2468:' || admin_pin_salt, 'sha256'), 'hex');
