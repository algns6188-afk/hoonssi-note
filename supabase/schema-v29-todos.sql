-- 강철노트 v29: 할 일 · 메모 (도장 공통 / 사범·관장 개인)
-- schema-v28-growth-book.sql 다음에 실행. 여러 번 실행해도 안전합니다.
-- ※ 표 이름은 dojang_todos (notes·tasks 는 PC 프로그램 훈씨노트가 쓰는 표라 건드리지 않음)
-- · owner 가 비어 있으면 "도장 공통" — 관장·사범 모두 보고 체크
-- · owner 가 있으면 그 사람 "개인" — 본인만 봄 (관장도 사범 개인 할 일은 못 봄)
-- · kind: todo(할 일, 체크) / memo(메모)

create table if not exists public.dojang_todos (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.orgs on delete cascade,
  owner uuid references auth.users on delete cascade,     -- null = 도장 공통
  kind text not null default 'todo' check (kind in ('todo', 'memo')),
  title text not null,
  body text not null default '',
  due date,
  done boolean not null default false,
  done_at timestamptz,
  done_by uuid,
  pinned boolean not null default false,
  source text not null default '',                        -- 'ai' = AI 가 정리해서 만든 것
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dojang_todos_org_idx on public.dojang_todos (org_id, done, created_at desc);
alter table public.dojang_todos enable row level security;
grant select, insert, update, delete on public.dojang_todos to authenticated;

drop policy if exists dojang_todos_rw on public.dojang_todos;
create policy dojang_todos_rw on public.dojang_todos for all to authenticated
  using (org_id = public.my_org() and public.is_staff() and (owner is null or owner = auth.uid()))
  with check (org_id = public.my_org() and public.is_staff() and (owner is null or owner = auth.uid()));

create or replace function public.dojang_todos_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  if new.done and not coalesce(old.done, false) then new.done_at := now(); new.done_by := auth.uid(); end if;
  if not new.done then new.done_at := null; new.done_by := null; end if;
  return new;
end $$;
drop trigger if exists dojang_todos_touch on public.dojang_todos;
create trigger dojang_todos_touch before update on public.dojang_todos
  for each row execute function public.dojang_todos_touch();

-- 실시간 반영 (다른 사범이 체크하면 바로 보이게)
do $$ begin
  alter publication supabase_realtime add table public.dojang_todos;
exception when others then null;
end $$;
notify pgrst, 'reload schema';
