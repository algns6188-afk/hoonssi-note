-- 강철노트 v31: 일정표(달력)
-- schema-v30-demo.sql 다음에 실행. 여러 번 실행해도 안전합니다.
-- ※ 표 이름은 dojang_events (훈씨노트가 쓰는 표와 겹치지 않게)
-- · owner 가 비어 있으면 "도장 공통" 일정 — 관장·사범 모두 봄 / 있으면 그 사람 개인 일정 (본인만)
-- · 아이들 생일은 따로 저장하지 않음: 학생 정보의 생년월일로 화면에서 자동 표시

create table if not exists public.dojang_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  owner uuid references auth.users on delete cascade,     -- null = 도장 공통
  title text not null,
  day date not null,                                      -- 시작일
  end_day date,                                           -- 여러 날 일정이면 끝나는 날 (없으면 하루)
  at_time time,                                           -- 시간 (없으면 하루 종일)
  memo text not null default '',
  important boolean not null default false,               -- ⭐ 중요
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_day is null or end_day >= day)
);
create index if not exists dojang_events_org_day_idx on public.dojang_events (org_id, day);
alter table public.dojang_events enable row level security;
grant select, insert, update, delete on public.dojang_events to authenticated;

drop policy if exists dojang_events_rw on public.dojang_events;
create policy dojang_events_rw on public.dojang_events for all to authenticated
  using (org_id = public.my_org() and public.is_staff() and (owner is null or owner = auth.uid()))
  with check (org_id = public.my_org() and public.is_staff() and (owner is null or owner = auth.uid()));

create or replace function public.dojang_events_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists dojang_events_touch on public.dojang_events;
create trigger dojang_events_touch before update on public.dojang_events
  for each row execute function public.dojang_events_touch();

do $$ begin
  alter publication supabase_realtime add table public.dojang_events;
exception when others then null;
end $$;

-- 데모 도장에도 일정 예시 (데모 도장이 있을 때만)
insert into public.dojang_events (org_id, title, day, end_day, at_time, important, created_by)
select 'd0d0d0d0-0000-4000-8000-000000000001', x.title, x.day, x.end_day, x.at_time, x.important, null
  from (values
    ('승급심사', current_date + 5, null::date, '14:00'::time, true),
    ('겨울방학 특강', current_date + 12, current_date + 16, null::time, false),
    ('학부모 상담 주간', current_date + 2, current_date + 4, null::time, false)
  ) as x(title, day, end_day, at_time, important)
 where exists (select 1 from public.orgs where id = 'd0d0d0d0-0000-4000-8000-000000000001')
   and not exists (select 1 from public.dojang_events where org_id = 'd0d0d0d0-0000-4000-8000-000000000001');
-- 데모 학생 생일도 몇 명 (달력 생일 표시 예시)
update public.students set birth = make_date(2017, extract(month from current_date)::int, least(extract(day from current_date)::int + 3, 28))
 where org_id = 'd0d0d0d0-0000-4000-8000-000000000001' and code = '9001' and birth is null;
update public.students set birth = make_date(2015, extract(month from current_date)::int, 20)
 where org_id = 'd0d0d0d0-0000-4000-8000-000000000001' and code = '9003' and birth is null;
notify pgrst, 'reload schema';
