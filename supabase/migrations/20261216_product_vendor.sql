-- Who we buy each product from, shown on the purchases page.
alter table public.products add column if not exists vendor text;
notify pgrst, 'reload schema';
