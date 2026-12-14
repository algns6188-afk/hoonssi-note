-- v32: 일정표 공휴일 (임시공휴일·선거일·새 공휴일 자동 반영)
-- 정해진 공휴일·음력 공휴일·대체공휴일은 앱이 규칙으로 계산하고,
-- 이 표에는 그 밖의 날(임시공휴일, 선거일, 새로 지정된 공휴일)이 들어가요.
-- 매일 새벽 서버가 구글 공개 "대한민국의 휴일" 달력을 읽어 '공휴일'로 표시된 날을 자동으로 채워요.

create table if not exists public.kr_holidays (
  day date not null,
  name text not null,
  source text not null default 'manual',   -- manual | auto
  primary key (day, name)
);
alter table public.kr_holidays enable row level security;
drop policy if exists kr_holidays_read on public.kr_holidays;
create policy kr_holidays_read on public.kr_holidays for select using (true);
grant select on public.kr_holidays to anon, authenticated;

-- 이미 알려진 임시공휴일·선거일
insert into public.kr_holidays (day, name) values
  ('2024-04-10', '국회의원 선거일'),
  ('2024-10-01', '국군의 날(임시공휴일)'),
  ('2025-01-27', '임시공휴일'),
  ('2025-06-03', '대통령 선거일'),
  ('2026-06-03', '지방선거일'),
  ('2028-04-12', '국회의원 선거일'),
  ('2030-06-05', '지방선거일'),
  ('2032-04-14', '국회의원 선거일')
on conflict do nothing;

-- 자동 반영: 1) 달력 파일 요청 → 2) 10분 뒤 응답을 읽어 표에 반영
create extension if not exists pg_net;
create table if not exists public.kr_holiday_sync (id int primary key default 1, req bigint, at timestamptz, last_count int, last_ok timestamptz);
alter table public.kr_holiday_sync enable row level security;
insert into public.kr_holiday_sync (id) values (1) on conflict do nothing;

create or replace function public.kr_holiday_fetch() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare r bigint;
begin
  select net.http_get('https://calendar.google.com/calendar/ical/ko.south_korea%23holiday%40group.v.calendar.google.com/public/basic.ics', timeout_milliseconds := 20000) into r;
  update kr_holiday_sync set req = r, at = now() where id = 1;
end $$;

create or replace function public.kr_holiday_parse() returns int
language plpgsql security definer set search_path = public, extensions as $$
declare
  body text; ev text; d1 date; d2 date; nm text; descr text; n int := 0;
  rows_ jsonb := '[]'::jsonb;
begin
  select r.content into body from net._http_response r join kr_holiday_sync s on s.req = r.id
   where s.id = 1 and r.status_code = 200;
  if body is null then return -1; end if;
  body := replace(replace(body, E'\r\n', E'\n'), E'\n ', '');   -- 접힌 줄 펴기
  foreach ev in array (string_to_array(body, 'BEGIN:VEVENT')) loop
    d1 := to_date(substring(ev from 'DTSTART;VALUE=DATE:(\d{8})'), 'YYYYMMDD');
    d2 := to_date(substring(ev from 'DTEND;VALUE=DATE:(\d{8})'), 'YYYYMMDD');
    nm := substring(ev from E'\nSUMMARY:([^\n]*)');
    descr := substring(ev from E'\nDESCRIPTION:([^\n]*)');
    if d1 is null or nm is null or coalesce(descr, '') !~* '^(공휴일|public holiday)' then continue; end if;   -- 기념일 제외
    nm := replace(replace(nm, '\,', ','), '\;', ';');
    for i in 0 .. greatest(coalesce(d2 - d1, 1), 1) - 1 loop
      rows_ := rows_ || jsonb_build_object('day', d1 + i, 'name', left(nm, 60));
      n := n + 1;
    end loop;
  end loop;
  if n < 10 then return n; end if;   -- 응답이 이상하면 기존 값 유지
  delete from kr_holidays where source = 'auto';
  insert into kr_holidays (day, name, source)
    select (x->>'day')::date, x->>'name', 'auto' from jsonb_array_elements(rows_) x
    on conflict do nothing;
  update kr_holiday_sync set last_count = n, last_ok = now() where id = 1;
  return n;
end $$;
revoke all on function public.kr_holiday_fetch() from public, anon, authenticated;
revoke all on function public.kr_holiday_parse() from public, anon, authenticated;

-- 매일 03:10 요청, 03:20 반영 (한국시간)
do $$ begin
  perform cron.unschedule('kr-holiday-fetch') where exists (select 1 from cron.job where jobname = 'kr-holiday-fetch');
  perform cron.unschedule('kr-holiday-parse') where exists (select 1 from cron.job where jobname = 'kr-holiday-parse');
end $$;
select cron.schedule('kr-holiday-fetch', '10 18 * * *', $$select public.kr_holiday_fetch()$$);
select cron.schedule('kr-holiday-parse', '20 18 * * *', $$select public.kr_holiday_parse()$$);

-- 지금 한 번 요청 (10분 뒤 자동 반영되진 않으니 내일 새벽부터 반영돼요. 바로 보려면 1분 뒤 아래 줄만 따로 실행)
select public.kr_holiday_fetch();
-- select public.kr_holiday_parse();
