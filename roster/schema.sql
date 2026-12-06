-- Dedicated roster database, independent from the existing branches/staff/shift_types/roster_records tables.
-- Existing tables and data are never dropped, overwritten or changed by this migration.
-- All browser-facing tables use RLS; do not place Supabase secret/service_role keys in GitHub Pages.

create table if not exists public.roster_branches (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_-]{2,50}$'),
  name text not null check (char_length(name) between 1 and 100),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.roster_memberships (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','editor','viewer')),
  created_at timestamptz not null default now(),
  primary key (branch_id, user_id)
);
create index if not exists roster_memberships_user_id_idx on public.roster_memberships(user_id);

create table if not exists public.roster_people (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (branch_id, name),
  unique (branch_id, id)
);

create table if not exists public.roster_month_staff (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  month_start date not null check (extract(day from month_start)=1),
  staff_id uuid not null,
  sort_order integer not null default 0,
  primary key (branch_id, month_start, staff_id),
  foreign key (branch_id, staff_id) references public.roster_people(branch_id,id) on delete cascade
);
create index if not exists roster_month_staff_staff_idx on public.roster_month_staff(branch_id, staff_id);

create table if not exists public.roster_shift_types (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  code text not null check (char_length(code) <= 100),
  label text not null check (char_length(label) <= 100),
  bg_color text not null default '#ffffff' check (bg_color ~ '^#[0-9a-fA-F]{6}$'),
  is_off boolean not null default false,
  is_custom boolean not null default false,
  sort_order integer not null default 0,
  primary key (branch_id, code)
);

create table if not exists public.roster_shift_entries (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  staff_id uuid not null,
  shift_date date not null,
  shift_code text not null check (char_length(shift_code) between 1 and 100),
  updated_at timestamptz not null default now(),
  primary key (branch_id, staff_id, shift_date),
  foreign key (branch_id, staff_id) references public.roster_people(branch_id,id) on delete cascade
);
create index if not exists roster_shift_entries_date_idx on public.roster_shift_entries(branch_id,shift_date);

create table if not exists public.roster_display_settings (
  branch_id uuid primary key references public.roster_branches(id) on delete cascade,
  cell_width integer not null default 80 check (cell_width between 40 and 200),
  name_width integer not null default 120 check (name_width between 45 and 200),
  zoom numeric(4,2) not null default 0.85 check (zoom between 0.30 and 1.60),
  updated_at timestamptz not null default now()
);

create table if not exists public.roster_month_revisions (
  branch_id uuid not null references public.roster_branches(id) on delete cascade,
  month_start date not null check (extract(day from month_start)=1),
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now(),
  primary key (branch_id,month_start)
);

-- One-time, non-destructive copies. UUIDs are preserved to make the audit trail easy to compare.
-- Password columns from old branches/admin_config are NOT copied.
insert into public.roster_branches(id,code,name,sort_order)
select id,code,name,coalesce(sort_order,0) from public.branches
on conflict do nothing;

insert into public.roster_people(id,branch_id,name,sort_order,is_active)
select id,branch_id,name,coalesce(sort_order,0),coalesce(is_active,true)
from public.staff where branch_id is not null
on conflict do nothing;

insert into public.roster_shift_types(branch_id,code,label,bg_color,is_off,is_custom,sort_order)
select branch_id,code,label,bg_color,coalesce(is_off,false),code like 'custom-%',coalesce(sort_order,0)
from public.shift_types where branch_id is not null
on conflict (branch_id,code) do nothing;

-- Include the standard shift choices even in new stores, with defaults matching the mobile roster.
insert into public.roster_shift_types(branch_id,code,label,bg_color,is_off,is_custom,sort_order)
select b.id,v.code,v.label,v.bg_color,v.is_off,false,v.sort_order
from public.roster_branches b cross join
(values
  ('',        '',          '#ffffff',false,0),
  ('off',     '休',         '#e5e5ea',true, 1),
  ('pre_off', '預休',       '#ffd6d6',true, 2),
  ('10-6',    '📗 10-6',   '#d1f2d1',false,3),
  ('1030',    '💚 1030',   '#d1f2eb',false,4),
  ('12-8',    '📒 12-8',   '#fff9c4',false,5),
  ('11-7',    '⭕ 11-7',   '#ffcccc',false,6),
  ('6-10',    '📘 6-10',   '#d1e9ff',false,7)
) as v(code,label,bg_color,is_off,sort_order)
on conflict (branch_id,code) do nothing;

insert into public.roster_shift_entries(branch_id,staff_id,shift_date,shift_code,updated_at)
select s.branch_id,r.staff_id,r.shift_date,r.shift_code,coalesce(r.updated_at,now())
from public.roster_records r
join public.staff s on s.id=r.staff_id
where s.branch_id is not null and nullif(r.shift_code,'') is not null
on conflict (branch_id,staff_id,shift_date) do nothing;

insert into public.roster_month_staff(branch_id,month_start,staff_id,sort_order)
select distinct s.branch_id,date_trunc('month',r.shift_date::timestamp)::date,s.id,coalesce(s.sort_order,0)
from public.roster_records r join public.staff s on s.id=r.staff_id
where s.branch_id is not null
on conflict do nothing;

-- Add active staff to the current month even when no shifts have been entered yet.
insert into public.roster_month_staff(branch_id,month_start,staff_id,sort_order)
select branch_id,date_trunc('month',current_date::timestamp)::date,id,sort_order
from public.roster_people where is_active
on conflict do nothing;

insert into public.roster_display_settings(branch_id,cell_width,name_width,zoom)
select id,80,120,0.85 from public.roster_branches on conflict do nothing;

insert into public.roster_month_revisions(branch_id,month_start)
select distinct branch_id,month_start from public.roster_month_staff
on conflict do nothing;

-- RLS: there is NO anonymous public data access.
alter table public.roster_branches enable row level security;
alter table public.roster_memberships enable row level security;
alter table public.roster_people enable row level security;
alter table public.roster_month_staff enable row level security;
alter table public.roster_shift_types enable row level security;
alter table public.roster_shift_entries enable row level security;
alter table public.roster_display_settings enable row level security;
alter table public.roster_month_revisions enable row level security;

revoke all on public.roster_branches,public.roster_memberships,public.roster_people,
  public.roster_month_staff,public.roster_shift_types,public.roster_shift_entries,
  public.roster_display_settings,public.roster_month_revisions from PUBLIC,anon,authenticated;

grant select on public.roster_branches,public.roster_memberships to authenticated;
grant select,insert,update,delete on public.roster_people,public.roster_month_staff,
  public.roster_shift_types,public.roster_shift_entries,public.roster_display_settings,
  public.roster_month_revisions to authenticated;

create policy roster_member_self_read on public.roster_memberships
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy roster_branch_member_read on public.roster_branches
  for select to authenticated
  using (exists (select 1 from public.roster_memberships m
    where m.branch_id = roster_branches.id and m.user_id = (select auth.uid())));

create policy roster_people_read on public.roster_people for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_people.branch_id and m.user_id = (select auth.uid())));
create policy roster_people_insert on public.roster_people for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_people.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_people_update on public.roster_people for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_people.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_people.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_people_delete on public.roster_people for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_people.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

create policy roster_month_staff_read on public.roster_month_staff for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_staff.branch_id and m.user_id = (select auth.uid())));
create policy roster_month_staff_insert on public.roster_month_staff for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_staff.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_month_staff_update on public.roster_month_staff for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_staff.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_staff.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_month_staff_delete on public.roster_month_staff for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_staff.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

create policy roster_shift_types_read on public.roster_shift_types for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_types.branch_id and m.user_id = (select auth.uid())));
create policy roster_shift_types_insert on public.roster_shift_types for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_types.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_shift_types_update on public.roster_shift_types for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_types.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_types.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_shift_types_delete on public.roster_shift_types for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_types.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

create policy roster_shift_entries_read on public.roster_shift_entries for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_entries.branch_id and m.user_id = (select auth.uid())));
create policy roster_shift_entries_insert on public.roster_shift_entries for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_entries.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_shift_entries_update on public.roster_shift_entries for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_entries.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_entries.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_shift_entries_delete on public.roster_shift_entries for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_shift_entries.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

create policy roster_display_settings_read on public.roster_display_settings for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_display_settings.branch_id and m.user_id = (select auth.uid())));
create policy roster_display_settings_insert on public.roster_display_settings for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_display_settings.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_display_settings_update on public.roster_display_settings for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_display_settings.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_display_settings.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_display_settings_delete on public.roster_display_settings for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_display_settings.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

create policy roster_month_revisions_read on public.roster_month_revisions for select to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_revisions.branch_id and m.user_id = (select auth.uid())));
create policy roster_month_revisions_insert on public.roster_month_revisions for insert to authenticated with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_revisions.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_month_revisions_update on public.roster_month_revisions for update to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_revisions.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor'))) with check (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_revisions.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));
create policy roster_month_revisions_delete on public.roster_month_revisions for delete to authenticated using (exists (select 1 from public.roster_memberships m where m.branch_id = roster_month_revisions.branch_id and m.user_id = (select auth.uid()) and m.role in ('owner','editor')));

-- Atomic per-month save with optimistic concurrency. SECURITY INVOKER always obeys RLS.
create or replace function public.roster_save_month(
  p_branch_id uuid, p_month_start date, p_expected_revision bigint,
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
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.roster_memberships m
    where m.branch_id = p_branch_id and m.user_id = (select auth.uid())
      and m.role in ('owner','editor')
  ) then
    raise exception 'No write access to this branch' using errcode = '42501';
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

revoke all on function public.roster_save_month(uuid,date,bigint,jsonb,jsonb) from PUBLIC,anon;
grant execute on function public.roster_save_month(uuid,date,bigint,jsonb,jsonb) to authenticated;

-- Add an Auth user in Supabase Authentication > Users, then connect their UUID with:
-- INSERT INTO public.roster_memberships(branch_id,user_id,role)
-- SELECT id, '<AUTH_USER_UUID>'::uuid, 'owner'
-- FROM public.roster_branches WHERE code = 'chaozhou';
-- Do not put real passwords or service_role API keys in this SQL or in the HTML.

-- Verification counts:
-- SELECT (SELECT count(*) FROM public.roster_branches) branches,
--        (SELECT count(*) FROM public.roster_people) staff,
--        (SELECT count(*) FROM public.roster_shift_entries) records;
