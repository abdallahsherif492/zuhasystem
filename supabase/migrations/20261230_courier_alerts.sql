-- «تهرّب / الشحن ما اتحصّلش»: parcels the customer dodged, or that come back
-- with nobody paying the shipping, from every courier with an API. The couriers'
-- watchers write a row the moment they hear of it (lib/shipping/loss-alerts.ts);
-- the moderators and the owners get it on WhatsApp, and the row keeps when.
-- One row a parcel for its return, and one for each try it was dodged at.

CREATE TABLE IF NOT EXISTS public.courier_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    courier TEXT NOT NULL,
    -- 'tried': still with the courier, it can be saved; 'back': on its way back.
    stage TEXT NOT NULL CHECK (stage IN ('tried', 'back')),
    kind TEXT NOT NULL CHECK (kind IN ('evaded', 'refused', 'cancelled', 'no_answer', 'sender', 'other')),
    try INT NOT NULL DEFAULT 0,
    reason TEXT,
    agent TEXT,
    attempts INT,
    happened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- queued → sending → sent; 'skipped': too old to be news by the time it could go.
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sending', 'sent', 'skipped')),
    sent_at TIMESTAMPTZ,
    sent_to TEXT[],
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS courier_alerts_once ON public.courier_alerts (order_id, stage, try);
CREATE INDEX IF NOT EXISTS courier_alerts_queue ON public.courier_alerts (business_id, created_at) WHERE status IN ('queued', 'sending');
CREATE INDEX IF NOT EXISTS courier_alerts_recent ON public.courier_alerts (business_id, created_at DESC);

ALTER TABLE public.courier_alerts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS courier_alerts_read ON public.courier_alerts;
CREATE POLICY courier_alerts_read ON public.courier_alerts FOR SELECT TO authenticated USING (is_member_of(business_id));
REVOKE ALL ON public.courier_alerts FROM anon, authenticated;
GRANT SELECT ON public.courier_alerts TO authenticated;
GRANT ALL ON public.courier_alerts TO service_role;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';

-- Verify
--   SELECT courier, stage, kind, status, count(*) FROM public.courier_alerts GROUP BY 1,2,3,4;
