-- Authorize verified OG-ID crew:owner studio accounts via server-controlled auth.users.raw_app_meta_data
-- alongside hardened token and email-confirmation checks, while preserving public.studio_admins compatibility.
-- Idempotent. Requires owner approval before running in production. Never run against live production data directly.

create or replace function public.is_studio_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select
    auth.uid() is not null
    and coalesce(auth.jwt() ->> 'role', '') = 'authenticated'
    and nullif(trim(coalesce(auth.jwt() ->> 'email', '')), '') is not null
    and (
      exists (
        select 1
        from auth.users u
        where u.id = auth.uid()
          and u.email_confirmed_at is not null
          and lower(coalesce(u.email, '')) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
          and coalesce((u.raw_app_meta_data ->> 'ogid_crew_owner')::boolean, false) = true
          and lower(coalesce(u.raw_app_meta_data ->> 'ogid_studio_slug', '')) = 'locdinwithfaith'
      )
      or exists (
        select 1
        from public.studio_admins sa
        join auth.users u on u.id = auth.uid()
        where u.email_confirmed_at is not null
          and lower(coalesce(u.email, '')) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
          and lower(sa.email) = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
      )
    );
$$;

revoke all on function public.is_studio_admin() from public;
revoke execute on function public.is_studio_admin() from anon;
grant execute on function public.is_studio_admin() to authenticated;
