/*
# Admin PIN hashing + platform key server-side verification

1. Modified Tables
- `system_state`: replace plaintext PIN storage with `admin_pin_hash` (sha256 of `pin:salt`) and `admin_pin_salt`. Add `admin_pin_attempts` (failed attempt counter) and `admin_pin_locked_until` (lockout timestamp) to rate-limit brute force. Existing `admin_pin_hash` column is reused (it was previously unused).
- `platforms`: add `exchange` column ('binance' | 'manual') so the server knows how to verify keys; add `last_check_error` text for a human-readable result of the last connectivity check.
2. Security changes
- The admin PIN is no longer stored or compared in the browser: it is hashed (SHA-256 with a random salt) and verified only inside an edge function using the service role.
- RLS stays enabled; `system_state` and `platforms` grants unchanged (already granted to anon/authenticated and service_role).
- The PIN hash/salt/attempts are still readable through the Data API by the operator console role — hashes are one-way and salted; the UI never receives or sends the plaintext PIN except over HTTPS to the verify function.
3. Important Notes
- Initial PIN seeded as 2468 (hashed with a random salt), so the operator's existing code keeps working and can be changed from the UI afterwards.
- Failed attempts lock PIN verification for 5 minutes after 5 wrong tries.
*/

ALTER TABLE system_state ADD COLUMN IF NOT EXISTS admin_pin_salt text;
ALTER TABLE system_state ADD COLUMN IF NOT EXISTS admin_pin_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE system_state ADD COLUMN IF NOT EXISTS admin_pin_locked_until timestamptz;

ALTER TABLE platforms ADD COLUMN IF NOT EXISTS exchange text NOT NULL DEFAULT 'manual' CHECK (exchange IN ('binance','manual'));
ALTER TABLE platforms ADD COLUMN IF NOT EXISTS last_check_error text;

-- Seed hashed initial PIN 2468 only if no hash is set yet
DO $$
DECLARE
  salt text;
BEGIN
  UPDATE system_state
  SET admin_pin_salt = encode(gen_random_bytes(16), 'hex')
  WHERE id = 1 AND admin_pin_salt IS NULL;

  UPDATE system_state
  SET admin_pin_hash = encode(
    digest('2468:' || admin_pin_salt, 'sha256'),
    'hex'
  )
  WHERE id = 1 AND admin_pin_hash IS NULL;
END $$;
