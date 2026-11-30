-- Run with psql on the deployed revision, once per confirmed legacy guest:
-- psql -v guest_id=... -v guest_email=... -f scripts/revoke-legacy-guest.sql
-- Match the historical "invited and shared with" or "invited and shared folder with"
-- log to the account's creation time and original ID. Confirm that the old release
-- generated an external guest password for this address with the then-current domain
-- configuration. Ordinary shares, names and email domains alone are insufficient.
-- For an existing Google-only account whose verified Google address is no longer
-- eligible, independently verify the recipient, then add -v legacy_google_only=1
-- to the same command. This mode only matches the Google-only marker.
-- Afterward the recipient can use eligible Google sign-in or be provisioned by an admin.
\set ON_ERROR_STOP on
\if :{?legacy_google_only}
\else
  \set legacy_google_only 0
\endif
BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 0;
-- Lock the affected account before revoking keys. A retry after reactivation is a no-op.
UPDATE users SET password_hash = 'PENDING_INVITE', session_version = session_version + 1,
                 updated_at = NOW()
WHERE id = :'guest_id' AND lower(email) = lower(:'guest_email')
  AND session_version = 0 AND (
    (:'legacy_google_only' = '0' AND password_hash LIKE '$2%')
    OR (:'legacy_google_only' = '1' AND password_hash = 'GOOGLE_OAUTH_USER')
  );
\if :ROW_COUNT
  UPDATE api_keys SET revoked_at = NOW() WHERE user_id = :'guest_id' AND revoked_at IS NULL;
\else
  \echo No matching legacy account.
\endif
COMMIT;
