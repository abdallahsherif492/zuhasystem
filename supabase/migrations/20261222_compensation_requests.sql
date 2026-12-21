-- «طلب تعويض» (2026-12-21): a parcel the courier broke or lost. The warehouse
-- files it on the order with pictures; the owner records what the courier
-- agreed to pay, then the money when it arrives (a revenue in a treasury).
-- 10% of what arrives goes to the warehouse team (shown on the request).
--
-- Also from today: return / exchange requests have no time limit after
-- delivery (the app stopped checking the 7 days; nothing in the database did).
--
-- Run on the laptop AND the cloud.

ALTER TABLE public.order_requests DROP CONSTRAINT IF EXISTS order_requests_kind_check;
ALTER TABLE public.order_requests ADD CONSTRAINT order_requests_kind_check
    CHECK (kind IN ('return', 'exchange', 'complete', 'refund_missing', 'compensation'));
