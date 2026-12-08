-- =============================================================================
-- Folio Migration 004: Strict Sign In vs Create Account Guards
-- Run in Supabase SQL Editor after 001, 002, and 003.
--
-- Provides:
--   1. public.check_account_exists(p_email text)
--      Narrow boolean-only RPC used by Folio's rate-limited server sign-in route
--      to distinguish an unregistered email ("Account not found") from an
--      incorrect password ("Incorrect email or password") without exposing any
--      table or user data to anonymous callers.
--
--   2. public.hook_before_user_created(event jsonb)
--      Optional Supabase "Before User Created" Auth Hook (enable under
--      Authentication → Hooks → Before User Created) that blocks email signups
--      originating outside Folio's Create Account flow while preserving Create
--      Account registration and Google OAuth account linking.
-- =============================================================================

-- 1. Narrow boolean-only account existence check (no PII, no table grants to anon)
create or replace function public.check_account_exists(p_email text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, auth
as $$
declare
  v_normalized text;
begin
  if p_email is null then
    return false;
  end if;

  v_normalized := lower(trim(p_email));

  if char_length(v_normalized) < 5 or char_length(v_normalized) > 254 or position('@' in v_normalized) = 0 then
    return false;
  end if;

  return exists (
    select 1
    from auth.users u
    where lower(u.email) = v_normalized
      and u.deleted_at is null
  );
end;
$$;

grant usage on schema public to anon, authenticated;
revoke all on function public.check_account_exists(text) from public;
grant execute on function public.check_account_exists(text) to anon, authenticated;

-- 2. Supabase "Before User Created" Auth Hook
--    Enable in Supabase Dashboard → Authentication → Hooks → Before User Created
--    pointing to Postgres function: public.hook_before_user_created
create or replace function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_provider text;
  v_signup_flow text;
begin
  v_email := lower(trim(coalesce(event -> 'user' ->> 'email', '')));
  v_provider := lower(trim(coalesce(event -> 'user' -> 'app_metadata' ->> 'provider', 'email')));
  v_signup_flow := lower(trim(coalesce(event -> 'user' -> 'user_metadata' ->> 'folio_signup_flow', '')));

  if v_email = '' then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 400,
        'message', 'A valid email address is required to create a Folio account.'
      )
    );
  end if;

  -- For email/password registrations, require explicit Create Account origin metadata
  if v_provider = 'email' and v_signup_flow <> 'create_account' then
    return jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Account not found. Please create an account first.'
      )
    );
  end if;

  -- Allow valid Create Account registrations and verified OAuth flows
  -- (Google Sign In vs Create Account intent is enforced per-session in Folio's
  -- server-side /auth/callback gate with atomic rollback for unregistered Google Sign In.)
  return '{}'::jsonb;
end;
$$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;
