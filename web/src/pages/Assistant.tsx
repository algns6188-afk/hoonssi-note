import { useEffect, useState } from 'react'
import { supabase, errText } from '../supabase'

interface Action {
  type: 'record_payment' | 'create_invoice' | 'cancel_invoice' | 'attendance' | 'absence' | 'add_payer' | 'ride' | 'student_add' | 'student_update' | 'todo_add' | 'memo_add' | 'event_add' | 'note'
  student_ids: string[]
  summary: string
  [k: string]: unknown
}
interface Plan {
  reply: string
  question: string | null
  actions: Action[]
  students: Record<string, string>
  error?: string
}

const ICON: Record<Action['type'], string> = {
  record_payment: '💳', create_invoice: '🧾', cancel_invoice: '🗑', attendance: '✅', absence: '🚫', add_payer: '👤', ride: '🚐', student_add: '🆕', student_update: '🥋', todo_add: '📋', memo_add: '🗒', event_add: '📅', note: '📝'
}
const EXAMPLES = ['김민준 11월 수련비 입금완료', '서연이 내일 병가 (감기)', '민준이 내일 하원차 안 탐', '김하늘 초3 2부 신규 등록, 엄마 010-1234-5678', '지훈이 3부로 변경', '이번 달 미납자 누구야?', '매트 소독 업체 전화하기 할 일 추가', '다음주 토요일 오후 2시 승급심사 일정 등록', '민준이 어제 4시에 왔는데 체크 못함']

/** 관리자 화면 맨 위: 한 줄 쓰면 AI가 알아서 정리 → [반영] */
export default function AssistantBox(): JSX.Element {
  const [text, setText] = useState('')
  const [asked, setAsked] = useState('') // 되물음에 답할 때 원래 메모
  const [plan, setPlan] = useState<Plan | null>(null)
  const [checked, setChecked] = useState<boolean[]>([])
  const [busy, setBusy] = useState<'plan' | 'run' | null>(null)
  const [result, setResult] = useState<{ ok: boolean; summary: string; detail?: string }[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [focus, setFocus] = useState(false)

  const call = async (body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    const { data, error } = await supabase.functions.invoke('assistant', { body })
    if (error) {
      // 서버가 보낸 오류 내용 꺼내기
      const ctx = (error as { context?: Response }).context
      const j = ctx ? await ctx.json().catch(() => null) : null
      throw new Error(j?.error ?? errText(error))
    }
    return data as Record<string, unknown>
  }

  const ask = async (): Promise<void> => {
    const memo = asked ? `${asked}\n(추가 설명: ${text})` : text
    if (!memo.trim()) return
    setBusy('plan')
    setErr(null)
    setResult(null)
    try {
      const p = (await call({ text: memo })) as unknown as Plan
      if (p.error) throw new Error(p.error)
      setPlan(p)
      setChecked(p.actions.map(() => true))
      if (p.question) {
        setAsked(memo)
        setText('')
      } else setAsked('')
    } catch (e) {
      const m = errText(e)
      setErr(
        m === 'no_api_key'
          ? 'AI 키가 아직 서버에 없어요. Supabase → Edge Functions → Secrets 에 ANTHROPIC_API_KEY 를 넣어 주세요.'
          : /invalid x-api-key|invalid_api_key|authentication_error|Incorrect API key|401/.test(m)
            ? 'AI 키가 맞지 않아요. Supabase 비밀값(ANTHROPIC_API_KEY 또는 OPENAI_API_KEY)에 Claude 키(sk-ant-…) 또는 GPT 키(sk-…)를 앞뒤 공백 없이 정확히 넣었는지 확인해 주세요.'
            : /credit balance|insufficient_quota|billing|402/i.test(m)
              ? 'AI 사용 요금(크레딧)이 부족해요. GPT 키면 platform.openai.com → Billing, Claude 키면 console.anthropic.com → Billing 에서 충전해 주세요.'
              : /rate_limit|429|overloaded|529/i.test(m)
                ? 'AI가 잠시 바빠요. 몇 초 뒤 다시 [정리]를 눌러 주세요.'
                : m === 'refusal'
            ? 'AI가 이 내용을 처리하지 못했어요. 다르게 써 볼까요?'
            : '해석 실패: ' + m
      )
    } finally {
      setBusy(null)
    }
  }

  const apply = async (): Promise<void> => {
    if (!plan) return
    const actions = plan.actions.filter((_, i) => checked[i])
    if (!actions.length) return
    setBusy('run')
    setErr(null)
    try {
      const r = (await call({ text: asked || text || plan.reply, execute: actions })) as { results: { ok: boolean; summary: string; detail?: string }[] }
      setResult(r.results)
      setPlan(null)
      setText('')
      setAsked('')
    } catch (e) {
      setErr('반영 실패: ' + errText(e))
    } finally {
      setBusy(null)
    }
  }

  const reset = (): void => {
    setPlan(null)
    setAsked('')
    setResult(null)
    setErr(null)
  }

  return (
    <section className="card assistant">
      <div className="as-input">
        <span className="as-icon">🤖</span>
        <textarea
          rows={1}
          value={text}
          placeholder={asked ? '위 질문에 답해 주세요' : '예: 김민준 11월 수련비 입금완료'}
          onChange={(e) => setText(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => window.setTimeout(() => setFocus(false), 200)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask()
            }
          }}
        />
        <button className="primary" disabled={!!busy || !text.trim()} onClick={ask}>{busy === 'plan' ? '…' : '정리'}</button>
      </div>
      {focus && !text && !plan && !result && !err && (
        <div className="as-examples">
          {EXAMPLES.map((x) => <button key={x} className="pill" onClick={() => setText(x)}>{x}</button>)}
        </div>
      )}

      {busy === 'plan' && <p className="muted small">AI가 정리하고 있어요…</p>}

      {plan && (
        <div className="as-plan">
          <p className="as-reply">{plan.reply}</p>
          {plan.question && <div className="as-question">❓ {plan.question}</div>}
          {plan.actions.length > 0 && (
            <>
              <ul className="plain">
                {plan.actions.map((a, i) => (
                  <li key={i}>
                    <label className="check">
                      <input type="checkbox" checked={checked[i]} onChange={(e) => setChecked(checked.map((c, j) => (j === i ? e.target.checked : c)))} />
                      <span>{ICON[a.type]} {a.summary}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <div className="row">
                <button className="primary grow" disabled={!!busy || !checked.some(Boolean)} onClick={apply}>
                  {busy === 'run' ? '반영 중…' : `✓ ${checked.filter(Boolean).length}건 반영`}
                </button>
                <button className="ghost" onClick={reset}>취소</button>
              </div>
            </>
          )}
          {!plan.actions.length && !plan.question && <button className="ghost" onClick={reset}>닫기</button>}
        </div>
      )}

      {result && (
        <div className="as-result">
          {result.map((r, i) => (
            <div key={i} className={r.ok ? 'ok' : 'danger'}>{r.ok ? '✔' : '✘'} {r.summary}{r.detail ? ` — ${r.detail}` : ''}</div>
          ))}
          <button className="ghost small-btn" onClick={reset}>닫기</button>
        </div>
      )}
      {err && <div className="error">{err}</div>}
    </section>
  )
}

/** 오른쪽 아래 🤖 버튼 → AI 비서 패널 (화면 위를 차지하지 않게) */
export function AssistantFab(): JSX.Element {
  const [open, setOpen] = useState(false)
  // 아래로 내리는 동안엔 숨겨서 표·버튼을 가리지 않고, 위로 올리거나 멈추면 다시 보임
  const [tucked, setTucked] = useState(false)
  useEffect(() => {
    let last = window.scrollY, timer = 0
    const onScroll = (): void => {
      const y = window.scrollY
      if (y > last + 8 && y > 120) setTucked(true)
      else if (y < last - 8) setTucked(false)
      last = y
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setTucked(false), 1800)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => { window.removeEventListener('scroll', onScroll); window.clearTimeout(timer) }
  }, [])
  return (
    <>
      <button className={`as-fab ${tucked ? 'tucked' : ''}`} aria-label="AI 비서 열기" onClick={() => setOpen(true)} title="AI 비서: 적으면 정리해서 처리해요">🤖<span>AI 비서</span></button>
      {open && (
        <div className="sheet-bg" onClick={() => setOpen(false)}>
          <div className="sheet as-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head"><h2>🤖 AI 비서</h2><button aria-label="닫기" className="ghost" onClick={() => setOpen(false)}>✕</button></div>
            <p className="muted small">말하듯 적으면 정리해서 처리해요. <b>수납</b>(입금·청구·취소), <b>출결</b>(결석·병가·체험학습·조퇴·출석 대신 기록), <b>학생</b>(신규 등록·정보 변경·퇴관), <b>차량</b>(탑승 추가·안 탐·정류장 변경), <b>할 일·메모·일정</b>를 할 수 있고, "이번 달 미납자 누구야?"처럼 물어봐도 돼요. 반영하기 전에 확인할 수 있어요.</p>
            <AssistantBox />
          </div>
        </div>
      )}
    </>
  )
}
