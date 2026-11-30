-- Run with psql after /api/init, once per confirmed legacy guest:
-- psql -v guest_id=... -v guest_email=... -f scripts/revoke-legacy-guest.sql
-- Match the historical "invited and shared with" or "invited and shared folder with"
-- log to the account's creation time and original ID. Confirm that the old release
-- generated an external guest password for this address with the then-current domain
-- configuration. Ordinary shares, names and email domains alone are insufficient.
-- Afterward the recipient can use eligible Google sign-in or be provisioned by an admin.
\set ON_ERROR_STOP on
BEGIN;
-- Lock the affected account before revoking keys. A retry after reactivation is a no-op.
UPDATE users SET password_hash = 'PENDING_INVITE', session_version = session_version + 1,
                 updated_at = NOW()
WHERE id = :'guest_id' AND lower(email) = lower(:'guest_email') AND role = 'user'
  AND session_version = 0 AND password_hash LIKE '$2%';
\if :ROW_COUNT
  UPDATE api_keys SET revoked_at = NOW() WHERE user_id = :'guest_id' AND revoked_at IS NULL;
\else
  \echo No matching active legacy password account.
\endif
COMMIT;
