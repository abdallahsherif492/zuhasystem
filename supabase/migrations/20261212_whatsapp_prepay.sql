-- Migration: pay ahead on WhatsApp for 5% off (lib/whatsapp/prepay.ts)
-- Created At: 2026-12-06
--
-- The confirmation (order_confirm_v3) offers a second button: «تأكيد
-- (انستا/محفظة -5%)». Pressing it confirms the order and sends where to
-- transfer the order's total less 5%. A picture or file the customer sends
-- within the window (6 hours) is taken as the transfer's screenshot: the 5%
-- comes off the order at once and the transfer waits for a moderator, who
-- checks the money arrived (it is then booked in a treasury and the order is
-- paid: nothing left to collect) or did not (the discount is taken back).
-- With no screenshot the order stays cash on delivery at its full price.
--
-- One row per offer. Only the site's server (service role) reads or writes it.

CREATE TABLE IF NOT EXISTS public.whatsapp_prepay (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id      UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
    order_id         UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
    customer_phone   TEXT NOT NULL,
    -- What was due when the customer chose to pay ahead, the discount, and what to transfer.
    due_before       NUMERIC NOT NULL,
    discount         NUMERIC NOT NULL,
    amount           NUMERIC NOT NULL,
    status           TEXT NOT NULL DEFAULT 'awaiting'
                     CHECK (status IN ('awaiting', 'proof', 'verified', 'rejected', 'expired')),
    requested_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at       TIMESTAMPTZ NOT NULL,
    reminded_at      TIMESTAMPTZ,
    -- The screenshot: the customer's message (whatsapp_messages.wa_message_id) and its media.
    proof_wa_id      TEXT,
    proof_media_id   TEXT,
    proof_at         TIMESTAMPTZ,
    late             BOOLEAN NOT NULL DEFAULT false,
    reviewed_by      TEXT,
    reviewed_at      TIMESTAMPTZ,
    treasury         TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One open offer per order.
CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_prepay_open
    ON public.whatsapp_prepay (order_id) WHERE status IN ('awaiting', 'proof');
CREATE INDEX IF NOT EXISTS idx_whatsapp_prepay_phone
    ON public.whatsapp_prepay (business_id, customer_phone, status);
CREATE INDEX IF NOT EXISTS idx_whatsapp_prepay_status
    ON public.whatsapp_prepay (status, expires_at);

ALTER TABLE public.whatsapp_prepay ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_prepay FROM anon, authenticated;

-- Verify
--   SELECT status, count(*) FROM public.whatsapp_prepay GROUP BY 1;
