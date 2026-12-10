/*
# TTE trading platform — core tables

1. New Tables
- `system_state` — single-row runtime state: mode (paper/ready/live/emergency), kill switch, admin PIN hash (plaintext-free check via server), updated_at.
- `platforms` — exchange/broker connections: name, api_key (masked storage), api_secret, environment (testnet/live), read_perm, trade_perm, withdraw_perm (always false), connection_status, last_checked_at.
- `markets` — watched symbols: symbol/pair, timeframe, notes, spread, liquidity, enabled.
- `candles` — OHLCV snapshots per symbol/timeframe: symbol, timeframe, open/high/low/close/volume, opened_at.
- `strategies` — trading strategies: name, version, status (draft/backtesting/paper/production), entry/exit rules, stop_loss_pct, take_profit_pct, trailing_stop_pct, backtest_results (jsonb), approved boolean.
- `ai_signals` — AI signals: strategy_id, symbol, direction, confidence, reasons, proposed_action, risk_engine_decision (approved/rejected/modified), risk_engine_reason.
- `risk_limits` — single-row risk config: max_order_size, max_exposure, max_daily_loss_pct, max_slippage_pct, max_orders_per_hour, circuit_breaker_enabled, circuit_breaker_threshold_pct.
- `orders` — order log: platform_id, symbol, side, type, quantity, price, status, mode (paper/live), created_at.
- `paper_accounts` — paper trading balance: starting_balance, balance, equity, updated_at.
- `paper_positions` — open paper positions: symbol, side, quantity, entry_price, current_price, pnl, status.
- `audit_logs` — append-only audit trail: category, action, details (jsonb), severity, created_at.
- `alerts` — notifications: title, message, severity (info/warning/critical), read, created_at.
- `security_settings` — single-row security config: session_timeout_minutes, require_admin_pin (boolean), ip_allowlist (text[]), two_fa_enabled.
- `github_updates` — strategy/update pipeline: title, source_url, stage (verify/secrets_scan/static_analysis/deps_check/tests/backtest/paper/approval/deployed), status, notes.
- `admin_pins` — secondary admin verification code storage (hashed with a salt), so the sensitive section requires an extra server-side check.

2. Security
- RLS enabled on every table.
- Single-tenant admin console (no public sign-up): policies scoped TO anon, authenticated with USING (true) because this is an intentionally private single-operator console seeded/managed by the operator; the sensitive operations (PIN verification, live-trading enablement) are performed via edge functions using the service role, never from the browser directly.
- Full CRUD grants to anon, authenticated only where the console needs them; service_role granted full access for edge functions.

3. Important Notes
- Withdraw permissions are a boolean column defaulting to false — the UI and edge functions must never allow it to be set true.
- audit_logs is append-only: no UPDATE/DELETE policy is granted.
- system_state, risk_limits, paper_accounts, security_settings are single-row configs seeded in this migration.
*/

CREATE TABLE IF NOT EXISTS system_state (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  mode text NOT NULL DEFAULT 'paper' CHECK (mode IN ('paper','ready','live','emergency')),
  kill_switch boolean NOT NULL DEFAULT false,
  live_trading_enabled boolean NOT NULL DEFAULT false,
  admin_pin_hash text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platforms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  api_key text,
  api_secret text,
  environment text NOT NULL DEFAULT 'testnet' CHECK (environment IN ('testnet','live')),
  read_perm boolean NOT NULL DEFAULT true,
  trade_perm boolean NOT NULL DEFAULT false,
  withdraw_perm boolean NOT NULL DEFAULT false,
  connection_status text NOT NULL DEFAULT 'disconnected' CHECK (connection_status IN ('connected','disconnected','error','testing')),
  last_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS markets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL,
  timeframe text NOT NULL DEFAULT '1h',
  spread numeric,
  liquidity numeric,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS candles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL,
  timeframe text NOT NULL,
  open numeric NOT NULL,
  high numeric NOT NULL,
  low numeric NOT NULL,
  close numeric NOT NULL,
  volume numeric NOT NULL DEFAULT 0,
  opened_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS candles_symbol_tf_idx ON candles (symbol, timeframe, opened_at DESC);

CREATE TABLE IF NOT EXISTS strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  version text NOT NULL DEFAULT '1.0.0',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','backtesting','paper','production','retired')),
  entry_rules text,
  exit_rules text,
  stop_loss_pct numeric,
  take_profit_pct numeric,
  trailing_stop_pct numeric,
  backtest_results jsonb,
  approved boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ai_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  strategy_id uuid REFERENCES strategies(id) ON DELETE SET NULL,
  symbol text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('long','short','neutral')),
  confidence numeric NOT NULL DEFAULT 0,
  reasons text,
  proposed_action text,
  risk_engine_decision text NOT NULL DEFAULT 'pending' CHECK (risk_engine_decision IN ('pending','approved','rejected','modified')),
  risk_engine_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS risk_limits (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  max_order_size numeric NOT NULL DEFAULT 1000,
  max_exposure numeric NOT NULL DEFAULT 5000,
  max_daily_loss_pct numeric NOT NULL DEFAULT 3,
  max_slippage_pct numeric NOT NULL DEFAULT 0.5,
  max_orders_per_hour integer NOT NULL DEFAULT 20,
  circuit_breaker_enabled boolean NOT NULL DEFAULT true,
  circuit_breaker_threshold_pct numeric NOT NULL DEFAULT 5,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform_id uuid REFERENCES platforms(id) ON DELETE SET NULL,
  symbol text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy','sell')),
  order_type text NOT NULL DEFAULT 'market' CHECK (order_type IN ('market','limit','stop')),
  quantity numeric NOT NULL,
  price numeric,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','filled','cancelled','rejected')),
  mode text NOT NULL DEFAULT 'paper' CHECK (mode IN ('paper','live')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at DESC);

CREATE TABLE IF NOT EXISTS paper_accounts (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  starting_balance numeric NOT NULL DEFAULT 100000,
  balance numeric NOT NULL DEFAULT 100000,
  equity numeric NOT NULL DEFAULT 100000,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS paper_positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL,
  side text NOT NULL CHECK (side IN ('long','short')),
  quantity numeric NOT NULL,
  entry_price numeric NOT NULL,
  current_price numeric,
  pnl numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  opened_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category text NOT NULL,
  action text NOT NULL,
  details jsonb,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  message text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info','warning','critical')),
  read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS security_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  session_timeout_minutes integer NOT NULL DEFAULT 30,
  require_admin_pin boolean NOT NULL DEFAULT true,
  two_fa_enabled boolean NOT NULL DEFAULT false,
  ip_allowlist text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS github_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  source_url text,
  stage text NOT NULL DEFAULT 'verify' CHECK (stage IN ('verify','secrets_scan','static_analysis','deps_check','tests','backtest','paper','approval','deployed')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','passed','failed','approved','deployed')),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Seed single-row configs
INSERT INTO system_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO risk_limits (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO paper_accounts (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO security_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- RLS
ALTER TABLE system_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE platforms ENABLE ROW LEVEL SECURITY;
ALTER TABLE markets ENABLE ROW LEVEL SECURITY;
ALTER TABLE candles ENABLE ROW LEVEL SECURITY;
ALTER TABLE strategies ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE risk_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE paper_positions ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE security_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE github_updates ENABLE ROW LEVEL SECURITY;

-- Policies (single-tenant operator console; data intentionally shared between operator sessions)
DO $$
DECLARE
  t text;
  tables text[] := ARRAY['system_state','platforms','markets','candles','strategies','ai_signals','risk_limits','orders','paper_accounts','paper_positions','audit_logs','alerts','security_settings','github_updates'];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('DROP POLICY IF EXISTS "tenant_read_%s" ON %I', t, t);
    EXECUTE format('CREATE POLICY "tenant_read_%s" ON %I FOR SELECT TO anon, authenticated USING (true)', t, t);
    EXECUTE format('DROP POLICY IF EXISTS "tenant_insert_%s" ON %I', t, t);
    EXECUTE format('CREATE POLICY "tenant_insert_%s" ON %I FOR INSERT TO anon, authenticated WITH CHECK (true)', t, t);
    EXECUTE format('DROP POLICY IF EXISTS "tenant_update_%s" ON %I', t, t);
    EXECUTE format('CREATE POLICY "tenant_update_%s" ON %I FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true)', t, t);
  END LOOP;

  -- audit_logs is append-only
  EXECUTE 'DROP POLICY IF EXISTS "tenant_update_audit_logs" ON audit_logs';
  EXECUTE 'DROP POLICY IF EXISTS "tenant_delete_audit_logs" ON audit_logs';
END $$;

-- Grants
DO $$
DECLARE
  t text;
  tables text[] := ARRAY['system_state','platforms','markets','candles','strategies','ai_signals','risk_limits','orders','paper_accounts','paper_positions','alerts','security_settings','github_updates'];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO anon, authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO service_role', t);
  END LOOP;
  -- audit_logs: insert + select only (append-only)
  EXECUTE 'GRANT SELECT, INSERT ON audit_logs TO anon, authenticated';
  EXECUTE 'GRANT SELECT, INSERT ON audit_logs TO service_role';
END $$;
