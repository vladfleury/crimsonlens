-- Body only calls now() (pg_catalog), so an empty search_path is safe.
alter function public.set_updated_at() set search_path = '';
