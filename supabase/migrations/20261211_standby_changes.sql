-- Standby copy on the owner's laptop (~/zuha-standby): every row change in
-- public.* and auth.users/identities is queued here; the laptop pulls the queue
-- every minute over REST (service role), applies it, then acks (deletes) it.
-- The capture can never break a write: any error is swallowed as a WARNING.

CREATE TABLE IF NOT EXISTS public.standby_changes (
  id   BIGSERIAL PRIMARY KEY,
  at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  tbl  TEXT NOT NULL,          -- schema.table
  op   CHAR(1) NOT NULL,       -- I / U / D
  row  JSONB NOT NULL          -- new row (old row for D)
);
ALTER TABLE public.standby_changes ENABLE ROW LEVEL SECURITY;   -- no policies: service role only
REVOKE ALL ON public.standby_changes FROM anon, authenticated;
REVOKE ALL ON SEQUENCE public.standby_changes_id_seq FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.standby_capture() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r JSONB;
BEGIN
  BEGIN
    IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD);
    ELSE
      r := to_jsonb(NEW);
      IF TG_OP = 'UPDATE' AND r = to_jsonb(OLD) THEN RETURN NULL; END IF;  -- nothing changed
    END IF;
    INSERT INTO public.standby_changes (tbl, op, row)
    VALUES (TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, left(TG_OP, 1), r);
  EXCEPTION WHEN others THEN
    RAISE WARNING 'standby_capture %.%: %', TG_TABLE_SCHEMA, TG_TABLE_NAME, SQLERRM;
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.standby_capture() FROM PUBLIC, anon, authenticated;

-- Attach the trigger to every table that has a primary key and lacks it.
-- The laptop calls this every hour, so tables added by later migrations join too.
CREATE OR REPLACE FUNCTION public.standby_attach() RETURNS INT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE t RECORD; n INT := 0;
BEGIN
  FOR t IN
    SELECT c.oid::regclass AS rel
    FROM pg_class c JOIN pg_namespace s ON s.oid = c.relnamespace
    WHERE c.relkind = 'r'
      AND ((s.nspname = 'public' AND c.relname <> 'standby_changes')
           OR (s.nspname = 'auth' AND c.relname IN ('users', 'identities')))
      AND EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary)
      AND NOT EXISTS (SELECT 1 FROM pg_trigger g WHERE g.tgrelid = c.oid AND g.tgname = 'zz_standby_capture')
  LOOP
    BEGIN
      EXECUTE format('CREATE TRIGGER zz_standby_capture AFTER INSERT OR UPDATE OR DELETE ON %s
                      FOR EACH ROW EXECUTE FUNCTION public.standby_capture()', t.rel);
      n := n + 1;
    EXCEPTION WHEN others THEN
      RAISE WARNING 'standby_attach %: %', t.rel, SQLERRM;
    END;
  END LOOP;
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.standby_attach() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.standby_attach() TO service_role;

-- The laptop acks what it applied.
CREATE OR REPLACE FUNCTION public.standby_ack(p_upto BIGINT) RETURNS INT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (DELETE FROM public.standby_changes WHERE id <= p_upto RETURNING 1)
  SELECT count(*)::INT FROM d;
$$;
REVOKE ALL ON FUNCTION public.standby_ack(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.standby_ack(BIGINT) TO service_role;

SELECT public.standby_attach();

-- Ack by exact ids: a row that commits late (lower id than one already seen)
-- stays queued until the laptop has really applied it.
CREATE OR REPLACE FUNCTION public.standby_ack_ids(p_ids BIGINT[]) RETURNS INT
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH d AS (DELETE FROM public.standby_changes WHERE id = ANY (p_ids) RETURNING 1)
  SELECT count(*)::INT FROM d;
$$;
REVOKE ALL ON FUNCTION public.standby_ack_ids(BIGINT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.standby_ack_ids(BIGINT[]) TO service_role;
