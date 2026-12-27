-- Restrict public.admin_email_allowed(text) to verified studio admins only.
-- Idempotent. Requires owner approval before running in production.

create or replace function public.admin_email_allowed(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select
    public.is_studio_admin()
    and exists (
      select 1
      from public.studio_admins
      where lower(email) = lower(trim(p_email))
    );
$$;

revoke all on function public.admin_email_allowed(text) from public;
revoke execute on function public.admin_email_allowed(text) from anon;
grant execute on function public.admin_email_allowed(text) to authenticated;

grant execute on function public.is_studio_admin() to authenticated;
