-- The one-time Home Base import has been run (2026-12-12): remove it.
drop function if exists public.pf_import_home_base(jsonb);
