-- 띠 이름 바꾸기: '검빨띠' → '국기원' (앱은 예전 이름도 국기원으로 보여 주지만, 저장된 값도 맞춰 둠)
update public.students set belt_rank = '국기원' where belt_rank = '검빨띠';
