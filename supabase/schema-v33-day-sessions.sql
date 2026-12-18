-- v33: 요일마다 다른 부(시간대)
-- 학생마다 기본 부(session_no)는 그대로 두고, 요일마다 다른 부만 따로 적어 둬요. 예: {"월": 1, "수": 3}
-- Supabase → SQL Editor 에 붙여 넣고 Run 하세요. 여러 번 실행해도 괜찮아요.
alter table public.students add column if not exists day_sessions jsonb not null default '{}'::jsonb;
