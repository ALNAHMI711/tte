/*
# Paper atomic ledger + hardened risk gates

Consolidates the useful ideas from the old feat/paper-atomic-ledger branch
(deterministic risk gates, idempotent paper ledger, fail-closed exposure)
into the current React/Supabase architecture. The old Python/SQLite runtime
is intentionally NOT imported; Supabase remains the single authority.

What this migration does:
- Adds weekly-loss, max-open-positions, per-symbol exposure, risk-per-trade
  and minimum reward:risk limits to risk_limits (additive, safe defaults).
- Adds client_order_id (idempotency), stop-loss and take-profit prices to
  paper_positions.
- Creates paper_ledger: an append-only event log. The browser role can only
  SELECT it; rows are written exclusively by the RPCs below.
- open_paper_position / close_paper_position / reset_paper_account RPCs run
  the whole state change (position + account balance + ledger + audit) in
  one transaction, re-checking every risk gate server-side under row locks.
  Retrying with the same client_order_id returns the original position
  instead of opening a duplicate.
- Direct browser INSERT/DELETE on paper_positions and balance writes on
  paper_accounts are revoked, so the RPCs are the only write path for
  opening/closing/resetting. Price refresh may still update
  current_price/pnl and account equity.

Safety / ordering:
- Apply AFTER 20261212000000_secure_operator_access.sql (is_tte_admin must
  exist) and deploy the matching frontend at the same time: older frontends
  that insert into paper_positions directly will be rejected by design.
- No live-trading behaviour changes. No secrets are touched.
- Daily-loss gate uses the database day boundary (UTC); weekly uses a
  rolling 7-day window.
*/

-- ---------------------------------------------------------------------------
-- New risk limits (additive columns with conservative defaults)
-- ---------------------------------------------------------------------------
ALTER TABLE public.risk_limits
  ADD COLUMN IF NOT EXISTS max_weekly_loss_pct numeric NOT NULL DEFAULT 6,
  ADD COLUMN IF NOT EXISTS max_open_positions integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS max_symbol_exposure_pct numeric NOT NULL DEFAULT 40,
  ADD COLUMN IF NOT EXISTS risk_per_trade_pct numeric NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS min_reward_risk numeric NOT NULL DEFAULT 1.5;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_limits_weekly_loss_range') THEN
    ALTER TABLE public.risk_limits ADD CONSTRAINT risk_limits_weekly_loss_range
      CHECK (max_weekly_loss_pct > 0 AND max_weekly_loss_pct <= 100) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_limits_open_positions_range') THEN
    ALTER TABLE public.risk_limits ADD CONSTRAINT risk_limits_open_positions_range
      CHECK (max_open_positions >= 1 AND max_open_positions <= 100) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_limits_symbol_exposure_range') THEN
    ALTER TABLE public.risk_limits ADD CONSTRAINT risk_limits_symbol_exposure_range
      CHECK (max_symbol_exposure_pct > 0 AND max_symbol_exposure_pct <= 100) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_limits_risk_per_trade_range') THEN
    ALTER TABLE public.risk_limits ADD CONSTRAINT risk_limits_risk_per_trade_range
      CHECK (risk_per_trade_pct > 0 AND risk_per_trade_pct <= 10) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'risk_limits_min_reward_risk_range') THEN
    ALTER TABLE public.risk_limits ADD CONSTRAINT risk_limits_min_reward_risk_range
      CHECK (min_reward_risk > 0 AND min_reward_risk <= 20) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Paper position idempotency + protective prices
-- ---------------------------------------------------------------------------
ALTER TABLE public.paper_positions
  ADD COLUMN IF NOT EXISTS client_order_id text,
  ADD COLUMN IF NOT EXISTS stop_loss_price numeric,
  ADD COLUMN IF NOT EXISTS take_profit_price numeric;

CREATE UNIQUE INDEX IF NOT EXISTS paper_positions_client_order_id_key
  ON public.paper_positions (client_order_id)
  WHERE client_order_id IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'paper_positions_positive_amounts') THEN
    ALTER TABLE public.paper_positions ADD CONSTRAINT paper_positions_positive_amounts
      CHECK (quantity > 0 AND entry_price > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'paper_positions_protective_prices') THEN
    ALTER TABLE public.paper_positions ADD CONSTRAINT paper_positions_protective_prices
      CHECK (
        (stop_loss_price IS NULL OR stop_loss_price > 0) AND
        (take_profit_price IS NULL OR take_profit_price > 0)
      ) NOT VALID;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Append-only paper ledger
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.paper_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  position_id uuid REFERENCES public.paper_positions(id) ON DELETE SET NULL,
  client_order_id text UNIQUE,
  event_type text NOT NULL CHECK (event_type IN ('open', 'close', 'reset')),
  symbol text,
  side text CHECK (side IS NULL OR side IN ('long', 'short')),
  quantity numeric,
  price numeric,
  pnl numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS paper_ledger_created_idx
  ON public.paper_ledger (created_at DESC);
CREATE INDEX IF NOT EXISTS paper_ledger_position_idx
  ON public.paper_ledger (position_id);

ALTER TABLE public.paper_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admin_select_paper_ledger ON public.paper_ledger;
CREATE POLICY admin_select_paper_ledger
  ON public.paper_ledger FOR SELECT TO authenticated
  USING (public.is_tte_admin());

REVOKE ALL ON TABLE public.paper_ledger FROM anon, authenticated;
GRANT SELECT ON TABLE public.paper_ledger TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.paper_ledger TO service_role;

-- ---------------------------------------------------------------------------
-- Atomic open: risk gates + position + ledger + audit in one transaction
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.open_paper_position(
  p_symbol text,
  p_side text,
  p_quantity numeric,
  p_entry_price numeric,
  p_client_order_id text,
  p_stop_loss_price numeric DEFAULT NULL,
  p_take_profit_price numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.paper_accounts%ROWTYPE;
  v_limits public.risk_limits%ROWTYPE;
  v_state public.system_state%ROWTYPE;
  v_existing public.paper_positions%ROWTYPE;
  v_position public.paper_positions%ROWTYPE;
  v_open_count integer;
  v_open_exposure numeric;
  v_symbol_exposure numeric;
  v_unvalued integer;
  v_daily_loss numeric;
  v_weekly_loss numeric;
  v_planned_risk numeric;
  v_reward_risk numeric;
BEGIN
  IF NOT public.is_tte_admin() THEN
    RAISE EXCEPTION 'admin operator required' USING ERRCODE = '42501';
  END IF;
  IF p_symbol !~ '^[A-Z0-9]{5,20}$' THEN
    RAISE EXCEPTION 'invalid symbol';
  END IF;
  IF p_side NOT IN ('long', 'short') THEN
    RAISE EXCEPTION 'invalid side';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 OR p_entry_price IS NULL OR p_entry_price <= 0 THEN
    RAISE EXCEPTION 'quantity and entry price must be positive';
  END IF;
  IF p_client_order_id IS NULL OR length(p_client_order_id) < 8 OR length(p_client_order_id) > 128 THEN
    RAISE EXCEPTION 'client_order_id must be 8-128 characters';
  END IF;

  -- Consistent lock order for every paper mutation: account, limits, state.
  SELECT * INTO v_account FROM public.paper_accounts WHERE id = 1 FOR UPDATE;
  SELECT * INTO v_limits FROM public.risk_limits WHERE id = 1 FOR UPDATE;
  SELECT * INTO v_state FROM public.system_state WHERE id = 1 FOR UPDATE;
  IF v_account.id IS NULL OR v_limits.id IS NULL OR v_state.id IS NULL THEN
    RAISE EXCEPTION 'paper account, risk limits or system state is not seeded';
  END IF;

  -- Idempotent retry: same client order id returns the original position.
  SELECT * INTO v_existing
  FROM public.paper_positions
  WHERE client_order_id = p_client_order_id;
  IF v_existing.id IS NOT NULL THEN
    IF v_existing.symbol <> p_symbol OR v_existing.side <> p_side
       OR v_existing.quantity <> p_quantity OR v_existing.entry_price <> p_entry_price THEN
      RAISE EXCEPTION 'client_order_id was already used with different parameters';
    END IF;
    RETURN to_jsonb(v_existing);
  END IF;

  IF v_state.kill_switch OR v_state.mode = 'emergency' THEN
    RAISE EXCEPTION 'kill switch or emergency mode is active';
  END IF;
  IF v_account.equity <= 0 THEN
    RAISE EXCEPTION 'paper account equity must be positive';
  END IF;

  -- Protective prices and planned risk / reward:risk.
  IF p_stop_loss_price IS NOT NULL THEN
    IF p_stop_loss_price <= 0 THEN
      RAISE EXCEPTION 'stop loss price must be positive';
    END IF;
    IF p_side = 'long' AND p_stop_loss_price >= p_entry_price THEN
      RAISE EXCEPTION 'long stop loss must be below entry price';
    END IF;
    IF p_side = 'short' AND p_stop_loss_price <= p_entry_price THEN
      RAISE EXCEPTION 'short stop loss must be above entry price';
    END IF;
    v_planned_risk := p_quantity * abs(p_entry_price - p_stop_loss_price) / p_entry_price;
    IF v_planned_risk > v_account.equity * v_limits.risk_per_trade_pct / 100 THEN
      RAISE EXCEPTION 'planned loss at stop exceeds risk-per-trade limit';
    END IF;
  END IF;
  IF p_take_profit_price IS NOT NULL THEN
    IF p_take_profit_price <= 0 THEN
      RAISE EXCEPTION 'take profit price must be positive';
    END IF;
    IF p_side = 'long' AND p_take_profit_price <= p_entry_price THEN
      RAISE EXCEPTION 'long take profit must be above entry price';
    END IF;
    IF p_side = 'short' AND p_take_profit_price >= p_entry_price THEN
      RAISE EXCEPTION 'short take profit must be below entry price';
    END IF;
    IF v_planned_risk IS NOT NULL AND v_planned_risk > 0 THEN
      v_reward_risk :=
        (p_quantity * abs(p_take_profit_price - p_entry_price) / p_entry_price)
        / v_planned_risk;
      IF v_reward_risk < v_limits.min_reward_risk THEN
        RAISE EXCEPTION 'reward:risk % is below minimum %',
          round(v_reward_risk, 2), v_limits.min_reward_risk;
      END IF;
    END IF;
  END IF;

  -- Marked exposure. Fail closed if any open position cannot be valued:
  -- omitting it would understate exposure and bypass the limit.
  SELECT
    count(*),
    coalesce(sum(quantity * current_price / entry_price), 0),
    coalesce(sum(quantity * current_price / entry_price)
      FILTER (WHERE symbol = p_symbol), 0),
    count(*) FILTER (WHERE current_price IS NULL OR current_price <= 0)
  INTO v_open_count, v_open_exposure, v_symbol_exposure, v_unvalued
  FROM public.paper_positions
  WHERE status = 'open';

  IF v_unvalued > 0 THEN
    RAISE EXCEPTION 'an open position has no valid current price; refresh prices first';
  END IF;
  IF p_quantity > v_limits.max_order_size THEN
    RAISE EXCEPTION 'order exceeds max order size';
  END IF;
  IF v_open_exposure + p_quantity > v_limits.max_exposure THEN
    RAISE EXCEPTION 'open exposure limit reached';
  END IF;
  IF v_open_exposure + p_quantity > v_account.balance THEN
    RAISE EXCEPTION 'insufficient paper balance after open exposure';
  END IF;
  IF v_open_count >= v_limits.max_open_positions THEN
    RAISE EXCEPTION 'maximum open positions reached';
  END IF;
  IF v_symbol_exposure + p_quantity >
     v_account.equity * v_limits.max_symbol_exposure_pct / 100 THEN
    RAISE EXCEPTION 'per-symbol exposure limit reached';
  END IF;

  SELECT
    coalesce(abs(sum(least(pnl, 0))) FILTER (
      WHERE closed_at >= date_trunc('day', now())), 0),
    coalesce(abs(sum(least(pnl, 0))) FILTER (
      WHERE closed_at >= now() - interval '7 days'), 0)
  INTO v_daily_loss, v_weekly_loss
  FROM public.paper_positions
  WHERE status = 'closed';

  IF v_daily_loss >= v_account.equity * v_limits.max_daily_loss_pct / 100 THEN
    RAISE EXCEPTION 'daily loss limit reached';
  END IF;
  IF v_weekly_loss >= v_account.equity * v_limits.max_weekly_loss_pct / 100 THEN
    RAISE EXCEPTION 'weekly loss limit reached';
  END IF;

  INSERT INTO public.paper_positions (
    symbol, side, quantity, entry_price, current_price, pnl,
    client_order_id, stop_loss_price, take_profit_price
  ) VALUES (
    p_symbol, p_side, p_quantity, p_entry_price, p_entry_price, 0,
    p_client_order_id, p_stop_loss_price, p_take_profit_price
  )
  RETURNING * INTO v_position;

  INSERT INTO public.paper_ledger (
    position_id, client_order_id, event_type, symbol, side, quantity, price, pnl
  ) VALUES (
    v_position.id, p_client_order_id, 'open', p_symbol, p_side,
    p_quantity, p_entry_price, 0
  );

  INSERT INTO public.audit_logs (category, action, severity)
  VALUES (
    'paper',
    format('فتح صفقة تجريبية %s على %s بحجم %s$ عند سعر %s (دفتر ذري)',
      CASE WHEN p_side = 'long' THEN 'شراء' ELSE 'بيع' END,
      p_symbol, p_quantity, p_entry_price),
    'info'
  );

  RETURN to_jsonb(v_position);
END;
$$;

-- ---------------------------------------------------------------------------
-- Atomic close: pnl + position + balance/equity + ledger + audit together.
-- Closing an already-closed position is an idempotent no-op.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.close_paper_position(
  p_position_id uuid,
  p_exit_price numeric,
  p_client_order_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.paper_accounts%ROWTYPE;
  v_position public.paper_positions%ROWTYPE;
  v_pnl numeric;
  v_open_pnl numeric;
  v_ledger_position uuid;
BEGIN
  IF NOT public.is_tte_admin() THEN
    RAISE EXCEPTION 'admin operator required' USING ERRCODE = '42501';
  END IF;
  IF p_exit_price IS NULL OR p_exit_price <= 0 THEN
    RAISE EXCEPTION 'exit price must be positive';
  END IF;
  IF p_client_order_id IS NULL OR length(p_client_order_id) < 8 OR length(p_client_order_id) > 128 THEN
    RAISE EXCEPTION 'client_order_id must be 8-128 characters';
  END IF;

  SELECT * INTO v_account FROM public.paper_accounts WHERE id = 1 FOR UPDATE;
  SELECT * INTO v_position FROM public.paper_positions WHERE id = p_position_id FOR UPDATE;
  IF v_account.id IS NULL THEN
    RAISE EXCEPTION 'paper account is not seeded';
  END IF;
  IF v_position.id IS NULL THEN
    RAISE EXCEPTION 'paper position not found';
  END IF;

  SELECT position_id INTO v_ledger_position
  FROM public.paper_ledger
  WHERE client_order_id = p_client_order_id;
  IF v_ledger_position IS NOT NULL AND v_ledger_position <> p_position_id THEN
    RAISE EXCEPTION 'client_order_id was already used for another position';
  END IF;

  IF v_position.status = 'closed' THEN
    RETURN to_jsonb(v_position);
  END IF;

  v_pnl := v_position.quantity
    * (p_exit_price - v_position.entry_price) / v_position.entry_price
    * CASE WHEN v_position.side = 'long' THEN 1 ELSE -1 END;

  UPDATE public.paper_positions
  SET status = 'closed', current_price = p_exit_price, pnl = v_pnl,
      closed_at = now()
  WHERE id = p_position_id
  RETURNING * INTO v_position;

  SELECT coalesce(sum(pnl), 0) INTO v_open_pnl
  FROM public.paper_positions
  WHERE status = 'open';

  UPDATE public.paper_accounts
  SET balance = balance + v_pnl,
      equity = balance + v_pnl + v_open_pnl,
      updated_at = now()
  WHERE id = 1;

  INSERT INTO public.paper_ledger (
    position_id, client_order_id, event_type, symbol, side, quantity, price, pnl
  ) VALUES (
    v_position.id, p_client_order_id, 'close', v_position.symbol,
    v_position.side, v_position.quantity, p_exit_price, v_pnl
  )
  ON CONFLICT (client_order_id) DO NOTHING;

  INSERT INTO public.audit_logs (category, action, severity)
  VALUES (
    'paper',
    format('إغلاق صفقة %s عند سعر %s بنتيجة %s$ (دفتر ذري)',
      v_position.symbol, p_exit_price, round(v_pnl, 2)),
    'info'
  );

  RETURN to_jsonb(v_position);
END;
$$;

-- ---------------------------------------------------------------------------
-- Atomic reset of the paper account (open positions removed, history kept)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reset_paper_account()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_account public.paper_accounts%ROWTYPE;
  v_removed integer;
BEGIN
  IF NOT public.is_tte_admin() THEN
    RAISE EXCEPTION 'admin operator required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_account FROM public.paper_accounts WHERE id = 1 FOR UPDATE;
  IF v_account.id IS NULL THEN
    RAISE EXCEPTION 'paper account is not seeded';
  END IF;

  DELETE FROM public.paper_positions WHERE status = 'open';
  GET DIAGNOSTICS v_removed = ROW_COUNT;

  UPDATE public.paper_accounts
  SET starting_balance = 100000, balance = 100000, equity = 100000,
      updated_at = now()
  WHERE id = 1
  RETURNING * INTO v_account;

  INSERT INTO public.paper_ledger (event_type, quantity)
  VALUES ('reset', v_removed);

  INSERT INTO public.audit_logs (category, action, severity)
  VALUES ('paper', 'إعادة تعيين الحساب التجريبي (دفتر ذري)', 'warning');

  RETURN to_jsonb(v_account);
END;
$$;

REVOKE ALL ON FUNCTION public.open_paper_position(text, text, numeric, numeric, text, numeric, numeric)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.close_paper_position(uuid, numeric, text)
  FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reset_paper_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_paper_position(text, text, numeric, numeric, text, numeric, numeric)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.close_paper_position(uuid, numeric, text)
  TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reset_paper_account()
  TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Make the RPCs the only browser write path for paper state changes.
-- Price refresh keeps column-limited UPDATE; SELECT is unchanged (admin RLS).
-- ---------------------------------------------------------------------------
REVOKE INSERT, UPDATE, DELETE ON TABLE public.paper_positions FROM authenticated;
GRANT UPDATE (current_price, pnl) ON TABLE public.paper_positions TO authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.paper_accounts FROM authenticated;
GRANT UPDATE (equity, updated_at) ON TABLE public.paper_accounts TO authenticated;
