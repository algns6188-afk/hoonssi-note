// 강철노트 관리자 자동 입력 (Supabase Edge Function)
//  POST { text }                 → Claude 가 무슨 일인지 해석해서 "할 일 목록"(미리보기)만 돌려줌
//  POST { text, execute: [...] } → 관리자가 [반영]을 누르면 실제로 처리 + 타임라인 기록
//  POST { action: 'memo_ai', text } → 메모를 분석·요약해서 { title, summary, todos[] } 로 돌려줌 (저장은 화면에서)
//  POST { action: 'growth_photo', images: [{ media_type, data }] } → 입시·성장 기록부 사진을 읽어 칸별 값으로 돌려줌 (관리자만, 저장은 안 함)
//  POST { action: 'roster_photo', images, title } → 밴드 댓글 캡처에서 참가하는 아이를 찾아 학생 명단과 맞춰 돌려줌 (저장은 화면에서)
import Anthropic from 'npm:@anthropic-ai/sdk@1.6.0'
import { createClient } from 'npm:@supabase/supabase-js@2'

function serviceKey(): string {
  try {
    const m = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '')
    const v = m?.default ?? Object.values(m ?? {})[0]
    if (typeof v === 'string' && v) return v
  } catch {
    // 없음
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
}
const db = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: { persistSession: false } })

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}
const json = (v: unknown, status = 200): Response =>
  new Response(JSON.stringify(v), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

type ActionType = 'record_payment' | 'create_invoice' | 'cancel_invoice' | 'attendance' | 'absence' | 'add_payer' | 'ride' | 'student_add' | 'student_update' | 'todo_add' | 'memo_add' | 'event_add' | 'note'
interface Action {
  type: ActionType
  student_ids: string[]
  item_name: string | null
  period: string | null
  amount: number | null
  method: 'transfer' | 'cash' | 'card' | 'other' | null
  payer_name: string | null
  kind: 'in' | 'out' | null
  date: string | null
  time: string | null
  reason: string | null
  note: string | null
  ride?: { kind: string; scope: string; run: string; stop: string; to_stop: string }   // 차량 변경 (안 쓰면 빈 글자)
  changes?: { field: string; value: string }[]   // 학생 등록·정보 바꾸기
  absence_kind?: string                          // absent·sick·trip·early
  todo_scope?: string                            // shared(도장 공통)·mine(나만)
  end_date?: string | null                       // event_add: 여러 날 일정이면 끝나는 날
  summary: string
}

/* 비용: 복잡한 일이 아니라서 전부 가장 싼 Claude Haiku 5.5 (AI 비서·메모 요약 1~2원, 사진 1장 2~3원 수준).
   손글씨를 자주 잘못 읽으면 Supabase 비밀값 CLAUDE_PHOTO_MODEL=claude-sonnet-5-5 로 사진만 한 단계 위 모델로 바꿀 수 있음 */
const CHEAP_MODEL = 'claude-haiku-5-5'
const PHOTO_MODEL = (Deno.env.get('CLAUDE_PHOTO_MODEL') ?? '').trim() === 'claude-sonnet-5-5' ? 'claude-sonnet-5-5' : 'claude-haiku-5-5'

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: 'null' }] })
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reply', 'question', 'actions'],
  properties: {
    reply: { type: 'string', description: '관리자에게 보여줄 한두 문장 요약 (한국어)' },
    question: nullable({ type: 'string', description: '누구인지·무엇인지 확실하지 않을 때만 되묻는 질문. 이때 actions 는 빈 배열' }),
    actions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'student_ids', 'item_name', 'period', 'amount', 'method', 'payer_name', 'kind', 'date', 'time', 'reason', 'note', 'ride', 'changes', 'absence_kind', 'todo_scope', 'end_date', 'summary'],
        properties: {
          type: { type: 'string', enum: ['record_payment', 'create_invoice', 'cancel_invoice', 'attendance', 'absence', 'add_payer', 'ride', 'student_add', 'student_update', 'todo_add', 'memo_add', 'event_add', 'note'] },
          student_ids: { type: 'array', items: { type: 'string' } },
          item_name: nullable({ type: 'string' }),
          period: nullable({ type: 'string', description: 'YYYY-MM (수련비처럼 달이 있는 항목만)' }),
          amount: nullable({ type: 'integer' }),
          method: nullable({ type: 'string', enum: ['transfer', 'cash', 'card', 'other'] }),
          payer_name: nullable({ type: 'string' }),
          kind: nullable({ type: 'string', enum: ['in', 'out'] }),
          date: nullable({ type: 'string', description: 'YYYY-MM-DD' }),
          time: nullable({ type: 'string', description: 'HH:MM (24시간)' }),
          reason: nullable({ type: 'string' }),
          note: nullable({ type: 'string' }),
          ride: {
            type: 'object', additionalProperties: false, required: ['kind', 'scope', 'run', 'stop', 'to_stop'],
            description: 'type=ride 일 때만 채움. 다른 작업이면 모든 칸을 "" 로',
            properties: {
              kind: { type: 'string', enum: ['', 'add', 'skip', 'change'], description: 'add=탑승 추가, skip=안 탐, change=정류장 변경' },
              scope: { type: 'string', enum: ['', 'once', 'always'], description: 'once=그날 하루(date 필요), always=계속' },
              run: { type: 'string', description: '운행 이름 (아래 운행 목록에서, 예: "1부 등원")' },
              stop: { type: 'string', description: 'add·skip 의 정류장 이름 (운행 목록의 정류장 이름 그대로)' },
              to_stop: { type: 'string', description: 'change 일 때 새 정류장 이름' }
            }
          },
          changes: {
            type: 'array', description: 'student_add·student_update 일 때 바꿀 칸들. 다른 작업이면 빈 배열',
            items: {
              type: 'object', additionalProperties: false, required: ['field', 'value'],
              properties: {
                field: { type: 'string', enum: ['name', 'group_name', 'session_no', 'school', 'grade', 'phone', 'address', 'notes', 'monthly_fee', 'shuttle_use', 'active', 'guardian_phone', 'guardian_relation'] },
                value: { type: 'string', description: 'session_no·monthly_fee 는 숫자, shuttle_use·active 는 "true"/"false" (퇴관=active false)' }
              }
            }
          },
          absence_kind: { type: 'string', enum: ['', 'absent', 'sick', 'trip', 'early'], description: 'absence 일 때: absent=결석, sick=병가, trip=체험학습, early=조퇴. 다른 작업이면 ""' },
          todo_scope: { type: 'string', enum: ['', 'shared', 'mine'], description: 'todo_add·memo_add·event_add 일 때: shared=도장 공통, mine=나만 보기. 말이 없으면 shared' },
          end_date: nullable({ type: 'string', description: 'event_add 이고 여러 날 일정일 때 끝나는 날 YYYY-MM-DD. 하루 일정이면 null' }),
          summary: { type: 'string', description: '이 작업 한 줄 설명. 예: 김민준 11월 수련비 150,000원 납부 완료 (계좌이체)' }
        }
      }
    }
  }
}

const SYSTEM = `당신은 태권도장 관리 프로그램 "강철노트"의 입력 도우미입니다.
관장님·선생님이 짧게 쓴 메모를 읽고, 프로그램에서 처리할 작업 목록(actions)으로 바꿉니다. 직접 처리하지 않고 목록만 만듭니다. 관리자가 확인한 뒤 반영합니다.

작업 종류:
- record_payment: 입금·납부 완료. "김민준 11월 수련비 입금완료", "서연이 심사비 현금으로 받음". item_name 은 청구 항목 이름(수련비·심사비 등), 달이 있으면 period. method 는 말이 없으면 transfer(계좌이체), "현금"이면 cash, "카드"면 card. 금액을 말했으면 amount, 아니면 null(청구서 금액 사용). 입금자 이름을 말했으면 payer_name.
- create_invoice: 새로 청구. "민준이 도복비 3만원 청구". amount 필수(말 안 했으면 청구 항목 기본 금액). 기한을 말했으면 date.
- attendance: 출석 체크를 대신 기록. "민준이 어제 4시에 왔는데 체크 못함" → kind=in, date, time.
- absence: 결석. "서연이 내일 결석 (감기)" → date, reason.
- add_payer: 예금주명(입금자 이름) 등록. "민준이 아빠 이름 김철수로 입금함" → payer_name.
- ride: 차량(셔틀) 코스 변경. "테스트 1부등원 관산초 정문 추가" → ride.kind=add, ride.run="1부 등원", ride.stop="관산초 정문". "민준이 내일 하원차 안 탐" → kind=skip, scope=once, date=내일, run=그 아이가 타는 하원 운행. "서연이 3부 하원 내리는 곳 OO으로" → kind=change, ride.to_stop="OO". 날짜를 말하면 scope=once(그날만), 아니면 scope=always(계속). run·stop 은 아래 '운행 목록'에 있는 이름 그대로 씁니다. 목록에 없는 정류장이면 question 으로 되묻지 말고 그대로 적으세요(반영할 때 알려 줍니다).
- cancel_invoice: 청구 취소. "민준이 12월 수련비 청구 취소해줘" → item_name, period.
- student_add: 새 학생 등록. "김하늘 초3 2부 신규 등록, 엄마 010-1234-5678" → student_ids 는 빈 배열, changes 에 name(필수)·grade·session_no·group_name·school·guardian_phone·guardian_relation 등.
- student_update: 학생 정보 바꾸기. "민준이 3부로 변경", "서연이 퇴관", "지훈이 수련비 18만원으로", "하늘이 엄마 번호 010-…" → changes 에 바꿀 칸만. 퇴관이면 active=false, 다시 다니면 active=true.
- absence 의 종류는 absence_kind 로: 결석 absent, 병가·아파서 sick, 체험학습·여행 trip, 조퇴 early.
- todo_add: 할 일 등록. "매트 청소 업체 전화하기 할일 추가" → note 에 할 일 한 줄, 기한이 있으면 date, todo_scope(공통/나만).
- memo_add: 메모 저장. "메모: 다음 달 승급심사 12명 예정" → note 에 메모 내용, todo_scope.
- event_add: 일정(달력) 등록. "다음주 토요일 승급심사", "12/24 오후 3시 학부모 상담", "1/5~1/9 겨울방학 특강" → note 에 일정 제목, date 에 날짜, 시간을 말했으면 time(HH:MM, 오후 3시=15:00), 여러 날이면 end_date, 덧붙인 설명이 있으면 reason, todo_scope(나만 보기라고 하면 mine). "할 일"이라고 하면 todo_add, "일정·약속·행사·심사·대회·상담"처럼 날짜가 핵심이면 event_add 입니다.
- 질문(예: "이번 달 미납자 누구야?", "오늘 결석 누구야?", "민준이 몇 부야?")이면 actions 는 빈 배열로 두고, 아래 자료를 보고 reply 에 바로 답합니다. 자료에 없는 것은 모른다고 말합니다.
- note: 위에 해당하지 않는 내용은 note 로 그대로 기록만. reply 에서 "자동 처리하지 않는 내용이라 타임라인에 메모로 남겨요"라고 알려 주세요.

규칙:
- 학생은 아래 목록의 id 로 지정합니다. "민준이"처럼 이름 일부·애칭도 맞추고, 입금자 이름(예금주명)으로도 찾습니다.
- 같은 이름이 여러 명이거나 누군지 확실하지 않으면 추측하지 말고 question 으로 되묻고 actions 는 빈 배열로 둡니다.
- 날짜(오늘·내일·어제·요일)는 아래 '오늘'을 기준으로 YYYY-MM-DD 로 계산합니다. "11월 수련비"의 연도는 오늘과 가장 가까운 해입니다.
- "15만" = 150000, "3만5천" = 35000 처럼 금액을 숫자로 바꿉니다.
- 한 메모에 여러 일이 있으면 여러 작업으로 나눕니다. 여러 학생이면 student_ids 에 모두 넣습니다.
- 각 작업의 summary 는 학생 이름이 들어간 한국어 한 줄로 씁니다. 쓰지 않는 칸은 null 로 둡니다(ride·absence_kind·todo_scope 는 "", changes 는 빈 배열).`

const KDAY = ['일', '월', '화', '수', '목', '금', '토']
const kstNow = () => new Date(Date.now() + 9 * 3600_000)
const kstDate = () => kstNow().toISOString().slice(0, 10)

async function staffOf(req: Request) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const { data } = await db.auth.getUser(token)
  if (!data.user) return null
  const { data: m } = await db.from('members').select('user_id,org_id,role,display_name').eq('user_id', data.user.id).maybeSingle()
  return m && (m.role === 'admin' || m.role === 'staff') ? m : null
}

async function loadContext(org: string) {
  const [s, p, i, f] = await Promise.all([
    db.from('students').select('*').eq('org_id', org).order('name'),
    db.from('payer_names').select('student_id,name'),
    db.from('invoices').select('id,student_id,item_name,period,amount,status').eq('org_id', org).in('status', ['unpaid', 'reported']).order('created_at'),
    db.from('fee_items').select('name,default_amount,monthly').eq('org_id', org).eq('active', true).order('sort')
  ])
  const [r, rs, st] = await Promise.all([
    db.from('runs').select('id,name,kind,active').eq('org_id', org).eq('active', true).order('sort'),
    db.from('run_stops').select('id,run_id,stop_id,at_time'),
    db.from('stops').select('id,name,parent_name').eq('org_id', org)
  ])
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  const plus = (n: number) => new Date(Date.parse(today + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
  const [at, ab, ev] = await Promise.all([
    db.from('attendance').select('student_id,kind,at').eq('org_id', org).gte('at', new Date(`${today}T00:00:00+09:00`).toISOString()),
    db.from('absences').select('student_id,reason,kind').eq('org_id', org).eq('date', today),
    db.from('dojang_events').select('title,day,end_day,at_time').eq('org_id', org).is('owner', null).gte('day', plus(-7)).lte('day', plus(60)).order('day')
  ])
  return { students: s.data ?? [], payers: p.data ?? [], invoices: i.data ?? [], items: f.data ?? [], runs: r.data ?? [], runStops: rs.data ?? [], stops: st.data ?? [],
    todayAtt: at.data ?? [], todayAbs: ab.data ?? [], events: (ev.data ?? []) as { title: string; day: string; end_day: string | null; at_time: string | null }[] }
}
const KIND_KO: Record<string, string> = { to: '등원', from: '하원', mixed: '하원+등원' }

/* ---------------- 1) 해석 (미리보기) ---------------- */

/**
 * AI 키 고르기: 키 모양을 보고 Claude(sk-ant-…) / GPT(OpenAI, sk-proj-… · sk-…) 를 자동 선택.
 * Supabase 비밀값 이름은 ANTHROPIC_API_KEY 또는 OPENAI_API_KEY 아무거나 써도 됨.
 */
function pickAi(): { provider: 'claude' | 'openai'; key: string } | null {
  const a = (Deno.env.get('ANTHROPIC_API_KEY') ?? '').trim()
  const o = (Deno.env.get('OPENAI_API_KEY') ?? '').trim()
  if (a.startsWith('sk-ant-')) return { provider: 'claude', key: a }
  if (o) return { provider: 'openai', key: o }
  if (a) return { provider: a.startsWith('sk-') ? 'openai' : 'claude', key: a }
  return null
}

/** GPT(OpenAI)로 해석 — 같은 JSON 형식으로 받음 */
async function askOpenAI(key: string, system: string, user: string): Promise<string> {
  const res = await fetch((Deno.env.get('OPENAI_BASE_URL') ?? 'https://api.openai.com/v1') + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini',
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      response_format: { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: SCHEMA } }
    })
  })
  const body = await res.text()
  if (!res.ok) throw new Error(`openai ${res.status} ${body.slice(0, 300)}`)
  const j = JSON.parse(body)
  const msg = j.choices?.[0]?.message
  if (msg?.refusal) throw new Error('refusal')
  if (!msg?.content) throw new Error('empty')
  return msg.content as string
}

async function plan(text: string, org: string) {
  const ai = pickAi()
  if (!ai) return { error: 'no_api_key' }
  const ctx = await loadContext(org)
  const ids = new Set(ctx.students.map((s) => s.id))
  const payersOf = (id: string) => ctx.payers.filter((p) => p.student_id === id).map((p) => p.name)
  const nameOf = (id: string) => ctx.students.find((s) => s.id === id)?.name ?? ''
  const label = (it: { item_name: string; period: string | null }) => (it.period ? `${Number(it.period.slice(5, 7))}월 ` : '') + it.item_name
  const now = kstNow()
  // 부: 기본 부 + 요일마다 다르면 "월1·수3"
  const daySess = (st: Record<string, unknown>) => {
    const base = st.session_no ? `${st.session_no}부` : '-'
    const m = (st.day_sessions ?? {}) as Record<string, number>
    const diff = Object.entries(m).filter(([, n]) => n && n !== st.session_no)
    return diff.length ? `${base} (요일별 ${diff.map(([d, n]) => `${d}${n}부`).join('·')})` : base
  }

  const context = [
    `오늘: ${kstDate()} (${KDAY[now.getUTCDay()]}요일) ${now.toISOString().slice(11, 16)}`,
    '',
    '학생 목록 (id | 이름 | 부 | 학년 | 수업 | 차량 | 월 수련비 | 출석번호 | 예금주명 | 상태):',
    ...ctx.students.map((s) => `${s.id} | ${s.name} | ${s.group_name || '-'} | ${s.grade || '-'} | ${daySess(s)} | ${s.shuttle_use ? '차량' : '-'} | ${s.monthly_fee ?? '-'} | ${s.code} | ${payersOf(s.id).join(', ') || '-'} | ${s.active ? '재원' : '퇴관'}`),
    '',
    `오늘 출결: 등원 ${new Set(ctx.todayAtt.filter((x) => x.kind === 'in').map((x) => x.student_id)).size}명 · 하원 ${new Set(ctx.todayAtt.filter((x) => x.kind === 'out').map((x) => x.student_id)).size}명`,
    `오늘 결석·병가 등: ${ctx.todayAbs.map((x) => `${nameOf(x.student_id)}(${({ sick: '병가', trip: '체험학습', early: '조퇴' } as Record<string, string>)[x.kind ?? ''] ?? '결석'}${x.reason ? ' ' + x.reason : ''})`).join(', ') || '없음'}`,
    '',
    '미납 청구 (학생 | 항목 | 금액 | 상태):',
    ...(ctx.invoices.length ? ctx.invoices.map((v) => `${nameOf(v.student_id)} | ${label(v)} | ${v.amount} | ${v.status === 'reported' ? '학부모 입금 신고' : '미납'}`) : ['(없음)']),
    '',
    '청구 항목 (이름 | 기본 금액 | 매달):',
    ...ctx.items.map((i) => `${i.name} | ${i.default_amount} | ${i.monthly ? '예' : '아니오'}`),
    '',
    '도장 일정 (지난 7일~앞으로 60일):',
    ...(ctx.events.length ? ctx.events.map((e) => `${e.day}${e.end_day && e.end_day !== e.day ? '~' + e.end_day : ''}${e.at_time ? ' ' + String(e.at_time).slice(0, 5) : ''} ${e.title}`) : ['(없음)']),
    '',
    '운행 목록 (운행 이름 [종류]: 정류장들):',
    ...ctx.runs.map((r) => `${r.name} [${KIND_KO[r.kind] ?? r.kind}]: ${ctx.runStops.filter((x) => x.run_id === r.id).sort((a, b) => String(a.at_time).localeCompare(String(b.at_time)))
      .map((x) => ctx.stops.find((q) => q.id === x.stop_id)?.name).filter(Boolean).join(', ') || '(정류장 없음)'}`)
  ].join('\n')

  const userMsg = `${context}\n\n관리자 메모:\n<memo>\n${text}\n</memo>`
  let raw: string
  if (ai.provider === 'openai') {
    raw = await askOpenAI(ai.key, SYSTEM, userMsg)
  } else {
    raw = await askClaude(ai.key, userMsg)
  }
  const out = JSON.parse(raw) as { reply: string; question: string | null; actions: Action[] }
  // 목록에 없는 학생 id 는 버림 (안전장치)
  out.actions = out.actions
    .map((a) => ({ ...a, student_ids: a.student_ids.filter((id) => ids.has(id)) }))
    // 학생이 없어도 되는 작업(메모·신규 등록·할 일·메모 등록)은 그대로 두고, 나머지는 학생이 있어야 해요
    .filter((a) => ['note', 'student_add', 'todo_add', 'memo_add', 'event_add'].includes(a.type) || a.student_ids.length > 0)
  return { ...out, ai: ai.provider, students: Object.fromEntries(ctx.students.map((s) => [s.id, s.name])) }
}

async function askClaude(key: string, userMsg: string): Promise<string> {
  const client = new Anthropic({ apiKey: key })
  const res = await client.beta.messages.create({
    model: CHEAP_MODEL,   // 글 정리는 가벼운 일이라 가장 싼 모델 (1번에 1~2원 수준)
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: 'user', content: userMsg }]
  } as Parameters<typeof client.beta.messages.create>[0])

  if ((res as { stop_reason?: string }).stop_reason === 'refusal') throw new Error('refusal')
  const block = (res as { content: { type: string; text?: string }[] }).content.find((c) => c.type === 'text')
  if (!block?.text) throw new Error('empty')
  return block.text
}

/* ---------------- 메모 분석·요약 → 메모 + 할 일 ---------------- */

const MEMO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'summary', 'todos'],
  properties: {
    title: { type: 'string', description: '메모 제목 (20자 안쪽)' },
    summary: { type: 'string', description: '핵심만 정리한 요약. 줄마다 "• " 로 시작하는 3~7줄' },
    todos: {
      type: 'array', description: '메모 안에서 실제로 해야 할 일만. 없으면 빈 배열',
      items: {
        type: 'object', additionalProperties: false, required: ['title', 'due'],
        properties: {
          title: { type: 'string', description: '할 일 한 줄 (동사로 끝나게, 30자 안쪽)' },
          due: nullable({ type: 'string', description: '기한이 적혀 있으면 YYYY-MM-DD, 없으면 null' })
        }
      }
    }
  }
}
const MEMO_SYSTEM = `너는 태권도장 관장·사범의 업무 메모를 정리한다. 받은 메모를 읽고
1) 짧은 제목, 2) 핵심 요약(• 로 시작하는 3~7줄), 3) 실제로 해야 할 일 목록을 만든다.
규칙: 메모에 없는 내용을 지어내지 않는다. 사람 이름·금액·날짜는 그대로 옮긴다. "다음 주 화요일" 같은 날짜는 오늘 날짜를 기준으로 YYYY-MM-DD 로 바꾼다. 할 일이 없으면 빈 배열.`

async function memoAi(text: string) {
  if (!text) return { error: 'empty' }
  const ai = pickAi()
  if (!ai) return { error: 'no_api_key' }
  const now = kstNow()
  const userMsg = `오늘: ${kstDate()} (${KDAY[now.getUTCDay()]}요일)\n\n메모:\n<memo>\n${text}\n</memo>`
  let raw: string
  if (ai.provider === 'openai') {
    const res = await fetch((Deno.env.get('OPENAI_BASE_URL') ?? 'https://api.openai.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini',
        messages: [{ role: 'system', content: MEMO_SYSTEM }, { role: 'user', content: userMsg }],
        response_format: { type: 'json_schema', json_schema: { name: 'memo', strict: true, schema: MEMO_SCHEMA } }
      })
    })
    const body = await res.text()
    if (!res.ok) throw new Error(`openai ${res.status} ${body.slice(0, 300)}`)
    const msg = JSON.parse(body).choices?.[0]?.message
    if (msg?.refusal) throw new Error('refusal')
    if (!msg?.content) throw new Error('empty')
    raw = msg.content as string
  } else {
    const client = new Anthropic({ apiKey: ai.key })
    const res = await client.beta.messages.create({
      model: CHEAP_MODEL,
      max_tokens: 8000,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: MEMO_SCHEMA } },
      system: MEMO_SYSTEM,
      messages: [{ role: 'user', content: userMsg }]
    } as Parameters<typeof client.beta.messages.create>[0])
    if ((res as { stop_reason?: string }).stop_reason === 'refusal') throw new Error('refusal')
    const block = (res as { content: { type: string; text?: string }[] }).content.find((c) => c.type === 'text')
    if (!block?.text) throw new Error('empty')
    raw = block.text
  }
  return { ok: true, ai: ai.provider, result: JSON.parse(raw) }
}

/* ---------------- 입시·성장 기록부 사진 읽기 ---------------- */

// 빈 칸은 null 대신 "" (숫자도 글자로 받음) — Claude 는 null 허용 칸을 16개까지만 받아서
const str = { type: 'string', description: '비어 있으면 ""' }
const num = { type: 'string', description: '숫자만 (예: 54.8). 비어 있으면 ""' }
const score = { type: 'integer', description: '동그라미·체크한 숫자 1~5. 표시가 없으면 0' }
const GROWTH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['month', 'student_name', 'profile', 'inbody', 'scores', 'injury', 'feedback', 'unreadable'],
  properties: {
    month: { type: 'integer', description: '오른쪽 위 "월" 칸에 적힌 달 (1~12). 없으면 0' },
    student_name: str,
    profile: {
      type: 'object', additionalProperties: false,
      required: ['school_grade', 'poom', 'main_poomsae', 'free_skill', 'attendance', 'subject_grade', 'univ1', 'univ2', 'univ3', 'final_goal'],
      properties: {
        school_grade: str, poom: str, main_poomsae: str, free_skill: str, attendance: str,
        subject_grade: str, univ1: str, univ2: str, univ3: str, final_goal: str
      }
    },
    inbody: {
      type: 'array', description: '체성분 표에서 값이 적힌 줄만',
      items: {
        type: 'object', additionalProperties: false,
        required: ['date', 'height', 'weight', 'muscle', 'fat', 'fitness_note', 'balance_note'],
        properties: {
          date: { type: 'string', description: '측정일자 M/D 형식 그대로 (예: 12/3). 비어 있으면 ""' },
          height: { type: 'string', description: '키(cm). 표 왼쪽 여백 등 그 줄 옆에 따로 적힌 숫자(예: 175). 비어 있으면 ""' }, weight: num, muscle: num, fat: num, fitness_note: str, balance_note: str
        }
      }
    },
    scores: {
      type: 'object', additionalProperties: false,
      required: ['accuracy', 'expression', 'jump', 'spin'],
      properties: { accuracy: score, expression: score, jump: score, spin: score }
    },
    injury: str,
    feedback: {
      type: 'object', additionalProperties: false,
      required: ['growth', 'competition', 'next_goal', 'coach'],
      properties: { growth: str, competition: str, next_goal: str, coach: str }
    },
    unreadable: { type: 'array', items: { type: 'string' }, description: '글씨가 흐리거나 애매해서 확신이 없는 칸 이름 (한국어)' }
  }
}
const GROWTH_SYSTEM = `너는 태권도장 관리자를 돕는다. 사진은 손으로 작성한 "품새 선수단 입시·성장 기록부" 종이(1~2장)다.
칸 이름과 JSON 필드:
1. 선수 프로필: 선수 성명=student_name, 학교/학년=profile.school_grade, 현재 품·단=profile.poom, 주특기 품새=profile.main_poomsae, 자유품새 기술=profile.free_skill, 출결 상황=profile.attendance, 교과 등급=profile.subject_grade, 지망 대학 1·2·3지망=profile.univ1·univ2·univ3, 최종 목표=profile.final_goal
2. 체성분(InBody)·체력 표의 각 줄: 측정일자=date, 키(cm)=height(표 칸이 없어 줄 왼쪽 여백에 적기도 함, 예: 175), 체중(kg)=weight, 골격근량(kg)=muscle, 체지방률(%)=fat, 기초 체력 특이사항=fitness_note, 신체 균형 및 고관절 가동성 피드백=balance_note
3. 품새 세부 기량(①~⑤ 중 동그라미): [정확성]=scores.accuracy, [표현력]=scores.expression, [도약력]=scores.jump, [회전력]=scores.spin, 부상·컨디션=injury
4. 지도자 피드백: 이달의 주요 성장 및 성취=feedback.growth, 전국대회 실적 및 상장 관리=feedback.competition, 다음 달 목표 및 입시 제언=feedback.next_goal, 지도진 종합 피드백=feedback.coach
규칙: 적힌 글자를 그대로 옮긴다(요약·추측·보정 금지). 비어 있는 글자 칸은 "", 점수 칸은 0, 월은 0. 인쇄된 안내 문구(예: "유연성·밸런스·탄력 등 자유 기술")는 값이 아니다. 숫자 칸은 숫자만. 확신이 없는 칸은 읽은 대로 넣고 unreadable 에 칸 이름을 적는다.`

type Img = { media_type: string; data: string }
async function readGrowthPhoto(images: unknown) {
  const imgs = (Array.isArray(images) ? images : []).filter((x): x is Img =>
    !!x && typeof (x as Img).data === 'string' && /^image\/(jpeg|png|webp|gif)$/.test((x as Img).media_type)).slice(0, 4)
  if (!imgs.length) return { error: 'no_image' }
  if (imgs.reduce((n, i) => n + i.data.length, 0) > 18_000_000) return { error: 'too_big' }
  const ai = pickAi()
  if (!ai) return { error: 'no_api_key' }
  const ask = '이 기록부 사진에서 칸별 값을 읽어 주세요.'
  let raw: string
  if (ai.provider === 'openai') {
    const res = await fetch((Deno.env.get('OPENAI_BASE_URL') ?? 'https://api.openai.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini',
        messages: [
          { role: 'system', content: GROWTH_SYSTEM },
          { role: 'user', content: [...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.media_type};base64,${i.data}` } })), { type: 'text', text: ask }] }
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'growth', strict: true, schema: GROWTH_SCHEMA } }
      })
    })
    const body = await res.text()
    if (!res.ok) throw new Error(`openai ${res.status} ${body.slice(0, 300)}`)
    const msg = JSON.parse(body).choices?.[0]?.message
    if (msg?.refusal) throw new Error('refusal')
    if (!msg?.content) throw new Error('empty')
    raw = msg.content as string
  } else {
    const client = new Anthropic({ apiKey: ai.key })
    const res = await client.beta.messages.create({
      model: PHOTO_MODEL,
      max_tokens: 16000,
      ...(PHOTO_MODEL === 'claude-sonnet-5-5' ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      output_config: { effort: 'low', format: { type: 'json_schema', schema: GROWTH_SCHEMA } },
      system: GROWTH_SYSTEM,
      messages: [{
        role: 'user',
        content: [
          ...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })),
          { type: 'text', text: ask }
        ]
      }]
    } as Parameters<typeof client.beta.messages.create>[0])
    if ((res as { stop_reason?: string }).stop_reason === 'refusal') throw new Error('refusal')
    const block = (res as { content: { type: string; text?: string }[] }).content.find((c) => c.type === 'text')
    if (!block?.text) throw new Error('empty')
    raw = block.text
  }
  return { ok: true, ai: ai.provider, result: tidyGrowth(JSON.parse(raw)) }
}

/** "" → null, 숫자 글자 → 숫자, 0점 → null (화면은 예전 형식 그대로 받게) */
function tidyGrowth(r: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const s = (v: unknown): string | null => { const t = typeof v === 'string' ? v.trim() : v == null ? '' : String(v); return t ? t : null }
  const n = (v: unknown): number | null => { const t = String(v ?? '').replace(/[^\d.]/g, ''); return t && !isNaN(Number(t)) ? Number(t) : null }
  const sc = (v: unknown): number | null => (typeof v === 'number' && v >= 1 && v <= 5 ? Math.round(v) : null)
  const obj = (o: unknown, f: (v: unknown) => unknown) => Object.fromEntries(Object.entries((o ?? {}) as Record<string, unknown>).map(([k, v]) => [k, f(v)]))
  return {
    month: typeof r.month === 'number' && r.month >= 1 && r.month <= 12 ? r.month : null,
    student_name: s(r.student_name),
    profile: obj(r.profile, s),
    inbody: (Array.isArray(r.inbody) ? r.inbody : []).map((x: Record<string, unknown>) => ({
      date: s(x.date), height: n(x.height), weight: n(x.weight), muscle: n(x.muscle), fat: n(x.fat), fitness_note: s(x.fitness_note), balance_note: s(x.balance_note)
    })).filter((x: Record<string, unknown>) => Object.values(x).some((v) => v != null)),
    scores: obj(r.scores, sc),
    injury: s(r.injury),
    feedback: obj(r.feedback, s),
    unreadable: Array.isArray(r.unreadable) ? r.unreadable.filter((x: unknown) => typeof x === 'string') : []
  }
}

/* ---------------- 밴드 댓글 캡처 → 명단 ---------------- */

const ROSTER_SYSTEM = `너는 태권도장 관리자를 돕는다. 사진은 도장이 네이버 밴드에 올린 게시글(특강·체험학습 등 신청 받기)에 학부모들이 단 댓글을 캡처한 것이다.
할 일: 댓글마다 신청(참가)하는 아이 이름을 찾고, 아래 "도장 학생 명단"에서 같은 아이의 번호를 찾는다.
- 도장이 쓴 게시글 본문, 공지, 도장 답글은 댓글이 아니다(넣지 않음).
- 댓글 작성자 이름도 단서다: "김하늘맘", "하늘엄마", "김하늘 어머니"처럼 아이 이름이 들어 있으면 그 아이. 작성자 이름이 아이 본인 이름일 수도 있다.
- 성을 빼고 "하늘이", "하늘" 처럼 써도 명단에서 그 이름인 아이가 한 명뿐이면 그 번호. 여러 명이면 맞을 수 있는 번호를 모두 넣는다. 명단에 없으면 빈 배열.
- 한 댓글에 형제 여러 명이면 kids 에 각각 넣는다. 이름 없이 "참석이요"만 있으면 작성자 이름으로 판단한다.
- 같은 댓글이 여러 사진에 겹쳐 찍혔으면 한 번만 넣는다.
- intent: 참가·신청이면 join, 취소·불참이면 cancel, 질문·기타면 other.
- writer 와 text 는 보이는 그대로 짧게 옮긴다(text 는 80자 이내).`

const ROSTER_SCHEMA = {
  type: 'object',
  properties: {
    comments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          writer: { type: 'string', description: '댓글 작성자 이름 (보이는 그대로)' },
          text: { type: 'string', description: '댓글 내용 (80자 이내)' },
          intent: { type: 'string', enum: ['join', 'cancel', 'other'] },
          kids: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                written: { type: 'string', description: '댓글·작성자에서 찾은 아이 이름 (보이는 그대로)' },
                matched: { type: 'array', items: { type: 'integer' }, description: '도장 학생 명단 번호들 (없으면 빈 배열)' }
              },
              required: ['written', 'matched'],
              additionalProperties: false
            }
          }
        },
        required: ['writer', 'text', 'intent', 'kids'],
        additionalProperties: false
      }
    }
  },
  required: ['comments'],
  additionalProperties: false
}

async function readRosterPhoto(images: unknown, title: string, org: string) {
  const imgs = (Array.isArray(images) ? images : []).filter((x): x is Img =>
    !!x && typeof (x as Img).data === 'string' && /^image\/(jpeg|png|webp|gif)$/.test((x as Img).media_type)).slice(0, 12)
  if (!imgs.length) return { error: 'no_image' }
  if (imgs.reduce((n, i) => n + i.data.length, 0) > 24_000_000) return { error: 'too_big' }
  const ai = pickAi()
  if (!ai) return { error: 'no_api_key' }
  const { data: st } = await db.from('students').select('id,name,grade,session_no,active').eq('org_id', org).order('name')
  const list = ((st ?? []) as { id: string; name: string; grade: string | null; session_no: number | null; active: boolean }[]).filter((x) => x.active !== false)
  const roster = list.map((x, i) => `${i + 1}. ${x.name}${[x.grade, x.session_no ? `${x.session_no}부` : ''].filter(Boolean).length ? ` (${[x.grade, x.session_no ? `${x.session_no}부` : ''].filter(Boolean).join('·')})` : ''}`).join('\n')
  const ask = `명단 이름: ${title || '(없음)'}\n\n도장 학생 명단:\n${roster || '(없음)'}\n\n캡처 사진 ${imgs.length}장에서 댓글을 읽어 주세요.`
  let raw: string
  if (ai.provider === 'openai') {
    const res = await fetch((Deno.env.get('OPENAI_BASE_URL') ?? 'https://api.openai.com/v1') + '/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${ai.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini',
        messages: [
          { role: 'system', content: ROSTER_SYSTEM },
          { role: 'user', content: [...imgs.map((i) => ({ type: 'image_url', image_url: { url: `data:${i.media_type};base64,${i.data}` } })), { type: 'text', text: ask }] }
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'roster', strict: true, schema: ROSTER_SCHEMA } }
      })
    })
    const body = await res.text()
    if (!res.ok) throw new Error(`openai ${res.status} ${body.slice(0, 300)}`)
    const msg = JSON.parse(body).choices?.[0]?.message
    if (msg?.refusal) throw new Error('refusal')
    if (!msg?.content) throw new Error('empty')
    raw = msg.content as string
  } else {
    const client = new Anthropic({ apiKey: ai.key })
    const res = await client.beta.messages.create({
      model: PHOTO_MODEL,
      max_tokens: 16000,
      ...(PHOTO_MODEL === 'claude-sonnet-5-5' ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
      output_config: { effort: 'low', format: { type: 'json_schema', schema: ROSTER_SCHEMA } },
      system: ROSTER_SYSTEM,
      messages: [{
        role: 'user',
        content: [
          ...imgs.map((i) => ({ type: 'image', source: { type: 'base64', media_type: i.media_type, data: i.data } })),
          { type: 'text', text: ask }
        ]
      }]
    } as Parameters<typeof client.beta.messages.create>[0])
    if ((res as { stop_reason?: string }).stop_reason === 'refusal') throw new Error('refusal')
    const block = (res as { content: { type: string; text?: string }[] }).content.find((c) => c.type === 'text')
    if (!block?.text) throw new Error('empty')
    raw = block.text
  }
  const r = JSON.parse(raw) as { comments?: { writer?: string; text?: string; intent?: string; kids?: { written?: string; matched?: number[] }[] }[] }
  const s = (v: unknown, n: number): string => (typeof v === 'string' ? v.trim().slice(0, n) : '')
  return {
    ok: true,
    ai: ai.provider,
    comments: (r.comments ?? []).map((c) => ({
      writer: s(c.writer, 40),
      text: s(c.text, 120),
      intent: c.intent === 'cancel' || c.intent === 'other' ? c.intent : 'join',
      kids: (c.kids ?? []).map((k) => ({
        written: s(k.written, 30),
        students: [...new Set((k.matched ?? []).filter((i) => Number.isInteger(i) && i >= 1 && i <= list.length))].slice(0, 5).map((i) => ({ id: list[i - 1].id, name: list[i - 1].name }))
      })).filter((k) => k.written || k.students.length)
    }))
  }
}

/* ---------------- 2) 반영 ---------------- */

const KST_ISO = (date: string | null, time: string | null) => {
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : kstDate()
  const t = time && /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, '0') : kstNow().toISOString().slice(11, 16)
  return new Date(`${d}T${t}:00+09:00`).toISOString()
}

/** 로그인한 관리자 권한으로 부르는 DB (차량 변경 신청·승인 함수가 "누가 했는지"를 봄) */
function userDb(token: string) {
  let anon = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
  if (!anon) { try { const m = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? ''); anon = m?.default ?? Object.values(m ?? {})[0] ?? '' } catch { /* 없음 */ } }
  return createClient(Deno.env.get('SUPABASE_URL')!, anon, { auth: { persistSession: false }, global: { headers: { Authorization: `Bearer ${token}` } } })
}
const normKo = (x: string) => (x ?? '').replace(/[\s·()\-_/]/g, '').toLowerCase()

async function run(actions: Action[], text: string, member: { user_id: string; org_id: string; display_name: string }, token = '') {
  const org = member.org_id
  const ctx = await loadContext(org)
  const ids = new Set(ctx.students.map((s) => s.id))
  const results: { summary: string; ok: boolean; detail?: string }[] = []

  for (const a of actions) {
    const sids = a.student_ids.filter((id) => ids.has(id))
    try {
      const noStudent = ['note', 'student_add', 'todo_add', 'memo_add', 'event_add'].includes(a.type)
      if (!noStudent && !sids.length) throw new Error('학생을 찾지 못했어요')
      if (noStudent && a.type !== 'note') { await solo(a); results.push({ summary: a.summary, ok: true }); continue }
      for (const sid of sids) await one(a, sid)
      if (a.type === 'note') {
        await db.from('timeline').insert({ org_id: org, kind: 'note', summary: `📝 ${a.note ?? a.summary}`, student_id: sids[0] ?? null, actor: member.user_id })
      }
      results.push({ summary: a.summary, ok: true })
    } catch (e) {
      results.push({ summary: a.summary, ok: false, detail: e instanceof Error ? e.message : String(e) })
    }
  }

  const done = results.filter((r) => r.ok).map((r) => r.summary)
  if (done.length) {
    await db.from('timeline').insert({
      org_id: org, kind: 'assistant', actor: member.user_id,
      summary: `🤖 "${text.slice(0, 80)}" → ${done.join(' / ')}${member.display_name ? ` — ${member.display_name}` : ''}`
    })
  }
  return { results }

  async function one(a: Action, sid: string) {
    const st = ctx.students.find((s) => s.id === sid)!
    const item = (a.item_name ?? '').trim()
    const defaultFor = (name: string) =>
      name === '수련비' ? st.monthly_fee ?? ctx.items.find((i) => i.name === '수련비')?.default_amount ?? 0 : ctx.items.find((i) => i.name === name)?.default_amount ?? 0

    switch (a.type) {
      case 'record_payment': {
        if (!item) throw new Error('어떤 항목인지 몰라요')
        let { data: inv } = await db.from('invoices').select('*').eq('student_id', sid).in('status', ['unpaid', 'reported'])
          .eq('item_name', item).order('created_at').limit(20)
        let target = (inv ?? []).find((v) => !a.period || v.period === a.period)
        if (!target) {
          const amount = a.amount ?? defaultFor(item)
          if (!amount) throw new Error('청구서가 없고 금액도 몰라요')
          const r = await db.from('invoices').insert({
            org_id: org, student_id: sid, item_name: item, period: a.period, amount, created_by: member.user_id
          }).select().single()
          if (r.error) throw new Error(r.error.message)
          target = r.data
        }
        const u = await db.from('invoices').update({
          status: 'paid', paid_at: new Date().toISOString(), paid_amount: a.amount ?? target.amount,
          paid_method: a.method ?? 'transfer', confirmed_by: member.user_id,
          reported_payer: a.payer_name ?? target.reported_payer
        }).eq('id', target.id)
        if (u.error) throw new Error(u.error.message)
        if (a.payer_name) await db.from('payer_names').upsert({ student_id: sid, name: a.payer_name }, { onConflict: 'student_id,name', ignoreDuplicates: true })
        return
      }
      case 'create_invoice': {
        if (!item) throw new Error('어떤 항목인지 몰라요')
        const amount = a.amount ?? defaultFor(item)
        if (!amount) throw new Error('금액을 몰라요')
        const r = await db.from('invoices').insert({
          org_id: org, student_id: sid, item_name: item, period: a.period, amount,
          due_date: a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : null, created_by: member.user_id
        })
        if (r.error) throw new Error(/duplicate|unique/i.test(r.error.message) ? '이미 청구된 항목이에요' : r.error.message)
        return
      }
      case 'attendance': {
        const r = await db.from('attendance').insert({
          org_id: org, student_id: sid, kind: a.kind ?? 'in', at: KST_ISO(a.date, a.time), source: 'staff', created_by: member.user_id
        })
        if (r.error) throw new Error(r.error.message)
        return
      }
      case 'absence': {
        const kind = ['absent', 'sick', 'trip', 'early'].includes(a.absence_kind ?? '') ? a.absence_kind : 'absent'
        const r = await db.from('absences').upsert({
          org_id: org, student_id: sid, date: a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : kstDate(),
          reason: a.reason ?? '', kind, created_by: member.user_id
        }, { onConflict: 'student_id,date' })
        if (r.error) throw new Error(r.error.message)
        return
      }
      case 'add_payer': {
        if (!a.payer_name) throw new Error('이름이 없어요')
        const r = await db.from('payer_names').upsert({ student_id: sid, name: a.payer_name.trim() }, { onConflict: 'student_id,name', ignoreDuplicates: true })
        if (r.error) throw new Error(r.error.message)
        return
      }
      case 'cancel_invoice': {
        if (!item) throw new Error('어떤 청구인지 몰라요')
        const { data: inv } = await db.from('invoices').select('id,period').eq('student_id', sid).eq('item_name', item).in('status', ['unpaid', 'reported']).order('created_at')
        const target = (inv ?? []).find((v) => !a.period || v.period === a.period)
        if (!target) throw new Error('취소할 미납 청구를 못 찾았어요 (이미 납부한 건은 수납 화면에서 처리해 주세요)')
        const u = await db.from('invoices').update({ status: 'canceled' }).eq('id', target.id)
        if (u.error) throw new Error(u.error.message)
        return
      }
      case 'student_update': {
        const { patch, contact } = studentPatch(a.changes ?? [])
        if (!Object.keys(patch).length && !contact) throw new Error('바꿀 내용을 몰라요')
        if (Object.keys(patch).length) {
          const u = await db.from('students').update(patch).eq('id', sid)
          if (u.error) throw new Error(u.error.message)
        }
        if (contact) await saveContact(sid, contact)
        return
      }
      case 'ride': {
        const rd = a.ride ?? { kind: '', scope: '', run: '', stop: '', to_stop: '' }
        if (!['add', 'skip', 'change'].includes(rd.kind)) throw new Error('어떤 차량 변경인지 몰라요')
        // 운행 찾기
        const want = normKo(rd.run)
        const exact = ctx.runs.filter((r) => normKo(r.name) === want)
        const runs = exact.length ? exact : ctx.runs.filter((r) => want && (normKo(r.name).includes(want) || want.includes(normKo(r.name))))
        if (runs.length !== 1) throw new Error(runs.length ? `"${rd.run}" 운행이 여러 개예요 (${runs.map((r) => r.name).join(', ')})` : `"${rd.run}" 운행을 못 찾았어요`)
        const ru = runs[0]
        const rsOf = ctx.runStops.filter((x) => x.run_id === ru.id)
        const nameOfRs = (x: { stop_id: string }) => ctx.stops.find((q) => q.id === x.stop_id)
        const findStop = (nm: string) => {
          const w = normKo(nm); if (!w) return null
          const hits = rsOf.filter((x) => { const q = nameOfRs(x); return q && [q.name, q.parent_name].some((n) => n && (normKo(n) === w || normKo(n).includes(w) || w.includes(normKo(n)))) })
          if (hits.length > 1) { const ex = hits.filter((x) => normKo(nameOfRs(x)?.name ?? '') === w); if (ex.length === 1) return ex[0] }
          return hits.length === 1 ? hits[0] : null
        }
        const { data: mine } = await db.from('ride_assignments').select('run_stop_id,action').eq('student_id', sid).in('run_stop_id', rsOf.map((x) => x.id))
        let from: string | null = null, to: string | null = null
        if (rd.kind === 'add') {
          const hit = findStop(rd.stop || rd.to_stop)
          if (!hit) throw new Error(`${ru.name}에 "${rd.stop || rd.to_stop}" 정류장이 없어요. 차량표에서 그 운행에 정류장을 먼저 넣어 주세요`)
          to = hit.id
        } else {
          const cur = rd.kind === 'skip' && rd.stop ? findStop(rd.stop)?.id : null
          from = cur ?? (mine?.length === 1 ? mine[0].run_stop_id : null)
          if (!from) throw new Error(mine?.length ? `${st.name}이(가) ${ru.name}에서 타는 곳이 여러 개예요. 정류장 이름을 같이 적어 주세요` : `${st.name}은(는) ${ru.name}에 타는 곳이 없어요`)
          if (rd.kind === 'change') {
            const hit = findStop(rd.to_stop || rd.stop)
            if (!hit) throw new Error(`${ru.name}에 "${rd.to_stop || rd.stop}" 정류장이 없어요. 차량표에서 그 운행에 정류장을 먼저 넣어 주세요`)
            to = hit.id
          }
        }
        const action = mine?.find((m) => m.run_stop_id === from)?.action ?? (ru.kind === 'from' ? 'alight' : 'board')
        const once = rd.scope === 'once'
        const day = a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : kstDate()
        if (!token) throw new Error('로그인 정보가 없어요')
        const u = userDb(token)
        const sub = await u.rpc('submit_ride_request', {
          p_student: sid, p_kind: rd.kind, p_scope: once ? 'once' : 'always', p_date: once ? day : null,
          p_from: from, p_to: to, p_action: action, p_weekdays: '', p_reason: a.reason ?? 'AI 비서 입력'
        })
        if (sub.error) throw new Error(sub.error.message)
        const sr = sub.data as { id?: string; error?: string }
        if (!sr?.id) throw new Error(sr?.error ?? '차량 변경을 만들지 못했어요')
        const dec = await u.rpc('decide_ride_request', { p_id: sr.id, p_ok: true, p_note: 'AI 비서' })
        if (dec.error) throw new Error(dec.error.message)
        const dr = dec.data as { error?: string }
        if (dr?.error) throw new Error(dr.error)
        return
      }
      case 'note':
        return
    }
  }

  /** 학생 없이 하는 일: 새 학생 등록, 할 일·메모 */
  async function solo(a: Action) {
    if (a.type === 'student_add') {
      const { patch, contact } = studentPatch(a.changes ?? [])
      const name = String(patch.name ?? '').trim()
      if (!name) throw new Error('이름을 몰라요')
      if (ctx.students.some((x) => x.name === name && x.active)) throw new Error(`이미 "${name}" 학생이 있어요. 같은 이름이면 이름 뒤에 A·B를 붙여 주세요`)
      const used = new Set(ctx.students.map((x) => x.code))
      let code = ''
      for (let i = 0; i < 200 && (!code || used.has(code)); i++) code = String(1000 + Math.floor(Math.random() * 9000))
      const r = await db.from('students').insert({ org_id: org, name, code, active: true, joined_on: kstDate(), ...patch }).select('id').single()
      if (r.error) throw new Error(r.error.message)
      if (contact) await saveContact((r.data as { id: string }).id, contact)
      return
    }
    if (a.type === 'todo_add' || a.type === 'memo_add') {
      const title = (a.note ?? a.summary ?? '').trim()
      if (!title) throw new Error('내용이 없어요')
      const r = await db.from('dojang_todos').insert({
        org_id: org, owner: a.todo_scope === 'mine' ? member.user_id : null, kind: a.type === 'todo_add' ? 'todo' : 'memo',
        title: title.slice(0, 200), body: a.type === 'memo_add' && title.length > 40 ? title : '',
        due: a.type === 'todo_add' && a.date && /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : null,
        source: 'ai', created_by: member.user_id
      })
      if (r.error) throw new Error(/dojang_todos/.test(r.error.message) ? '할 일 기능 설치 전이에요 (schema-v29)' : r.error.message)
    }
    if (a.type === 'event_add') {
      const title = (a.note ?? a.summary ?? '').trim()
      if (!title) throw new Error('일정 제목이 없어요')
      const isDay = (d: string | null | undefined) => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d)
      if (!isDay(a.date)) throw new Error('일정 날짜를 알 수 없어요')
      const end = isDay(a.end_date) && a.end_date! > a.date! ? a.end_date : null
      const r = await db.from('dojang_events').insert({
        org_id: org, owner: a.todo_scope === 'mine' ? member.user_id : null, title: title.slice(0, 200), day: a.date, end_day: end,
        at_time: a.time && /^\d{1,2}:\d{2}$/.test(a.time) ? a.time : null, memo: (a.reason ?? '').trim().slice(0, 1000), created_by: member.user_id
      })
      if (r.error) throw new Error(/dojang_events/.test(r.error.message) ? '일정 기능 설치 전이에요 (schema-v31)' : r.error.message)
    }
  }

  /** changes → students 표 칸 / 보호자 연락처 */
  function studentPatch(changes: { field: string; value: string }[]) {
    const patch: Record<string, unknown> = {}
    let cPhone = '', cRel = ''
    for (const c of changes) {
      const v = String(c.value ?? '').trim()
      switch (c.field) {
        case 'name': case 'group_name': case 'school': case 'grade': case 'phone': case 'address': case 'notes': patch[c.field] = v; break
        case 'session_no': { const n = parseInt(v.replace(/\D/g, ''), 10); patch.session_no = n >= 1 && n <= 9 ? n : null; break }
        case 'monthly_fee': { const n = parseInt(v.replace(/[^\d]/g, ''), 10); if (n >= 0) patch.monthly_fee = n; break }
        case 'shuttle_use': patch.shuttle_use = /^(true|예|네|1|사용|이용)$/i.test(v); break
        case 'active': { const on = /^(true|예|1|재원|복귀)$/i.test(v); patch.active = on; patch.left_on = on ? null : kstDate(); break }
        case 'guardian_phone': cPhone = v; break
        case 'guardian_relation': cRel = v; break
      }
    }
    const contact = cPhone.replace(/\D/g, '') ? { phone: cPhone, relation: cRel } : null
    return { patch, contact }
  }
  async function saveContact(sid: string, c: { phone: string; relation: string }) {
    const phone = c.phone.replace(/[^\d-]/g, '')
    const { data: ex } = await db.from('student_contacts').select('id,relation,phone').eq('student_id', sid).order('sort')
    const same = (ex ?? []).find((x) => (c.relation && x.relation === c.relation) || x.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''))
    const r = same
      ? await db.from('student_contacts').update({ phone, relation: c.relation || same.relation }).eq('id', same.id)
      : await db.from('student_contacts').insert({ student_id: sid, phone, relation: c.relation || '보호자', sort: (ex ?? []).length })
    if (r.error) throw new Error(r.error.message)
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  const member = await staffOf(req)
  if (!member) return json({ error: 'staff only' }, 403)
  // 데모(둘러보기) 도장은 AI 기능을 막음 — 도장 AI 요금이 나가지 않게
  const { data: og } = await db.from('orgs').select('demo').eq('id', member.org_id).maybeSingle()
  if ((og as { demo?: boolean } | null)?.demo) return json({ error: '데모 화면에서는 AI 기능을 쓸 수 없어요 (실제 도장에서만 사용)' })
  const body = await req.json().catch(() => ({}))
  if (body.action === 'memo_ai') {
    try {
      return json(await memoAi(String(body.text ?? '').trim().slice(0, 6000)))
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 500)
    }
  }
  if (body.action === 'growth_photo') {
    if (member.role !== 'admin') return json({ error: 'admin only' }, 403)
    try {
      return json(await readGrowthPhoto(body.images))
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 500)
    }
  }
  if (body.action === 'roster_photo') {
    try {
      return json(await readRosterPhoto(body.images, String(body.title ?? '').slice(0, 80), member.org_id))
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : String(e) }, 500)
    }
  }
  const text = String(body.text ?? '').trim().slice(0, 1000)
  if (!text) return json({ error: 'empty' }, 400)
  try {
    if (Array.isArray(body.execute)) return json(await run(body.execute as Action[], text, member, (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')))
    return json(await plan(text, member.org_id))
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
