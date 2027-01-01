-- Rollback for 20261231183000_ogid_crew_owner_access.sql
-- Restores public.is_studio_admin() to checking public.studio_admins only.
-- Idempotent. Requires owner approval before running in production.

create or replace function public.is_studio_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.studio_admins
    where lower(email) = lower(auth.jwt() ->> 'email')
  );
$$;

revoke all on function public.is_studio_admin() from public;
revoke execute on function public.is_studio_admin() from anon;
grant execute on function public.is_studio_admin() to authenticated;
