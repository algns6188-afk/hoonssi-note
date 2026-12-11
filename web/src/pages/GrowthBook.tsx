import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errText, type Member, type Student } from '../supabase'
import { useKeep } from '../keep'
import type { StudentFull } from './StudentForm'

/* 입시반 "품새 선수단 입시·성장 기록부" — 한 달에 한 장, 달마다 쌓여 이력이 되고 아래에서 달별 변화를 봄 (관리자만) */

interface Inbody { date: string; height: number | null; weight: number | null; muscle: number | null; fat: number | null; fitness_note: string; balance_note: string }
interface Profile { school_grade: string; poom: string; main_poomsae: string; free_skill: string; attendance: string; subject_grade: string; univ1: string; univ2: string; univ3: string; final_goal: string }
interface Scores { accuracy: number | null; expression: number | null; jump: number | null; spin: number | null }
interface Feedback { growth: string; competition: string; next_goal: string; coach: string }
export interface GrowthData { profile: Profile; inbody: Inbody[]; scores: Scores; injury: string; feedback: Feedback }
interface Rec { id: string; student_id: string; month: string; data: GrowthData; updated_at: string }

const EMPTY_PROFILE: Profile = { school_grade: '', poom: '', main_poomsae: '', free_skill: '', attendance: '', subject_grade: '', univ1: '', univ2: '', univ3: '', final_goal: '' }
const EMPTY_ROW = (): Inbody => ({ date: '', height: null, weight: null, muscle: null, fat: null, fitness_note: '', balance_note: '' })
const empty = (): GrowthData => ({
  profile: { ...EMPTY_PROFILE }, inbody: [EMPTY_ROW()], scores: { accuracy: null, expression: null, jump: null, spin: null },
  injury: '', feedback: { growth: '', competition: '', next_goal: '', coach: '' }
})
/** 예전에 저장된 값에 빠진 칸이 있어도 화면이 깨지지 않게 */
const normalize = (d: Partial<GrowthData> | null | undefined): GrowthData => {
  const e = empty()
  return {
    profile: { ...e.profile, ...(d?.profile ?? {}) },
    inbody: d?.inbody?.length ? d.inbody.map((r) => ({ ...EMPTY_ROW(), ...r })) : e.inbody,
    scores: { ...e.scores, ...(d?.scores ?? {}) },
    injury: d?.injury ?? '',
    feedback: { ...e.feedback, ...(d?.feedback ?? {}) }
  }
}

const PROFILE_FIELDS: [keyof Profile, string][] = [
  ['school_grade', '학교 / 학년'], ['poom', '현재 품·단'], ['main_poomsae', '주특기 품새'], ['free_skill', '자유품새 기술'],
  ['attendance', '출결 상황'], ['subject_grade', '교과 등급'], ['univ1', '1지망'], ['univ2', '2지망'], ['univ3', '3지망'], ['final_goal', '최종 목표']
]
const SCORE_FIELDS: [keyof Scores, string, string][] = [
  ['accuracy', '[정확성] 시선 · 중심이동 · 기본서기', '공인 품새'],
  ['expression', '[표현력] 완급조절 · 강유 · 기백', '공인 품새'],
  ['jump', '[도약력] 아크로바틱 체공 / 높이', '자유 품새'],
  ['spin', '[회전력] 회전 발차기 안착도', '자유 품새']
]
const FEEDBACK_FIELDS: [keyof Feedback, string][] = [
  ['growth', '이달의 주요 성장 및 성취 피드백'], ['competition', '전국대회 실적 및 상장 관리'],
  ['next_goal', '다음 달 목표 및 입시 제언'], ['coach', '지도진 종합 피드백']
]
const SHORT: Record<string, string> = { accuracy: '정확성', expression: '표현력', jump: '도약력', spin: '회전력' }

const thisMonth = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7)
const shiftMonth = (m: string, n: number): string => {
  const [y, mo] = m.split('-').map(Number)
  const d = new Date(Date.UTC(y, mo - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}
const mLabel = (m: string): string => `${Number(m.slice(5))}월`
const mLabelY = (m: string): string => `${m.slice(2, 4)}.${m.slice(5)}`
/** 그달 마지막으로 값이 적힌 인바디 줄 */
const lastInbody = (d: GrowthData): Inbody | null => [...d.inbody].reverse().find((r) => r.height != null || r.weight != null || r.muscle != null || r.fat != null) ?? null
const numOrNull = (v: string): number | null => { const t = v.replace(/[^\d.]/g, ''); return t ? Number(t) : null }

export default function GrowthBook({ students, member }: { students: Student[]; member: Member }): JSX.Element {
  const all = (students as StudentFull[]).filter((s) => s.active)
  const [scope, setScope] = useKeep<'입시반' | '선수단' | '전체'>('gb-scope', '입시반')
  const [sel, setSel] = useKeep<string | null>('gb-student', null)
  const [month, setMonth] = useKeep<string>('gb-month', thisMonth())
  const [done, setDone] = useState<Record<string, string[]>>({})   // 학생별 기록한 달 목록
  const [recs, setRecs] = useState<Rec[] | null>(null)              // 선택한 학생의 모든 달
  const [err, setErr] = useState<string | null>(null)

  const list = all.filter((s) => scope === '전체' ? ['입시반', '선수단'].includes(s.group_name) : s.group_name === scope)
    .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
  const student = all.find((s) => s.id === sel) ?? null

  const loadDone = useCallback(async () => {
    const { data, error } = await supabase.from('growth_books').select('student_id,month')
    if (error) { setErr(/growth_books/.test(error.message) ? 'v28' : errText(error)); return }
    const m: Record<string, string[]> = {}
    for (const r of (data as { student_id: string; month: string }[]) ?? []) (m[r.student_id] ??= []).push(r.month)
    setDone(m)
  }, [])
  const loadRecs = useCallback(async () => {
    if (!sel) { setRecs(null); return }
    const { data } = await supabase.from('growth_books').select('*').eq('student_id', sel).order('month')
    setRecs(((data as Rec[]) ?? []).map((r) => ({ ...r, data: normalize(r.data) })))
  }, [sel])
  useEffect(() => { loadDone() }, [loadDone])
  // 처음 열었을 때 고른 학생이 없으면 목록 첫 학생을 바로 보여 줌
  useEffect(() => { if (!sel && list[0]) setSel(list[0].id) }, [sel, list[0]?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadRecs() }, [loadRecs])

  if (member.role !== 'admin') return <p className="notice">입시·성장 기록부는 관리자만 볼 수 있어요.</p>
  if (err === 'v28') return <p className="notice">입시·성장 기록부는 Supabase에서 <b>schema-v28-growth-book.sql</b> 을 실행한 뒤 쓸 수 있어요.</p>

  return (
    <div className="page growth">
      <div className="gb-layout">
        <aside className="gb-side">
          <div className="pills">
            {(['입시반', '선수단', '전체'] as const).map((g) => (
              <button key={g} className={scope === g ? 'pill on' : 'pill'} onClick={() => setScope(g)}>{g}</button>
            ))}
          </div>
          <div className="muted tiny">{mLabel(month)} 작성 {list.filter((s) => done[s.id]?.includes(month)).length}/{list.length}명</div>
          <ul className="gb-list">
            {list.map((s) => {
              const ok = done[s.id]?.includes(month)
              return (
                <li key={s.id}>
                  <button className={sel === s.id ? 'on' : ''} onClick={() => setSel(s.id)}>
                    <b>{s.name}</b> <span className="muted tiny">{s.grade || s.group_name}</span>
                    <span className={`gb-dot ${ok ? 'ok' : ''}`}>{ok ? `✓ ${mLabel(month)}` : '미작성'}</span>
                  </button>
                </li>
              )
            })}
            {list.length === 0 && <li className="muted small">"{scope}" 학생이 없어요. 학생 관리에서 부를 "{scope}"으로 정해 주세요.</li>}
          </ul>
        </aside>

        <section className="gb-main">
          {!student ? <p className="muted center">학생을 고르세요.</p> : recs === null ? <p className="muted center">불러오는 중…</p> : (
            <>
              <RecordForm key={`${student.id}-${month}`} student={student} member={member} month={month} setMonth={setMonth} recs={recs}
                onSaved={async () => { await loadRecs(); await loadDone() }} />
              <Changes recs={recs} name={student.name} />
            </>
          )}
        </section>
      </div>
    </div>
  )
}

/* ---------------- 한 달 기록 쓰기 ---------------- */

function RecordForm({ student, member, month, setMonth, recs, onSaved }: {
  student: StudentFull; member: Member; month: string; setMonth(m: string): void; recs: Rec[]; onSaved(): Promise<void>
}): JSX.Element {
  const cur = recs.find((r) => r.month === month) ?? null
  const prev = [...recs].reverse().find((r) => r.month < month) ?? null
  const initial = useMemo<GrowthData>(() => {
    if (cur) return cur.data
    // 새 달: 프로필은 지난 기록에서 이어받고, 없으면 학생 정보로
    const d = empty()
    if (prev) d.profile = { ...prev.data.profile }
    else {
      d.profile.school_grade = [student.school, student.grade].filter(Boolean).join(' ')
      if (student.belt_poom) d.profile.poom = `${student.belt_poom}${student.belt_poom >= 4 ? '단' : '품'}`
    }
    return d
  }, [cur, prev, student])
  const [d, setD] = useState<GrowthData>(initial)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [aiKeys, setAiKeys] = useState<Set<string>>(new Set())   // 사진에서 채운 칸 (확인 표시)
  const [aiMonth, setAiMonth] = useState<number | null>(null)

  const edit = (fn: (x: GrowthData) => void, key?: string): void => {
    const n = structuredClone(d); fn(n); setD(n); setDirty(true)
    if (key && aiKeys.has(key)) { const s = new Set(aiKeys); s.delete(key); setAiKeys(s) }
  }
  const mark = (key: string): string => (aiKeys.has(key) ? 'ai-filled' : '')

  const save = async (): Promise<void> => {
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('growth_books').upsert({ org_id: member.org_id, student_id: student.id, month, data: d }, { onConflict: 'student_id,month' })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: '저장 실패: ' + errText(error) })
    setDirty(false); setAiKeys(new Set())
    setMsg({ ok: true, text: `✅ ${student.name} ${mLabel(month)} 기록을 저장했어요.` })
    await onSaved()
  }
  const remove = async (): Promise<void> => {
    if (!cur || !window.confirm(`${student.name} ${mLabel(month)} 기록을 지울까요? 되돌릴 수 없어요.`)) return
    await supabase.from('growth_books').delete().eq('id', cur.id)
    await onSaved()
  }

  /* 사진 → AI → 칸 채우기 */
  const fromPhoto = async (files: FileList | null): Promise<void> => {
    if (!files?.length) return
    setBusy(true); setMsg({ ok: true, text: '📷 사진을 읽는 중… (20초~1분)' })
    try {
      const images = await Promise.all([...files].slice(0, 4).map(shrink))
      const { data, error } = await supabase.functions.invoke('assistant', { body: { action: 'growth_photo', images } })
      let e2 = (data as { error?: string } | null)?.error
      if (error) {
        const ctx = (error as { context?: Response }).context
        const j = ctx ? await ctx.json().catch(() => null) : null
        e2 = j?.error ?? errText(error)
      }
      if (e2) throw new Error(e2 === 'no_api_key' ? 'AI 키가 아직 없어요 (Supabase 비밀값 ANTHROPIC_API_KEY 또는 OPENAI_API_KEY)' : e2 === 'too_big' ? '사진이 너무 커요. 한 장씩 올려 주세요.' : e2)
      const r = (data as { result: AiResult }).result
      const keys = new Set<string>()
      const n = structuredClone(d)
      for (const [k] of PROFILE_FIELDS) { const v = r.profile?.[k]; if (v != null && String(v).trim()) { n.profile[k] = String(v).trim(); keys.add('p.' + k) } }
      for (const [k] of SCORE_FIELDS) { const v = r.scores?.[k]; if (v != null && v >= 1 && v <= 5) { n.scores[k] = Math.round(v); keys.add('s.' + k) } }
      if (r.injury?.trim()) { n.injury = r.injury.trim(); keys.add('injury') }
      for (const [k] of FEEDBACK_FIELDS) { const v = r.feedback?.[k]; if (v?.trim()) { n.feedback[k] = v.trim(); keys.add('f.' + k) } }
      const rows = (r.inbody ?? []).filter((x) => x.date || x.height != null || x.weight != null || x.muscle != null || x.fat != null || x.fitness_note || x.balance_note)
        .map((x) => ({ date: x.date ?? '', height: x.height ?? null, weight: x.weight, muscle: x.muscle, fat: x.fat, fitness_note: x.fitness_note ?? '', balance_note: x.balance_note ?? '' }))
      if (rows.length) {
        const kept = n.inbody.filter((x) => x.date || x.height != null || x.weight != null || x.muscle != null || x.fat != null || x.fitness_note || x.balance_note)
        n.inbody = [...kept, ...rows]
        keys.add('inbody')
      }
      setD(n); setDirty(true); setAiKeys(keys)
      setAiMonth(r.month && r.month !== Number(month.slice(5)) ? r.month : null)
      const nameWarn = r.student_name && !r.student_name.replace(/\s/g, '').includes(student.name.replace(/\s/g, '')) ? ` ⚠️ 사진의 이름은 "${r.student_name}"이에요. 학생이 맞는지 확인해 주세요.` : ''
      const unsure = r.unreadable?.length ? ` 흐려서 확실하지 않은 칸: ${r.unreadable.join(', ')}.` : ''
      setMsg({ ok: !nameWarn, text: `📷 ${keys.size}개 칸을 채웠어요. 노란 칸을 확인·수정한 뒤 [저장]을 눌러 주세요.${unsure}${nameWarn}` })
    } catch (e) {
      setMsg({ ok: false, text: '사진 읽기 실패: ' + errText(e) })
    } finally {
      setBusy(false)
    }
  }

  const P = (k: keyof Profile, label: string, wide = false): JSX.Element => (
    <label className={wide ? 'gb-wide' : ''}>{label}
      <input className={mark('p.' + k)} value={d.profile[k]} onChange={(e) => edit((x) => { x.profile[k] = e.target.value }, 'p.' + k)} />
    </label>
  )

  return (
    <div className="gb-form">
      <div className="gb-head">
        <div>
          <h2>{student.name} <span className="muted small">{student.group_name}</span></h2>
          <div className="muted tiny">품새 선수단 입시·성장 기록부{cur ? ` · 마지막 저장 ${new Date(cur.updated_at).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}` : ' · 아직 저장 안 함'}</div>
        </div>
        <div className="month-nav">
          <button className="ghost" onClick={() => setMonth(shiftMonth(month, -1))}>◀</button>
          <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
          <button className="ghost" onClick={() => setMonth(shiftMonth(month, 1))}>▶</button>
        </div>
      </div>

      <div className="gb-photo">
        <label className={`file-btn ${busy ? 'disabled' : ''}`}>
          📷 기록지 사진으로 채우기
          <input type="file" accept="image/*" multiple disabled={busy} onChange={(e) => { void fromPhoto(e.target.files); e.target.value = '' }} />
        </label>
        <span className="muted tiny">작성한 종이(1~2장)를 찍어 올리면 AI가 읽어서 칸을 채워요. 저장 전에 꼭 확인해 주세요.</span>
      </div>
      {aiMonth && (
        <p className="notice small">사진의 "월" 칸은 <b>{aiMonth}월</b>이에요. 지금 화면은 {mLabel(month)}이에요.{' '}
          <button className="small-btn" onClick={() => { const y = Number(month.slice(0, 4)); const target = `${aiMonth > Number(month.slice(5)) + 6 ? y - 1 : y}-${String(aiMonth).padStart(2, '0')}`; if (!dirty || window.confirm(`${aiMonth}월로 옮기면 지금 채운 내용은 사라져요. 사진을 그 달에서 다시 올려 주세요. 옮길까요?`)) setMonth(target) }}>{aiMonth}월로 이동</button>
        </p>
      )}
      {!cur && prev && <p className="muted tiny">새 달이에요. 프로필·지망 대학은 {mLabel(prev.month)} 기록에서 가져왔어요.</p>}

      <h3 className="gb-sec">1. 선수 프로필 & 입시 목표 대학</h3>
      <div className="gb-grid">
        {P('school_grade', '학교 / 학년')}{P('poom', '현재 품·단')}{P('main_poomsae', '주특기 품새')}
        {P('free_skill', '자유품새 기술')}{P('attendance', '출결 상황')}{P('subject_grade', '교과 등급')}
        {P('univ1', '1지망 대학')}{P('univ2', '2지망 대학')}{P('univ3', '3지망 대학')}
        {P('final_goal', '최종 목표', true)}
      </div>

      <h3 className="gb-sec">2. 체성분(InBody) 및 체력 지표 기록</h3>
      <div className={`table-wrap ${mark('inbody')}`}>
        <table className="gb-table">
          <thead><tr><th>측정일자</th><th>키(cm)</th><th>체중(kg)</th><th>골격근량(kg)</th><th>체지방률(%)</th><th>기초 체력 특이사항</th><th>신체 균형·고관절 가동성 피드백</th><th></th></tr></thead>
          <tbody>
            {d.inbody.map((r, i) => (
              <tr key={i}>
                <td><input value={r.date} placeholder="12/3" onChange={(e) => edit((x) => { x.inbody[i].date = e.target.value }, 'inbody')} /></td>
                {(['height', 'weight', 'muscle', 'fat'] as const).map((k) => (
                  <td key={k}><input inputMode="decimal" value={r[k] ?? ''} onChange={(e) => edit((x) => { x.inbody[i][k] = numOrNull(e.target.value) }, 'inbody')} /></td>
                ))}
                <td><textarea rows={2} value={r.fitness_note} onChange={(e) => edit((x) => { x.inbody[i].fitness_note = e.target.value }, 'inbody')} /></td>
                <td><textarea rows={2} value={r.balance_note} onChange={(e) => edit((x) => { x.inbody[i].balance_note = e.target.value }, 'inbody')} /></td>
                <td>{d.inbody.length > 1 && <button className="ghost small-btn" onClick={() => edit((x) => { x.inbody.splice(i, 1) })}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.inbody.length < 6 && <button className="ghost small-btn" onClick={() => edit((x) => { x.inbody.push(EMPTY_ROW()) })}>+ 측정 줄 추가</button>}

      <h3 className="gb-sec">3. 이달의 품새 세부 기량 점검 & 전월 대비</h3>
      <div className="gb-scores">
        {SCORE_FIELDS.map(([k, label, group]) => {
          const was = prev?.data.scores[k] ?? null
          const now = d.scores[k]
          const diff = was != null && now != null ? now - was : null
          return (
            <div key={k} className={`gb-score ${mark('s.' + k)}`}>
              <div><span className="muted tiny">{group}</span><br /><b className="small">{label}</b></div>
              <div className="gb-dots">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} className={now === n ? 'on' : ''} onClick={() => edit((x) => { x.scores[k] = x.scores[k] === n ? null : n }, 's.' + k)}>{n}</button>
                ))}
              </div>
              <div className="tiny gb-was">
                {was != null ? <>지난달 {was}{diff != null && diff !== 0 && <b className={diff > 0 ? 'up' : 'down'}> {diff > 0 ? '▲' : '▼'}{Math.abs(diff)}</b>}{diff === 0 && <span className="muted"> 그대로</span>}</> : <span className="muted">지난달 기록 없음</span>}
              </div>
            </div>
          )
        })}
      </div>
      <label>부상 · 컨디션
        <textarea rows={2} className={mark('injury')} value={d.injury} onChange={(e) => edit((x) => { x.injury = e.target.value }, 'injury')} />
      </label>

      <h3 className="gb-sec">4. 이달의 기량 평가 & 지도자 종합 피드백</h3>
      {FEEDBACK_FIELDS.map(([k, label]) => (
        <label key={k}>{label}
          <textarea rows={3} className={mark('f.' + k)} value={d.feedback[k]} onChange={(e) => edit((x) => { x.feedback[k] = e.target.value }, 'f.' + k)} />
        </label>
      ))}

      <div className="gb-save">
        <button className="primary big" disabled={busy || (!dirty && !!cur)} onClick={save}>{busy ? '…' : cur ? `${mLabel(month)} 기록 저장` : `${mLabel(month)} 기록 새로 저장`}</button>
        {cur && <button className="ghost danger small-btn" disabled={busy} onClick={remove}>이 달 기록 지우기</button>}
        {dirty && <span className="tiny warn-text">저장하지 않은 변경이 있어요</span>}
      </div>
      {msg && <div className={msg.ok ? 'notice-ok small' : 'error'}>{msg.text}</div>}
    </div>
  )
}

interface AiResult {
  month: number | null; student_name: string | null
  profile: Partial<Record<keyof Profile, string | null>>
  inbody: { date: string | null; height: number | null; weight: number | null; muscle: number | null; fat: number | null; fitness_note: string | null; balance_note: string | null }[]
  scores: Partial<Record<keyof Scores, number | null>>
  injury: string | null
  feedback: Partial<Record<keyof Feedback, string | null>>
  unreadable: string[]
}

/** 폰 사진은 커서 긴 변 1400px JPEG 로 줄여서 보냄 */
async function shrink(file: File): Promise<{ media_type: string; data: string }> {
  const url = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('사진을 열 수 없어요')); i.src = url })
    const scale = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight))   // 1400px: 손글씨는 읽히고 비용은 줄임
    const c = document.createElement('canvas')
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale)
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
    const data = c.toDataURL('image/jpeg', 0.85).split(',')[1]
    return { media_type: 'image/jpeg', data }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/* ---------------- 달별 변화 ---------------- */

function Changes({ recs, name }: { recs: Rec[]; name: string }): JSX.Element | null {
  if (!recs.length) return null
  const months = recs.map((r) => r.month)
  const body = recs.map((r) => lastInbody(r.data))
  const scoreSeries = SCORE_FIELDS.map(([k], i) => ({ label: SHORT[k], color: COLORS[i], values: recs.map((r) => r.data.scores[k]) }))

  // 달마다 지난 기록과 비교해서 바뀐 것
  const diffs = recs.map((r, i) => {
    if (i === 0) return { month: r.month, from: null as string | null, items: [] as { k: string; t: string; cls: string }[] }
    const a = recs[i - 1].data, b = r.data
    const items: { k: string; t: string; cls: string }[] = []
    for (const [k, label] of PROFILE_FIELDS) if ((a.profile[k] || '') !== (b.profile[k] || '')) items.push({ k, t: `${label}: ${a.profile[k] || '없음'} → ${b.profile[k] || '없음'}`, cls: '' })
    for (const [k] of SCORE_FIELDS) {
      const x = a.scores[k], y = b.scores[k]
      if (x != null && y != null && x !== y) items.push({ k, t: `${SHORT[k]} ${x} → ${y}`, cls: y > x ? 'up' : 'down' })
      else if (x == null && y != null) items.push({ k, t: `${SHORT[k]} ${y} (첫 기록)`, cls: '' })
    }
    const ia = lastInbody(a), ib = lastInbody(b)
    const nums: [keyof Inbody, string, string, boolean][] = [['height', '키', 'cm', true], ['weight', '체중', 'kg', false], ['muscle', '골격근량', 'kg', true], ['fat', '체지방률', '%', false]]
    for (const [k, label, unit, upGood] of nums) {
      const x = ia?.[k] as number | null | undefined, y = ib?.[k] as number | null | undefined
      if (x != null && y != null && x !== y) {
        const dd = Math.round((y - x) * 10) / 10
        items.push({ k, t: `${label} ${x} → ${y}${unit} (${dd > 0 ? '+' : ''}${dd})`, cls: k === 'weight' || k === 'height' ? '' : (dd > 0) === upGood ? 'up' : 'down' })
      }
    }
    return { month: r.month, from: recs[i - 1].month, items }
  }).reverse()

  return (
    <div className="gb-changes">
      <h3 className="gb-sec">📈 {name} 달마다 변화 <span className="muted small">({recs.length}개월 기록)</span></h3>
      {recs.length < 2 && <p className="muted small">두 달 이상 기록하면 변화가 그래프로 보여요.</p>}
      {recs.length >= 2 && (
        <div className="gb-charts">
          <LineChart title="품새 기량 점수 (1~5)" months={months} series={scoreSeries} min={1} max={5} />
          <LineChart title="골격근량 (kg)" months={months} series={[{ label: '골격근량', color: COLORS[1], values: body.map((b) => b?.muscle ?? null) }]} />
          <LineChart title="체중 (kg)" months={months} series={[{ label: '체중', color: COLORS[0], values: body.map((b) => b?.weight ?? null) }]} />
          <LineChart title="체지방률 (%)" months={months} series={[{ label: '체지방률', color: COLORS[2], values: body.map((b) => b?.fat ?? null) }]} />
        </div>
      )}

      <h4>달별로 바뀐 점</h4>
      <div className="gb-difflist">
        {diffs.map((x) => (
          <div key={x.month} className="gb-diff">
            <b>{mLabelY(x.month)}</b>{x.from && <span className="muted tiny"> {mLabel(x.from)} 대비</span>}
            <div className="gb-chips">
              {x.from === null ? <span className="muted small">첫 기록</span> : x.items.length === 0 ? <span className="muted small">바뀐 항목 없음</span>
                : x.items.map((it, i) => <span key={i} className={`chip ${it.cls}`}>{it.cls === 'up' ? '▲ ' : it.cls === 'down' ? '▼ ' : ''}{it.t}</span>)}
            </div>
          </div>
        ))}
      </div>

      <h4>한눈에 보기</h4>
      <div className="table-wrap">
        <table className="gb-table gb-overview">
          <thead><tr><th></th>{months.map((m) => <th key={m}>{mLabelY(m)}</th>)}</tr></thead>
          <tbody>
            {PROFILE_FIELDS.map(([k, label]) => (
              <tr key={k}><th>{label}</th>{recs.map((r, i) => <td key={r.month} className={i > 0 && recs[i - 1].data.profile[k] !== r.data.profile[k] ? 'changed' : ''}>{r.data.profile[k] || '·'}</td>)}</tr>
            ))}
            {SCORE_FIELDS.map(([k]) => (
              <tr key={k}><th>{SHORT[k]}</th>{recs.map((r) => <td key={r.month}>{r.data.scores[k] ?? '·'}</td>)}</tr>
            ))}
            <tr><th>키</th>{body.map((b, i) => <td key={i}>{b?.height ?? '·'}</td>)}</tr>
            <tr><th>체중</th>{body.map((b, i) => <td key={i}>{b?.weight ?? '·'}</td>)}</tr>
            <tr><th>골격근량</th>{body.map((b, i) => <td key={i}>{b?.muscle ?? '·'}</td>)}</tr>
            <tr><th>체지방률</th>{body.map((b, i) => <td key={i}>{b?.fat ?? '·'}</td>)}</tr>
            <tr><th>부상·컨디션</th>{recs.map((r) => <td key={r.month} className="gb-text">{r.data.injury || '·'}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

const COLORS = ['#2563eb', '#16a34a', '#ea580c', '#9333ea']

/** 꺾은선 그래프 (달별) — 점 위에 값 표시, 빈 달은 건너뜀 */
function LineChart({ title, months, series, min, max }: {
  title: string; months: string[]; series: { label: string; color: string; values: (number | null)[] }[]; min?: number; max?: number
}): JSX.Element {
  const vals = series.flatMap((s) => s.values).filter((v): v is number => v != null)
  if (!vals.length) return <div className="gb-chart"><b className="small">{title}</b><p className="muted tiny">아직 값이 없어요.</p></div>
  let lo = min ?? Math.min(...vals), hi = max ?? Math.max(...vals)
  if (min == null || max == null) { const pad = Math.max(1, (hi - lo) * 0.15); lo = Math.floor(lo - pad); hi = Math.ceil(hi + pad) }
  const W = 360, H = 170, L = 34, R = 12, T = 14, B = 26
  const x = (i: number): number => L + (months.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (months.length - 1))
  const y = (v: number): number => T + ((hi - v) * (H - T - B)) / (hi - lo || 1)
  const ticks = min === 1 && max === 5 ? [1, 2, 3, 4, 5] : [lo, (lo + hi) / 2, hi].map((v) => Math.round(v * 10) / 10)
  return (
    <div className="gb-chart">
      <b className="small">{title}</b>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="gb-grid-line" />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" className="gb-axis">{t}</text>
          </g>
        ))}
        {months.map((m, i) => <text key={m} x={x(i)} y={H - 8} textAnchor="middle" className="gb-axis">{mLabel(m)}</text>)}
        {series.map((s) => {
          const pts = s.values.map((v, i) => (v == null ? null : [x(i), y(v), v] as const)).filter((p): p is readonly [number, number, number] => p != null)
          return (
            <g key={s.label}>
              <polyline points={pts.map((p) => `${p[0]},${p[1]}`).join(' ')} fill="none" stroke={s.color} strokeWidth={2.5} strokeLinejoin="round" />
              {pts.map((p, i) => (
                <g key={i}>
                  <circle cx={p[0]} cy={p[1]} r={4} fill="#fff" stroke={s.color} strokeWidth={2} />
                  {i === pts.length - 1 && <text x={p[0]} y={p[1] - 8} textAnchor="middle" className="gb-val" fill={s.color}>{p[2]}</text>}
                </g>
              ))}
            </g>
          )
        })}
      </svg>
      {series.length > 1 && <div className="gb-legend">{series.map((s) => <span key={s.label}><i style={{ background: s.color }} />{s.label}</span>)}</div>}
    </div>
  )
}
