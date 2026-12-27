-- Migration: the site is woken only when there is something to do
-- Created At: 2026-12-27
--
-- Netlify charges for every second one of the site's functions runs: 80 GB-hours in 13 days (806 credits of a plan of
-- 1,000 a month), most of it a courier sync that every open dashboard started again every 5 minutes and that never
-- finished (lib/shipping/accurate.ts). What runs on a clock is started from here now, once for everybody:
--   * auto-sync: the couriers' statuses, every half hour (it was the browsers, and a timer of the site's own);
--   * site-hourly and moderator-targets: were timers of the site's own, which are paid for while they wait;
--   * courier-watch: every 5 minutes in working hours instead of every 3, every 15 early and late (nobody is told
--     to call a customer before 9:30 or after 22:00, Cairo);
--   * a status message that is switched off, with no rule on the event, is marked skipped here: 120 calls a day.
--
-- Run before the code is deployed: the code running now takes the new calls for a look at the queue.

SET lock_timeout = '5s';

/** Calls the site's hook, signed with the key kept in app_hooks. Without an address (the laptop's copy) nothing. */
CREATE OR REPLACE FUNCTION public.site_tick(p_body JSONB) RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE h RECORD;
BEGIN
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := p_body,
        timeout_milliseconds := 60000
    );
END $$;
REVOKE ALL ON FUNCTION public.site_tick(JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.whatsapp_outbox_kick() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'extensions' AS $$
DECLARE h RECORD; w JSONB;
BEGIN
    -- The new order's confirmation is sent by the webhook, after its items;
    -- a row that is not waiting to be sent needs nothing.
    IF NEW.event = 'new_order' OR NEW.status <> 'queued' THEN RETURN NEW; END IF;
    -- Switched off in Settings, and no rule waits for it: said here, without waking the site. («confirmed» goes on:
    -- the steps and the offer follow it even when its own message is off.)
    IF NEW.event IN ('shipped', 'delivered', 'hold', 'returning') THEN
        SELECT theme_config -> 'whatsapp' INTO w FROM public.businesses WHERE id = NEW.business_id;
        IF w -> 'events' ->> NEW.event = 'false' AND NOT EXISTS (
            SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(w -> 'flows') = 'array' THEN w -> 'flows' ELSE '[]'::jsonb END) f
             WHERE f -> 'trigger' ->> 'type' = 'event' AND f -> 'trigger' ->> 'event' = NEW.event
        ) THEN
            UPDATE public.whatsapp_outbox SET status = 'skipped', detail = 'off in settings', processed_at = now() WHERE id = NEW.id;
            RETURN NEW;
        END IF;
    END IF;
    SELECT url, secret INTO h FROM public.app_hooks WHERE name = 'whatsapp_outbox';
    IF h.url IS NULL THEN RETURN NEW; END IF;
    PERFORM net.http_post(
        url := h.url,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-hook-key', h.secret),
        body := '{}'::jsonb,
        timeout_milliseconds := 30000
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RETURN NEW;
END $$;

-- The timers, only where they already run (the laptop's copy has them switched off).
DO $$
DECLARE live BOOLEAN; j RECORD;
BEGIN
    IF to_regclass('cron.job') IS NULL THEN RETURN; END IF;
    SELECT active INTO live FROM cron.job WHERE jobname = 'courier-watch' LIMIT 1;
    FOR j IN SELECT * FROM (VALUES
        ('courier-watch',       '*/5 7-19 * * *',        'SELECT public.courier_watch_tick()'),
        ('courier-watch-quiet', '*/15 6,20,21 * * *',    'SELECT public.courier_watch_tick()'),
        ('auto-sync',           '8,38 6-21 * * *',       $c$SELECT public.site_tick('{"auto_sync": true}')$c$),
        ('site-hourly',         '1 * * * *',             $c$SELECT public.site_tick('{"hourly": true}')$c$),
        ('moderator-targets',   '13 */3 * * *',          $c$SELECT public.site_tick('{"targets": true}')$c$)
    ) v(name, at, run) LOOP
        PERFORM cron.unschedule(j.name) WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = j.name);
        PERFORM cron.schedule(j.name, j.at, j.run);
        IF live IS NOT TRUE THEN PERFORM cron.alter_job((SELECT jobid FROM cron.job WHERE jobname = j.name), active := false); END IF;
    END LOOP;
END $$;
