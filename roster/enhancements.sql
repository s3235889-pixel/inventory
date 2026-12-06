-- Monthly pre-off preferences and shift favorites for no-login roster.
-- Additive migration: existing personnel, schedules, and legacy tables are unchanged.
alter table public.roster_shift_types
  add column if not exists is_favorite boolean not null default false;

create table if not exists public.roster_month_fixed_preoff (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  month_start date not null check (extract(day from month_start)=1),
  staff_id uuid not null,
  weekdays smallint[] not null default '{}'::smallint[],
  updated_at timestamptz not null default now(),
  primary key (branch_id,month_start,staff_id),
  foreign key (branch_id,month_start,staff_id)
    references public.roster_month_staff(branch_id,month_start,staff_id) on delete cascade,
  constraint roster_fixed_preoff_weekdays_valid
    check (weekdays <@ array[0,1,2,3,4,5,6]::smallint[]
      and cardinality(weekdays) <= 7)
);

create index if not exists roster_month_fixed_preoff_staff_idx
  on public.roster_month_fixed_preoff(branch_id,staff_id);
alter table public.roster_month_fixed_preoff enable row level security;
revoke all on public.roster_month_fixed_preoff from public,anon,authenticated;
grant select,insert,update,delete on public.roster_month_fixed_preoff to service_role;

-- Versioned atomic save: existing RPC handles the roster and optimistic revision
-- in the same transaction; pre-off weekday settings are saved with it.
create or replace function public.roster_save_month_v2_by_link(
 p_key_hash text, p_branch_id uuid, p_month_start date, p_expected_revision bigint,
 p_order jsonb, p_shifts jsonb, p_fixed_preoffs jsonb
) returns bigint
language plpgsql security invoker set search_path = ''
as $func$
declare
 v_rev bigint;
 v_item record;
 v_staff_id uuid;
 v_weekdays smallint[];
begin
 if p_fixed_preoffs is null or jsonb_typeof(p_fixed_preoffs) <> 'object' then
   raise exception 'Fixed pre-off rules must be a JSON object';
 end if;
 if (select count(*) from jsonb_each(p_fixed_preoffs)) > 200 then
   raise exception 'Too many fixed pre-off rules';
 end if;
 for v_item in select key, value from jsonb_each(p_fixed_preoffs) loop
   if jsonb_typeof(v_item.value) <> 'array' or
       jsonb_array_length(v_item.value) > 7 then
     raise exception 'Invalid weekday choices';
   end if;
   if exists (
     select 1 from jsonb_array_elements_text(v_item.value) as d(val)
     where d.val !~ '^[0-6]$'
   ) then
     raise exception 'Weekday must be 0 through 6';
   end if;
   if not exists (
     select 1 from jsonb_array_elements_text(p_order) as person(n)
     where person.n = v_item.key
   ) then
     raise exception 'Fixed pre-off staff is not in this month';
   end if;
 end loop;

 -- This performs the key + branch validation and locks the revision.
 v_rev := public.roster_save_month_by_link(
   p_key_hash,p_branch_id,p_month_start,p_expected_revision,p_order,p_shifts
 );
 -- Old month_staff entries are replaced by the base save; the FK cascades
 -- old weekday selections. Re-insert new month-specific preferences.
 for v_item in select key, value from jsonb_each(p_fixed_preoffs) loop
   select id into v_staff_id from public.roster_people
      where branch_id=p_branch_id and name=v_item.key;
   select coalesce(array_agg(val::smallint order by val::smallint),'{}'::smallint[])
     into v_weekdays from (
       select distinct val from jsonb_array_elements_text(v_item.value) as t(val)
     ) dedup;
   if cardinality(v_weekdays) > 0 then
     insert into public.roster_month_fixed_preoff
       (branch_id,month_start,staff_id,weekdays)
     values(p_branch_id,p_month_start,v_staff_id,v_weekdays);
   end if;
 end loop;
 return v_rev;
end;
$func$;

revoke all on function public.roster_save_month_v2_by_link(
 text,uuid,date,bigint,jsonb,jsonb,jsonb
) from public,anon,authenticated;
grant execute on function public.roster_save_month_v2_by_link(
 text,uuid,date,bigint,jsonb,jsonb,jsonb
) to service_role;

-- Reorder *all* codes in a single transaction. Validates exact membership,
-- preventing filtered searches from accidentally deleting or adding other shifts.
create or replace function public.roster_reorder_shift_types_by_link(
 p_key_hash text, p_branch_id uuid, p_codes text[]
) returns integer
language plpgsql security invoker set search_path=''
as $func$
declare
 v_count integer;
begin
 if not exists (
   select 1 from public.roster_access_keys k
   where k.token_hash=p_key_hash and k.active
     and (k.expires_at is null or k.expires_at>now())
     and k.role in ('owner','editor')
     and (k.branch_id is null or k.branch_id=p_branch_id)
 ) then raise exception 'ROSTER_LINK_DENIED' using errcode='42501'; end if;
 if p_codes is null or cardinality(p_codes)>300 then
   raise exception 'Invalid shift order';
 end if;
 -- Serializes simultaneous reorder operations and protects against stale lists.
 perform pg_advisory_xact_lock(hashtext('roster-shifts-'||p_branch_id::text));
 select count(*) into v_count from public.roster_shift_types
    where branch_id=p_branch_id;
 if v_count <> cardinality(p_codes)
   or (select count(distinct code) from unnest(p_codes) as t(code))<>v_count
   or exists (
     select 1 from unnest(p_codes) as t(code)
       where not exists (
         select 1 from public.roster_shift_types s
           where s.branch_id=p_branch_id and s.code=t.code
       )
   ) then
   raise exception 'ROSTER_SHIFT_ORDER_CONFLICT' using errcode='40001';
 end if;
 update public.roster_shift_types s
 set sort_order=ranked.position::integer
 from (select code,ordinality as position
       from unnest(p_codes) with ordinality as items(code,ordinality)) ranked
 where s.branch_id=p_branch_id and s.code=ranked.code;
 return v_count;
end;
$func$;

revoke all on function public.roster_reorder_shift_types_by_link(
 text,uuid,text[]
) from public,anon,authenticated;
grant execute on function public.roster_reorder_shift_types_by_link(
 text,uuid,text[]
) to service_role;
