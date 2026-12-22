-- 방학 차량표 (차량 > 방학 차량표): 방학 때 바뀌는 차량 시간·정류장·명단을 미리 짜 두고 한글(HWPX)로 출력
-- ※ 표 이름은 vacation_shuttles (훈씨노트가 쓰는 표와 겹치지 않게)
-- data 모양: { sessions: [{ no, label, to: { rows: [...] }, from: { rows: [...] } }] }
--   row: { kind: 'stop', time, days, place, address, names: [{name, days}], next: [{name, days}] } | { kind: 'sep', text }

create table if not exists public.vacation_shuttles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  title text not null default '방학 차량표',
  start_day date,
  end_day date,
  data jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists vacation_shuttles_org_idx on public.vacation_shuttles (org_id, updated_at desc);
alter table public.vacation_shuttles enable row level security;
grant select, insert, update, delete on public.vacation_shuttles to authenticated;

-- 원장님·선생님만 (학부모는 못 봄)
drop policy if exists vacation_shuttles_rw on public.vacation_shuttles;
create policy vacation_shuttles_rw on public.vacation_shuttles for all to authenticated
  using (org_id = public.my_org() and public.is_staff())
  with check (org_id = public.my_org() and public.is_staff());

create or replace function public.vacation_shuttles_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists vacation_shuttles_touch on public.vacation_shuttles;
create trigger vacation_shuttles_touch before update on public.vacation_shuttles
  for each row execute function public.vacation_shuttles_touch();
