-- «اسأل»: the owner writes what they want in «منتجات جديدة», and the system searches the suppliers' channels, the
-- competitors' stores and ads and the web, and answers with the products (lib/finder/ask-run.ts, ask-tools.ts).
-- Costs are in here: only the server reads it, for owners and admins (api/new-products/ask).

CREATE TABLE IF NOT EXISTS public.finder_chats (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    by_email    TEXT NOT NULL,
    title       TEXT NOT NULL,
    turns       JSONB NOT NULL DEFAULT '[]'::jsonb,  -- what the page shows: each question, the steps taken, the answer and its products
    thread      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- what the model is given
    found       JSONB NOT NULL DEFAULT '{}'::jsonb,  -- every product met in this chat, by the short name the model calls it
    state       TEXT NOT NULL DEFAULT 'idle' CHECK (state IN ('idle', 'working')),
    hops        INT NOT NULL DEFAULT 0,              -- calls to the model for the question that is open
    spent       NUMERIC NOT NULL DEFAULT 0,          -- dollars, for the question that is open
    ads         JSONB,                               -- a reading of the ad library that has not come back yet
    busy_until  TIMESTAMPTZ,                         -- one step at a time, however many tabs are open
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finder_chats_list ON public.finder_chats (business_id, updated_at DESC);

-- The competitors' stores the owner named, and what was last read of each (kept half a day: a store is not read for
-- every question).
CREATE TABLE IF NOT EXISTS public.finder_shops (
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    site        TEXT NOT NULL,                       -- 'homaz.shop'
    named       BOOLEAN NOT NULL DEFAULT false,      -- the owner's own, not one only looked at
    shop        TEXT,
    items       JSONB,
    read_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (business_id, site)
);

DO $$
DECLARE t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY['finder_chats', 'finder_shops'] LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
        EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    END LOOP;
END $$;

-- The two the owner named for Zuha (3 December 2026).
INSERT INTO public.finder_shops (business_id, site, named)
SELECT b.id, s.site, true FROM public.businesses b, (VALUES ('homaz.shop'), ('eg.raazz.store')) s(site)
WHERE b.id = '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363'
ON CONFLICT (business_id, site) DO UPDATE SET named = true;

NOTIFY pgrst, 'reload schema';
