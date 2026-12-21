-- 띠·급수 관리 (학생 탭 > 띠 관리)
-- 유급자: 흰띠·노란띠·초록띠·파란띠·보라띠·밤띠·빨간띠·검빨띠
-- 유품(단)자: 1품~4품, 1단~4단
-- 값은 글자 그대로 저장 (예: '파란띠', '2품', '1단'). 비어 있으면 아직 안 정함.
alter table public.students add column if not exists belt_rank text;
