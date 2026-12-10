/*
# Four new features: limit orders, price alerts, auto-copy trading, indicator support

1. New Tables
- `price_alerts` — price alert rules: symbol, condition ('above'|'below'), target_price, active flag, triggered_at timestamp, created_at. The market-data edge function checks pending alerts against the live price each time the dashboard refreshes market data, marks them triggered and inserts a row into `alerts`.
2. Modified Tables
- `strategies`: add `auto_copy` boolean (default false) — when true, an approved AI signal linked to this strategy automatically places a paper order.
- `orders`: no change needed (order_type 'limit' and price column already exist from the initial schema).
3. Security
- RLS enabled on price_alerts; CRUD granted to anon, authenticated (single-tenant operator console, same model as the rest); service_role granted for edge functions.
4. Important Notes
- Nothing destructive; purely additive.
*/

CREATE TABLE IF NOT EXISTS price_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL,
  condition text NOT NULL CHECK (condition IN ('above','below')),
  target_price numeric NOT NULL,
  active boolean NOT NULL DEFAULT true,
  triggered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE price_alerts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tenant_read_price_alerts" ON price_alerts;
CREATE POLICY "tenant_read_price_alerts" ON price_alerts FOR SELECT
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "tenant_insert_price_alerts" ON price_alerts;
CREATE POLICY "tenant_insert_price_alerts" ON price_alerts FOR INSERT
TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "tenant_update_price_alerts" ON price_alerts;
CREATE POLICY "tenant_update_price_alerts" ON price_alerts FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "tenant_delete_price_alerts" ON price_alerts;
CREATE POLICY "tenant_delete_price_alerts" ON price_alerts FOR DELETE
TO anon, authenticated USING (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON price_alerts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON price_alerts TO service_role;

ALTER TABLE strategies ADD COLUMN IF NOT EXISTS auto_copy boolean NOT NULL DEFAULT false;
