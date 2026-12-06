-- Secure no-login roster links. This does NOT grant anonymous PostgREST access.
-- Only the server Edge Function holds the Supabase service-role credentials.
-- Links are high-entropy random secrets; the database stores SHA-256 hashes ONLY.
create table if not exists public.roster_access_keys (
  id uuid primary key default gen_random_uuid(),
  token_hash text unique not null check (token_hash ~ '^[0-9a-f]{64}$'),
  branch_id uuid references public.roster_branches(id) on delete cascade,
  role text not null check(role in ('owner','editor','viewer')),
  label text not null default '',
  active boolean not null default true,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists roster_access_keys_branch_idx on public.roster_access_keys(branch_id);
alter table public.roster_access_keys enable row level security;
revoke all on public.roster_access_keys from PUBLIC,anon,authenticated;
grant select on public.roster_access_keys to service_role;

-- Server-only API access to the original protected roster tables.
grant select on public.roster_branches,public.roster_memberships to service_role;
grant select,insert,update,delete on public.roster_people,
  public.roster_month_staff,public.roster_shift_types,public.roster_shift_entries,
  public.roster_display_settings,public.roster_month_revisions to service_role;

create or replace function public.roster_save_month_by_link(
  p_key_hash text, p_branch_id uuid, p_month_start date, p_expected_revision bigint,
  p_order jsonb, p_shifts jsonb
) returns bigint
language plpgsql security invoker set search_path = ''
as $function$
declare
  v_rev bigint;
  v_person_id uuid;
  v_days integer;
  v_item record;
  v_shift record;
  v_name text;
  v_arr jsonb;
begin
  if not exists (
    select 1 from public.roster_access_keys k
    where k.token_hash = p_key_hash
      and k.active
      and (k.expires_at is null or k.expires_at > now())
      and k.role in ('owner','editor')
      and (k.branch_id is null or k.branch_id = p_branch_id)
  ) then
    raise exception 'ROSTER_LINK_DENIED' using errcode = '42501';
  end if;
  if p_month_start is null or extract(day from p_month_start) <> 1 then
    raise exception 'Invalid month_start';
  end if;
  if jsonb_typeof(p_order) <> 'array' or jsonb_typeof(p_shifts) <> 'object' then
    raise exception 'Order must be an array and shifts must be an object';
  end if;
  if jsonb_array_length(p_order) > 200 then
    raise exception 'Too many staff entries';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_order) as t(value)
    where jsonb_typeof(t.value) <> 'string'
       or char_length(btrim(t.value #>> '{}')) not between 1 and 100
  ) then
    raise exception 'Invalid staff names';
  end if;
  if (select count(*) from jsonb_array_elements_text(p_order) x(name)) <>
     (select count(distinct x.name) from jsonb_array_elements_text(p_order) x(name)) then
    raise exception 'Duplicate staff names';
  end if;

  insert into public.roster_month_revisions(branch_id,month_start)
  values (p_branch_id,p_month_start) on conflict do nothing;
  select revision into v_rev from public.roster_month_revisions
   where branch_id = p_branch_id and month_start = p_month_start for update;
  if v_rev is distinct from p_expected_revision then
    raise exception 'ROSTER_REVISION_CONFLICT expected %, actual %', p_expected_revision, v_rev
      using errcode='40001';
  end if;

  -- Replace only this month, under the per-month revision lock.
  delete from public.roster_shift_entries
   where branch_id=p_branch_id and shift_date >= p_month_start
     and shift_date < (p_month_start + interval '1 month');
  delete from public.roster_month_staff
   where branch_id=p_branch_id and month_start=p_month_start;

  v_days := extract(day from (p_month_start + interval '1 month - 1 day'))::integer;
  for v_item in
    select value as name, ordinality as position
      from jsonb_array_elements_text(p_order) with ordinality
  loop
    v_name := v_item.name;
    insert into public.roster_people(branch_id,name,sort_order)
    values (p_branch_id,v_name,v_item.position::integer)
    on conflict (branch_id,name) do update set name=excluded.name
    returning id into v_person_id;

    insert into public.roster_month_staff(branch_id,month_start,staff_id,sort_order)
    values (p_branch_id,p_month_start,v_person_id,v_item.position::integer);

    v_arr := p_shifts -> v_name;
    if v_arr is not null and jsonb_typeof(v_arr) <> 'array' then
      raise exception 'Invalid shifts for staff member';
    end if;
    if jsonb_typeof(v_arr) = 'array' then
      for v_shift in
        select value as code, ordinality as day_number
        from jsonb_array_elements_text(v_arr) with ordinality
      loop
        if v_shift.day_number <= v_days and nullif(v_shift.code,'') is not null then
          if char_length(v_shift.code) > 100 then
            raise exception 'Shift code too long';
          end if;
          insert into public.roster_shift_entries(branch_id,staff_id,shift_date,shift_code)
          values (p_branch_id,v_person_id,p_month_start + (v_shift.day_number::integer - 1),v_shift.code);
        end if;
      end loop;
    end if;
  end loop;

  update public.roster_month_revisions
   set revision=revision+1,updated_at=now()
   where branch_id=p_branch_id and month_start=p_month_start
   returning revision into v_rev;
  return v_rev;
end;
$function$;

-- Public schema PostgREST must not allow anonymous callers to execute this function.
revoke all on function public.roster_save_month_by_link(text,uuid,date,bigint,jsonb,jsonb) from PUBLIC,anon,authenticated;
grant execute on function public.roster_save_month_by_link(text,uuid,date,bigint,jsonb,jsonb) to service_role;

-- Private keys are created OUTSIDE GitHub source using e.g.:
-- with key as (select replace(gen_random_uuid()::text,'-','') ||
--                       replace(gen_random_uuid()::text,'-','') as token)
-- insert into public.roster_access_keys(token_hash,role,label)
-- select encode(sha256(convert_to(token,'UTF8')),'hex'),'owner','管理專用連結' from key;
-- Display the plaintext once and store the link safely; do not commit the token.
