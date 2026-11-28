-- ===========================================================================
-- Ads to-dos the system carried out on Meta after someone approved them
-- ===========================================================================
-- «وافق ونفّذ» on the Ads page (src/app/api/meta-ads/apply) changes a budget
-- or pauses on Meta and keeps here what it changed, so the engine can follow
-- the change up (orders and their cost before and after) and offer to undo it:
--   { "from": 300, "to": 375, "at": "...", "by": "...", "on_meta": true }
-- Safe to run again.

ALTER TABLE public.ads_todos ADD COLUMN IF NOT EXISTS applied JSONB;
