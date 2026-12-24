-- 명단 (학생 > 📋 명단): 특강·체험학습처럼 따로 모으는 명단
--  · event_roster_kinds   : 명단 종류 (특강, 체험학습 … 도장에서 직접 추가)
--  · event_rosters        : 명단 하나 (예: 겨울방학 특강, 12/28)
--  · event_roster_entries : 명단에 든 아이 (학생과 연결, 명단에 없는 이름도 됨)
-- ※ 훈씨노트(PC 프로그램) 표 이름과 겹치지 않게 event_ 로 시작

create table if not exists public.event_roster_kinds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  name text not null,
  emoji text not null default '📋',
  sort int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists event_roster_kinds_org_idx on public.event_roster_kinds (org_id, sort);

create table if not exists public.event_rosters (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  kind_id uuid references public.event_roster_kinds on delete set null,
  title text not null,
  day date,
  memo text not null default '',
  check_label text not null default '확인',
  closed boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists event_rosters_org_idx on public.event_rosters (org_id, created_at desc);

create table if not exists public.event_roster_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  roster_id uuid not null references public.event_rosters on delete cascade,
  student_id uuid references public.students on delete set null,
  name text not null,
  note text not null default '',
  checked boolean not null default false,
  source text not null default 'manual',   -- manual(직접) · photo(밴드 캡처)
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists event_roster_entries_roster_idx on public.event_roster_entries (roster_id, created_at);

alter table public.event_roster_kinds enable row level security;
alter table public.event_rosters enable row level security;
alter table public.event_roster_entries enable row level security;
grant select, insert, update, delete on public.event_roster_kinds, public.event_rosters, public.event_roster_entries to authenticated;

-- 원장님·선생님만 (학부모는 못 봄)
drop policy if exists event_roster_kinds_rw on public.event_roster_kinds;
create policy event_roster_kinds_rw on public.event_roster_kinds for all to authenticated
  using (org_id = public.my_org() and public.is_staff()) with check (org_id = public.my_org() and public.is_staff());
drop policy if exists event_rosters_rw on public.event_rosters;
create policy event_rosters_rw on public.event_rosters for all to authenticated
  using (org_id = public.my_org() and public.is_staff()) with check (org_id = public.my_org() and public.is_staff());
drop policy if exists event_roster_entries_rw on public.event_roster_entries;
create policy event_roster_entries_rw on public.event_roster_entries for all to authenticated
  using (org_id = public.my_org() and public.is_staff()) with check (org_id = public.my_org() and public.is_staff());

create or replace function public.event_rosters_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists event_rosters_touch on public.event_rosters;
create trigger event_rosters_touch before update on public.event_rosters
  for each row execute function public.event_rosters_touch();

-- 여러 선생님이 같이 넣어도 바로 보이게
do $$ begin
  alter publication supabase_realtime add table public.event_roster_entries;
exception when others then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table public.event_rosters;
exception when others then null;
end $$;
