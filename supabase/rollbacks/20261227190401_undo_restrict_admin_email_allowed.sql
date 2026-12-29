-- Undo: restore public.admin_email_allowed(text) to its pre-migration state on main.
-- Idempotent. Run manually in Supabase SQL Editor only if rolling back 20261227190400_restrict_admin_email_allowed.sql.

create or replace function public.admin_email_allowed(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.studio_admins
    where lower(email) = lower(trim(p_email))
  );
$$;

revoke all on function public.admin_email_allowed(text) from public;
grant execute on function public.admin_email_allowed(text) to anon, authenticated;

grant execute on function public.is_studio_admin() to authenticated;
