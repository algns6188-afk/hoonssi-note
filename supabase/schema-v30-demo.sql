-- 강철노트 v30: 심사·체험용 "데모 태권도장" (가짜 데이터만)
-- schema-v29-todos.sql 다음에 실행. 여러 번 실행해도 안전합니다 (이미 있으면 다시 만들지 않음).
-- · 로그인 화면의 "둘러보기" 버튼은 이 데모 도장 계정으로만 들어감 → 실제 도장 데이터는 절대 안 보임
-- · 도장마다 데이터가 나뉘어 있어서(my_org) 데모 계정은 실제 도장의 학생·수납을 볼 수 없음
-- · 결제는 이지페이 테스트 상점(T0022738)이라 실제 돈이 나가지 않음
-- · AI 기능은 데모에서 막음 (도장 AI 요금이 나가지 않게)

alter table public.orgs add column if not exists demo boolean not null default false;

do $$
declare
  o uuid := 'd0d0d0d0-0000-4000-8000-000000000001';
  m text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM');
  s record; v uuid; st1 uuid; st2 uuid; st3 uuid; r1 uuid;
begin
  if exists (select 1 from public.orgs where id = o) then return; end if;

  insert into public.orgs (id, name, demo, bank_name, bank_account, account_holder, bank2_name, bank2_account, account2_holder, easypay_mid, easypay_live)
  values (o, '데모 태권도장', true, '데모은행', '000-0000-0000-01', '데모태권도장', '데모은행', '000-0000-0000-02', '데모태권도장', 'T0022738', false);

  insert into public.fee_items (org_id, name, default_amount, monthly, sort) values
    (o, '수련비', 150000, true, 1), (o, '심사비', 50000, false, 2), (o, '도복비', 40000, false, 3), (o, '대회 참가비', 70000, false, 4);

  -- 가짜 학생 (이름·번호 모두 가짜)
  insert into public.students (org_id, name, code, group_name, grade, school, session_no, shuttle_use, monthly_fee, active, joined_on)
  values
    (o, '김하늘', '9001', '초등부', '초3', '데모초', 1, true, 150000, true, current_date - 200),
    (o, '이도윤', '9002', '초등부', '초2', '데모초', 1, true, 150000, true, current_date - 150),
    (o, '박서아', '9003', '초등부', '초5', '데모초', 2, false, 150000, true, current_date - 300),
    (o, '최지후', '9004', '초등부', '초1', '데모초', 2, true, 150000, true, current_date - 40),
    (o, '정민준', '9005', '선수단', '초6', '데모초', 3, false, 180000, true, current_date - 500),
    (o, '강예린', '9006', '선수단', '중1', '데모중', 3, false, 180000, true, current_date - 420),
    (o, '윤시우', '9007', '입시반', '고2', '데모고', 4, false, 200000, true, current_date - 700),
    (o, '한유나', '9008', '중고등', '중2', '데모중', 4, false, 160000, true, current_date - 90),
    (o, '오지안', '9009', '초등부', '유7', '데모유치원', 1, true, 150000, true, current_date - 20),
    (o, '서준호', '9010', '일반부', '', '', 5, false, 150000, true, current_date - 60);

  for s in select id, name, code from public.students where org_id = o loop
    insert into public.student_contacts (student_id, name, phone, relation, sort)
      values (s.id, '', '010-0000-' || s.code, '어머니', 0);
  end loop;

  -- 이번 달 수련비: 절반은 납부, 절반은 미납 + 기타 청구
  insert into public.invoices (org_id, student_id, item_name, period, amount, due_date, status, paid_amount, paid_method, paid_at, created_by)
  select o, id, '수련비', m, monthly_fee, (m || '-10')::date,
         case when code::int % 2 = 0 then 'paid' else 'unpaid' end,
         case when code::int % 2 = 0 then monthly_fee end,
         case when code::int % 2 = 0 then 'transfer' end,
         case when code::int % 2 = 0 then now() - interval '3 days' end, null
    from public.students where org_id = o;
  insert into public.invoices (org_id, student_id, item_name, amount, due_date, created_by)
  select o, id, '심사비', 50000, current_date + 7, null from public.students where org_id = o and code in ('9001', '9003', '9005');

  -- 오늘 출석 몇 명
  insert into public.attendance (org_id, student_id, kind, at, source)
  select o, id, 'in', now() - interval '40 minutes', 'staff' from public.students where org_id = o and code in ('9001', '9002', '9005', '9007');

  -- 차량: 1호차, 정류장 3곳, 1부 등원 운행
  insert into public.vehicles (org_id, name, plate, capacity) values (o, '1호차', '데모 12가 3456', 15) returning id into v;
  insert into public.stops (org_id, name, address) values (o, '데모아파트 정문', '데모시 데모로 1') returning id into st1;
  insert into public.stops (org_id, name, address) values (o, '데모초 후문', '데모시 데모로 20') returning id into st2;
  insert into public.stops (org_id, name, address) values (o, '데모빌라 앞', '데모시 데모길 3') returning id into st3;
  insert into public.runs (org_id, vehicle_id, name, session_no, kind, class_start, sort) values (o, v, '1부 등원', 1, 'to', '14:00', 1) returning id into r1;
  insert into public.run_stops (run_id, stop_id, at_time) values (r1, st1, '13:35'), (r1, st2, '13:42'), (r1, st3, '13:48');
  insert into public.ride_assignments (run_stop_id, student_id, action)
  select rs.id, stu.id, 'board' from public.run_stops rs, public.students stu
   where rs.run_id = r1 and stu.org_id = o and (
     (rs.stop_id = st1 and stu.code in ('9001', '9009')) or (rs.stop_id = st2 and stu.code = '9002') or (rs.stop_id = st3 and stu.code = '9004'));

  -- 할 일 예시
  insert into public.dojang_todos (org_id, kind, title, due, created_by) values
    (o, 'todo', '12월 승급심사 신청서 협회 제출', current_date + 3, null),
    (o, 'todo', '매트 소독 업체 전화하기', null, null),
    (o, 'memo', '겨울방학 특강 회의', null, null);

  -- 데모 계정용 가입 코드 (1회용 · 데모 도장 전용)
  insert into public.invites (code, org_id, role, label, max_uses, expires_at, created_by)
  values ('DEMOADMIN1', o, 'staff', '데모 관리자', 1, now() + interval '7 days', null);
  insert into public.invites (code, org_id, role, student_ids, label, max_uses, expires_at, created_by)
  values ('DEMOPARENT', o, 'parent',
          array(select id from public.students where org_id = o and code in ('9001', '9009')), '데모 학부모', 1, now() + interval '7 days', null);
end $$;

/* 데모 관리자 계정은 데모 도장 안에서만 관리자로 (실제 도장과 무관) */
create or replace function public.demo_admin_promote() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.display_name = '데모 관리자' and exists (select 1 from public.orgs where id = new.org_id and demo) then
    new.role := 'admin';
  end if;
  return new;
end $$;
drop trigger if exists demo_admin_promote on public.members;
create trigger demo_admin_promote before insert on public.members
  for each row execute function public.demo_admin_promote();

/* 화면에서 "데모 도장"인지 알기 */
create or replace function public.org_is_demo() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select demo from public.orgs where id = public.my_org()), false)
$$;
grant execute on function public.org_is_demo() to authenticated;
notify pgrst, 'reload schema';
