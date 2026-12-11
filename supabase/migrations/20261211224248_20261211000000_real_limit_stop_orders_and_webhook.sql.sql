/*
# Real Limit/Stop orders tracking + external webhook notifications

1. Summary
This migration extends the TTE trading platform to support REAL (live) Limit and
Stop orders on Binance — not just Market orders — to track those resting orders
until they execute, and to let the operator receive external notifications via a
webhook URL.

2. Modified Tables
- `orders`:
  - `exchange_order_id` (text, nullable) — the order id assigned by the exchange
    (e.g. Binance orderId). Set when a live order is accepted and rests on the
    book (Limit/Stop), so the platform can poll its status later and mark it
    filled/cancelled.
  - `stop_price` (numeric, nullable) — the trigger price for Stop orders.
    (Limit orders keep using the existing `price` column as their target price.)
- `security_settings` (single-row config):
  - `webhook_url` (text, nullable) — an external HTTPS endpoint that receives
    JSON notifications for executed orders and critical alerts.
  - `webhook_enabled` (boolean, default false) — master switch for notifications.

3. Security
- No new tables, so no new RLS or policies are needed. Existing table-level
  GRANTs on `orders` and `security_settings` (anon, authenticated, service_role)
  automatically cover the new columns.
- The webhook URL is stored server-side and used only by edge functions; the
  browser never calls it directly. Edge functions validate it is HTTPS and not a
  private/localhost address before fetching.

4. Notes
- Both columns are nullable, so existing rows and flows keep working unchanged.
- No data is dropped or modified; this change is purely additive.
*/

ALTER TABLE orders ADD COLUMN IF NOT EXISTS exchange_order_id text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stop_price numeric;

ALTER TABLE security_settings ADD COLUMN IF NOT EXISTS webhook_url text;
ALTER TABLE security_settings ADD COLUMN IF NOT EXISTS webhook_enabled boolean NOT NULL DEFAULT false;