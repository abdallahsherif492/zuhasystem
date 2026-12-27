-- «مساعد البحث» (/assistant): the chat about products and competitors has a page of its own, and every business sets it up:
-- instructions, where it looks, ready questions, the model. Only the server reads it, for owners and admins (api/new-products/ask).

CREATE TABLE IF NOT EXISTS public.assistant_settings (
    business_id UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
    settings    JSONB NOT NULL DEFAULT '{}'::jsonb,  -- lib/finder/ask-settings.ts
    updated_by  TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.assistant_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.assistant_settings FROM anon, authenticated;
GRANT ALL ON public.assistant_settings TO service_role;

-- A chat kept at the top of the history.
ALTER TABLE public.finder_chats ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;

-- The laptop's copy follows new tables only once they are attached (only where the standby exists).
DO $$ BEGIN PERFORM public.standby_attach(); EXCEPTION WHEN undefined_function THEN NULL; END $$;

NOTIFY pgrst, 'reload schema';
