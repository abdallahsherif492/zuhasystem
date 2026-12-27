-- «إطلاق منتج» (/assistant): one product from «we take it» to its test campaign: price, pictures and videos, the store's
-- page, the system and EasyOrders, then Meta. Only the server reads it, for owners and admins (api/launch).

CREATE TABLE IF NOT EXISTS public.launches (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    chat_id     UUID REFERENCES public.finder_chats(id) ON DELETE SET NULL,
    by_email    TEXT NOT NULL,
    name        TEXT NOT NULL,
    data        JSONB NOT NULL,                      -- lib/launch/types.ts, Launch
    rev         INTEGER NOT NULL DEFAULT 1,          -- two tabs never write over each other
    busy_until  TIMESTAMPTZ,                         -- a step is running
    closed      BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS launches_business ON public.launches (business_id, closed, updated_at DESC);
CREATE INDEX IF NOT EXISTS launches_chat ON public.launches (chat_id) WHERE chat_id IS NOT NULL;
ALTER TABLE public.launches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.launches FROM anon, authenticated;
GRANT ALL ON public.launches TO service_role;

-- Its pictures and videos, on their way to the store and to Meta. Private; the server gives links that die within hours.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('launch', 'launch', false, 52428800, ARRAY['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
