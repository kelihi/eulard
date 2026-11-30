-- Run with psql on the deployed revision, once per confirmed legacy guest:
-- psql -v guest_id=... -v guest_email=... -f scripts/revoke-legacy-guest.sql
-- Match the historical "invited and shared with" or "invited and shared folder with"
-- log to the account's creation time and original ID. Confirm that the old release
-- generated an external guest password for this address with the then-current domain
-- configuration. Ordinary shares, names and email domains alone are insufficient.
-- For an existing Google-only account whose verified Google address is no longer
-- eligible, independently verify the recipient, then add -v legacy_google_only=1
-- to the same command. This mode only matches the Google-only marker.
-- For an admin target, first confirm a different administrator can sign in
-- and open the admin panel, then pass -v recovery_admin_id=<their ID>. If there
-- is only one admin, provision and verify a recovery admin before proceeding.
-- Afterward the recipient can use eligible Google sign-in or be provisioned by an admin.
\set ON_ERROR_STOP on
\if :{?recovery_admin_id}
\else
  \set recovery_admin_id ''
\endif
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
  AND (role <> 'admin' OR EXISTS (
    SELECT 1 FROM users recovery_admin WHERE recovery_admin.id = :'recovery_admin_id'
      AND recovery_admin.id <> :'guest_id' AND recovery_admin.role = 'admin'
      AND recovery_admin.password_hash <> 'PENDING_INVITE'
  ))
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
