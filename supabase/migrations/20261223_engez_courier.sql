-- Migration: Engez («انجز») by API
-- Created At: 2026-12-23
-- Requires: 20261019_courier_codes.sql, 20261221_courier_watch.sql
--
-- Orders go to Engez from the logistics page (src/lib/shipping/engez.ts).
-- Engez gives every shipment its own number (NZ78332, kept in courier_code);
-- ours goes with it as its order_id.
--
-- Engez keeps an order number for good: the same number sent again after a
-- cancel answers with the cancelled shipment. The cancelled numbers are kept
-- here, and the order goes again as 89ac3679-2.

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS courier_cancelled TEXT[];

-- Engez's own price list (getAllDeliveryCost, 22 December 2026) agrees with the
-- rates already on the card and gives the governorates that were missing.
UPDATE public.shipping_companies
   SET rates = coalesce(rates, '{}'::jsonb)
             || '{"Red Sea": 145, "Matrouh": 145, "New Valley": 145, "North Sinai": 145, "South Sinai": 145}'::jsonb
 WHERE id = 'd9a91685-af07-4894-bfd3-ea09d86d7af6';

NOTIFY pgrst, 'reload schema';

-- Rollback:
--   ALTER TABLE public.orders DROP COLUMN IF EXISTS courier_cancelled;
