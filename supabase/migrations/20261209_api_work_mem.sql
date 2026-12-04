-- Migration: room for the system's own queries to sort in memory (Disk IO budget)
-- Created At: 2026-12-04
--
-- Supabase warned again that the project is about to use up its Disk IO
-- budget. Nothing is read from disk (the whole database, ~170 MB, sits in
-- memory); what wears it down is temporary files: a sort or hash bigger than
-- work_mem (2 MB on this instance) is written to disk and read back. The pages'
-- queries (role «authenticated») wrote 173 GB of them, most from the orders
-- list, the store queue and the WhatsApp chat list, at ~1.5 GB an hour now.
--
-- 8 MB keeps those in memory. PostgREST applies the settings of the role it
-- switches to, as it already does for statement_timeout = 8s. With the pool of
-- ~10 API connections the worst case is well inside the instance's memory.
--
-- A number of kB, never '8MB': PostgREST lower-cases the value it applies, and
-- '8mb' is not a valid unit, so every API request failed with 400 for the three
-- minutes it was set that way (4 Dec 2026, 21:04–21:07 UTC).
-- Undo: ALTER ROLE authenticated RESET work_mem; (and the same for the others).

ALTER ROLE authenticated SET work_mem = 8192;
ALTER ROLE service_role SET work_mem = 8192;
ALTER ROLE anon SET work_mem = 8192;

-- PostgREST reads role settings when its configuration is reloaded.
NOTIFY pgrst, 'reload config';
