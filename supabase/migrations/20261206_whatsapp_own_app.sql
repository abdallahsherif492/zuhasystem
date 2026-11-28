-- ===========================================================================
-- WhatsApp: a business with its own Meta app (Layla Home, fully separate)
-- ===========================================================================
-- Zuha's number uses the app, token and secret kept in Netlify
-- (access_token = 'env'). A business set up apart on Meta (its own business
-- portfolio, app, WhatsApp account and System User) keeps its own here:
--   app_id      its Meta app (template sample uploads, token checks);
--   app_secret  that app's secret (the webhook checks Meta's signature with it).
-- The table is already closed to browsers (RLS on, no policies, grants
-- revoked): only the server reads these.
-- Safe to run again.

ALTER TABLE public.whatsapp_accounts ADD COLUMN IF NOT EXISTS app_id TEXT;
ALTER TABLE public.whatsapp_accounts ADD COLUMN IF NOT EXISTS app_secret TEXT;
