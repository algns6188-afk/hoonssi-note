-- 강철노트 v28: 입시반 "품새 선수단 입시·성장 기록부" (월별)
-- schema-v27-pay-notice.sql 다음에 실행. 여러 번 실행해도 안전합니다.
-- · 학생 한 명 · 한 달에 한 장. 달마다 쌓여서 이력이 되고, 화면에서 달별 변화(그래프)를 봄
-- ※ 표 이름은 growth_books (growth_records 는 PC 프로그램 훈씨노트가 쓰는 표라 건드리지 않음)
-- · 관리자만 보고 쓸 수 있음 (선생님·학부모는 못 봄)
-- · 내용(data)은 JSON: 프로필·지망 대학 / 인바디 측정(여러 번) / 품새 기량 점수 1~5 / 지도자 피드백

create table if not exists public.growth_books (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  student_id uuid not null references public.students on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),   -- 2026-12
  data jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  unique (student_id, month)
);
create index if not exists growth_books_student_idx on public.growth_books (student_id, month);
alter table public.growth_books enable row level security;
grant select, insert, update, delete on public.growth_books to authenticated;

/* 관리자인지 (선생님 제외) */
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.members where user_id = auth.uid() and role = 'admin')
$$;
grant execute on function public.is_admin() to authenticated;

drop policy if exists growth_book_admin on public.growth_books;
create policy growth_book_admin on public.growth_books for all to authenticated
  using (org_id = public.my_org() and public.is_admin())
  with check (org_id = public.my_org() and public.is_admin());

/* 고친 사람·시각 자동 기록 */
create or replace function public.growth_book_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;
drop trigger if exists growth_book_touch on public.growth_books;
create trigger growth_book_touch before update on public.growth_books
  for each row execute function public.growth_book_touch();
notify pgrst, 'reload schema';
