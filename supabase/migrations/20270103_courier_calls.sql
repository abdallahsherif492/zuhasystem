-- Migration: every parcel with a problem is somebody's to call (lib/shipping/loss-alerts.ts)
-- Created At: 2026-12-25
--
-- Until now only the losses were told: a customer who dodged the courier, or a parcel back with its shipping unpaid.
-- «ما بيردش», «الهاتف مغلق», «طلب ميعاد تاني» and the rest were on the follow-up page only, and waited for someone to
-- open it. Of 426 parcels that failed once (Nov-Dec 2026), 61% of those followed up within 3 hours were delivered in
-- the end, 47% of those followed up later the same day, 42% of those nobody followed. They now go to the moderator on
-- shift too, as the stage «call».
--
-- Run before the code that uses it is deployed. The code running now is not touched by it.

SET lock_timeout = '5s';

ALTER TABLE public.courier_alerts DROP CONSTRAINT IF EXISTS courier_alerts_stage_check;
ALTER TABLE public.courier_alerts ADD CONSTRAINT courier_alerts_stage_check CHECK (stage IN ('tried', 'back', 'call'));
ALTER TABLE public.courier_alerts DROP CONSTRAINT IF EXISTS courier_alerts_kind_check;
ALTER TABLE public.courier_alerts ADD CONSTRAINT courier_alerts_kind_check CHECK (kind IN ('evaded', 'refused', 'cancelled', 'no_answer', 'postponed', 'address', 'sender', 'other'));

NOTIFY pgrst, 'reload schema';
