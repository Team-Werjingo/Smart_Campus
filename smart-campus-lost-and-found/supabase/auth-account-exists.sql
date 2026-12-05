-- Run this in the Supabase SQL Editor.
-- This RPC lets the forgot-password screen check whether an account exists.
create or replace function public.account_exists_by_email(p_email text)
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users
    where lower(coalesce(email, '')) = lower(trim(p_email))
  );
$$;

revoke all on function public.account_exists_by_email(text) from public;
grant execute on function public.account_exists_by_email(text) to anon, authenticated;
