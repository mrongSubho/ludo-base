-- Migration: 202612080004_tier4_clans_and_social.sql
-- Description: Tier 4 Mainnet Security — enforce exact war stake matching in
--              clan_match_war_calls so excess CHIPS can never be trapped in ClanClaim.

begin;

create or replace function public.clan_match_war_calls(
  p_call_a_id uuid,
  p_call_b_id uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_first_id  uuid;
  v_second_id uuid;
  v_call_a    public.clan_war_calls%rowtype;
  v_call_b    public.clan_war_calls%rowtype;
  v_stake     numeric;
  v_war_start timestamptz := now() + interval '48 hours';
  v_war_end   timestamptz := now() + interval '96 hours';
  v_war       public.clan_wars%rowtype;
begin
  if p_call_a_id = p_call_b_id then
    raise exception 'SELF_MATCH_NOT_ALLOWED' using errcode = 'P0001';
  end if;

  -- Lock in deterministic order to avoid deadlocks
  if p_call_a_id < p_call_b_id then
    v_first_id := p_call_a_id;
    v_second_id := p_call_b_id;
  else
    v_first_id := p_call_b_id;
    v_second_id := p_call_a_id;
  end if;

  perform 1 from public.clan_war_calls where id = v_first_id for update;
  perform 1 from public.clan_war_calls where id = v_second_id for update;

  select * into v_call_a from public.clan_war_calls where id = p_call_a_id;
  select * into v_call_b from public.clan_war_calls where id = p_call_b_id;

  if v_call_a.id is null or v_call_b.id is null then
    raise exception 'CALL_NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_call_a.clan_id = v_call_b.clan_id then
    raise exception 'SELF_MATCH_NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if v_call_a.bracket <> v_call_b.bracket then
    raise exception 'BRACKET_MISMATCH' using errcode = 'P0001';
  end if;
  if v_call_a.status <> 'searching' or v_call_b.status <> 'searching' then
    raise exception 'CALL_NOT_SEARCHING' using errcode = 'P0001';
  end if;

  -- T4-13-H1: Require identical member_fee and total_stake so excess CHIPS are never trapped.
  if v_call_a.member_fee <> v_call_b.member_fee or v_call_a.total_stake <> v_call_b.total_stake then
    raise exception 'STAKE_MISMATCH' using errcode = 'P0001';
  end if;

  v_stake := v_call_a.total_stake;
  if v_stake <= 0 then
    raise exception 'ZERO_STAKE' using errcode = 'P0001';
  end if;

  update public.clan_war_calls
     set status = 'matched'
   where id in (p_call_a_id, p_call_b_id);

  insert into public.clan_wars (
    clan_a_id,
    clan_b_id,
    clan_a_call_id,
    clan_b_call_id,
    bracket,
    stake_per_clan,
    status,
    war_start_at,
    war_end_at
  ) values (
    v_call_a.clan_id,
    v_call_b.clan_id,
    v_call_a.id,
    v_call_b.id,
    v_call_a.bracket,
    v_stake,
    'prep_phase',
    v_war_start,
    v_war_end
  )
  returning * into v_war;

  return to_jsonb(v_war);
end;
$$;

revoke all on function public.clan_match_war_calls(uuid, uuid) from public;
grant execute on function public.clan_match_war_calls(uuid, uuid) to service_role;

commit;
