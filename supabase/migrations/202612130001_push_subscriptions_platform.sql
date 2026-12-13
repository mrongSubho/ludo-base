-- Phase 4.6 — Extend push_subscriptions with native mobile platform ('web' | 'ios' | 'android')
-- and Expo / FCM / APNs push token delivery while keeping Web Push (VAPID) columns intact.

begin;

alter table public.push_subscriptions
  add column if not exists platform text not null default 'web',
  add column if not exists expo_push_token text;

alter table public.push_subscriptions
  alter column p256dh set default '',
  alter column auth set default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'push_subscriptions_platform_check'
  ) then
    alter table public.push_subscriptions
      add constraint push_subscriptions_platform_check
      check (platform in ('web', 'ios', 'android'));
  end if;
end $$;

create index if not exists push_subscriptions_platform_idx
  on public.push_subscriptions (platform);

commit;
