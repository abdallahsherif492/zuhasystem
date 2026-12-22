-- Migration: Kangaroo courier (VSoft API)
-- Created At: 2026-12-22
-- Requires: 20261223_engez_courier.sql
--
-- Zuha's new courier. Orders go to it from the logistics page
-- (src/lib/shipping/kangaroo.ts) under their own order number.
--
-- Rates as the owner gave them: Cairo and Giza 70, Alexandria 80, the Delta
-- 85, Upper Egypt 90. The canal cities are put with the Delta. The far
-- governorates (Red Sea, Matrouh, New Valley, Sinai) were not given: left out,
-- so their orders get no courier cost until they are.

INSERT INTO public.shipping_companies (id, business_id, name, type, rates, active)
VALUES ('5b0c2f6e-3d1a-4c57-9e84-2a7f60c1d9b3', '96e0b0f1-2a87-4b2d-90ba-cc5e9d9ce363', 'Kangaroo', 'Company',
    '{"Cairo": 70, "New Cairo": 70, "Giza": 70, "Alexandria": 80,
      "Beheira": 85, "Dakahlia": 85, "Damietta": 85, "Gharbiya": 85, "Kafr Al Sheikh": 85, "Monufia": 85, "Qaliubiya": 85, "Sharkia": 85,
      "Ismailia": 85, "Port Said": 85, "Suez": 85,
      "Fayoum": 90, "Beni Suef": 90, "Minya": 90, "Assiut": 90, "Sohag": 90, "Qena": 90, "Luxor": 90, "Aswan": 90}'::jsonb, true)
ON CONFLICT (id) DO NOTHING;

-- Rollback:
--   DELETE FROM public.shipping_companies WHERE id = '5b0c2f6e-3d1a-4c57-9e84-2a7f60c1d9b3';
