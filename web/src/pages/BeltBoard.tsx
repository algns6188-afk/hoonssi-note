import { useEffect, useMemo, useState } from 'react'
import { supabase, errText, type Student } from '../supabase'
import { useKeep } from '../keep'
import { KUP, KUP_PLUS, POOM, DAN, ALL_BELTS, beltKind, beltStyle, nextBelt, legacyBelt, normBelt, type BeltKind } from '../belts'
import type { StudentFull } from './StudentForm'
import { attendsOn, daySessionSummary, SESSION_TIMES } from '../sessions'
import { holidaysBetween, loadExtraHolidays } from '../holidays'

/** 우리 도장 심사 규칙: 짝수달에 심사, 그달 결석 5회 이상이면 심사 대상 아님 */
export const EXAM_MAX_ABSENT = 5
const kstMonth = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 7)
const shiftM = (m: string, n: number): string => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7) }
const isEven = (m: string): boolean => Number(m.slice(5, 7)) % 2 === 0
/** 지금 기준 심사 달: 짝수달이면 이번 달, 홀수달이면 지난달(방금 끝난 심사 정리용) */
export const defaultExamMonth = (): string => (isEven(kstMonth()) ? kstMonth() : shiftM(kstMonth(), -1))
const mLabel = (m: string): string => `${m.slice(2, 4)}년 ${Number(m.slice(5, 7))}월`

type AbsInfo = { n: number; absent: number; sick: number; trip: number; noshow: number }

/** 그 달에 학생별 빠진 날 세기: 출석 요일인데 안 온 날 + 결석·병가·체험학습 기록 (입관일 전·공휴일·아직 안 지난 날 제외) */
export function useMonthAbsences(month: string, students: StudentFull[]): { map: Map<string, AbsInfo> | null; upto: string; err: string | null } {
  const [data, setData] = useState<{ month: string; ins: Set<string>; open: Set<string>; abs: { student_id: string; date: string; kind: string }[] } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    let off = false
    setData(null); setErr(null)
    ;(async () => {
      const from = `${month}-01`, to = `${shiftM(month, 1)}-01`
      const ins = new Set<string>(), open = new Set<string>()
      for (let page = 0; page < 30; page++) {
        const r = await supabase.from('attendance').select('student_id,at').eq('kind', 'in')
          .gte('at', new Date(`${from}T00:00:00+09:00`).toISOString()).lt('at', new Date(`${to}T00:00:00+09:00`).toISOString())
          .order('at').range(page * 1000, page * 1000 + 999)
        if (r.error) { if (!off) setErr(errText(r.error)); return }
        for (const x of r.data as { student_id: string; at: string }[]) {
          const d = new Date(Date.parse(x.at) + 9 * 3600_000).toISOString().slice(0, 10)
          ins.add(`${x.student_id}|${d}`); open.add(d)
        }
        if ((r.data?.length ?? 0) < 1000) break
      }
      const b = await supabase.from('absences').select('student_id,date,kind').gte('date', from).lt('date', to)
      if (b.error) { if (!off) setErr(errText(b.error)); return }
      await loadExtraHolidays()
      if (!off) setData({ month, ins, open, abs: (b.data as { student_id: string; date: string; kind: string }[]) ?? [] })
    })()
    return () => { off = true }
  }, [month])
  const todayStr = today()
  const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10)
  const upto = lastDay < todayStr ? lastDay : todayStr
  const map = useMemo(() => {
    if (!data || data.month !== month) return null
    const hol = holidaysBetween(`${month}-01`, lastDay)
    const absBy = new Map<string, string>()
    for (const a of data.abs) if (a.kind !== 'early') absBy.set(`${a.student_id}|${a.date}`, a.kind)
    const out = new Map<string, AbsInfo>()
    for (const s of students) {
      const x: AbsInfo = { n: 0, absent: 0, sick: 0, trip: 0, noshow: 0 }
      for (let d = `${month}-01`; d <= lastDay; d = new Date(Date.parse(d + 'T00:00:00Z') + 86400_000).toISOString().slice(0, 10)) {
        if (s.joined_on && d < s.joined_on) continue
        const k = absBy.get(`${s.id}|${d}`)
        if (k) { x.n++; if (k === 'sick') x.sick++; else if (k === 'trip') x.trip++; else x.absent++; continue }
        // 기록 없는 날: 출석 요일·공휴일 아님·이미 지난 날이고, 그날 도장에 등원 기록이 하나라도 있는데(문 연 날) 이 학생만 없으면 안 나온 날
        if (d >= todayStr || hol.has(d) || !data.open.has(d) || !attendsOn(s, d)) continue
        if (!data.ins.has(`${s.id}|${d}`)) { x.n++; x.noshow++ }
      }
      out.set(s.id, x)
    }
    return out
  }, [data, month, students, lastDay, todayStr])
  return { map, upto, err }
}

const today = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)

/** 학생 > 띠 관리: 유급자(색띠) / 유품(단)자 로 나눠 띠마다 보고, 바로 바꾸거나 여러 명 한꺼번에 올리기 */
export default function BeltBoard({ students, reload }: { students: Student[]; reload(): void }): JSX.Element {
  const [kind, setKind] = useKeep<BeltKind>('belt-kind', 'kup')
  const [pick, setPick] = useKeep<string>('belt-pick', 'all')     // 'all' | '미정' | 띠 이름
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [local, setLocal] = useState<Record<string, string | null>>({})   // 저장 직후 바로 보이게
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null)
  const [bulkTo, setBulkTo] = useState('')
  const [examOn, setExamOn] = useKeep<boolean>('belt-exam-on', true)
  const [examMonth, setExamMonth] = useKeep<string>('belt-exam-month', defaultExamMonth())
  const [examPick, setExamPick] = useState<'all' | 'ok' | 'out'>('all')
  const actives = useMemo(() => (students as StudentFull[]).filter((s) => s.active), [students])
  const { map: absMap, upto, err: absErr } = useMonthAbsences(examMonth, actives)
  const absOf = (id: string): AbsInfo | null => (examOn ? absMap?.get(id) ?? null : null)
  const isOut = (id: string): boolean => (absOf(id)?.n ?? 0) >= EXAM_MAX_ABSENT
  const examMonths = useMemo(() => { const cur = kstMonth(); const out: string[] = []; let m = isEven(cur) ? shiftM(cur, 2) : shiftM(cur, 1); for (let i = 0; i < 8; i++, m = shiftM(m, -2)) out.push(m); return out }, [])

  const [sess0, setSess] = useKeep<string>('belt-sess', 'all')    // 'all' | '1'~'6' | 'none'
  const inSess = (s: StudentFull, n: number): boolean => s.session_no === n || Object.values(s.day_sessions ?? {}).includes(n)
  const activeAll = useMemo(() => (students as StudentFull[]).filter((s) => s.active), [students])
  const sessNos = [1, 2, 3, 4, 5, 6].filter((n) => activeAll.some((s) => inSess(s, n)))
  const hasNone = activeAll.some((s) => !s.session_no)
  // 기억해 둔 부가 지금은 없는 부면 전체로
  const sess = sess0 === 'all' || (sess0 === 'none' ? hasNone : sessNos.includes(Number(sess0))) ? sess0 : 'all'
  const sessOk = (s: StudentFull): boolean => sess === 'all' || (sess === 'none' ? !s.session_no : inSess(s, Number(sess)))
  const list = useMemo(() => activeAll.filter(sessOk).map((s) => ({ s, belt: s.id in local ? local[s.id] : normBelt(s.belt_rank) })), [activeAll, local, sess])
  // 미정도 유급자 쪽에서 보여 줌. 1품은 국기원 다음 단계라 유급자 쪽에도 같이 보여 줌
  const kup = list.filter((x) => beltKind(x.belt) !== 'poom' || x.belt === KUP_PLUS)
  const poom = list.filter((x) => beltKind(x.belt) === 'poom')
  const base = kind === 'kup' ? kup : poom
  const count = (b: string): number => base.filter((x) => (b === '미정' ? !x.belt : x.belt === b)).length
  const shown = base
    .filter((x) => pick === 'all' || (pick === '미정' ? !x.belt : x.belt === pick))
    .filter((x) => !q.trim() || x.s.name.includes(q.trim()) || x.s.code?.includes(q.trim()))
    .filter((x) => !examOn || examPick === 'all' || (examPick === 'out') === isOut(x.s.id))
    .sort((a, b) => ALL_BELTS.indexOf(b.belt ?? '') - ALL_BELTS.indexOf(a.belt ?? '') || a.s.name.localeCompare(b.s.name, 'ko'))
  const chips = kind === 'kup' ? ['all', ...KUP, KUP_PLUS, '미정'] : ['all', ...POOM, ...DAN]

  const save = async (changes: { id: string; belt: string | null }[], label: string): Promise<void> => {
    if (!changes.length) return
    setBusy(true); setMsg(null)
    const prev = { ...local }
    setLocal((p) => ({ ...p, ...Object.fromEntries(changes.map((c) => [c.id, c.belt])) }))
    const errs: string[] = []
    // 같은 띠로 바꾸는 학생끼리 묶어서 한 번에
    const groups = new Map<string, string[]>()
    for (const c of changes) groups.set(c.belt ?? '', [...(groups.get(c.belt ?? '') ?? []), c.id])
    let done = 0
    for (const [belt, ids] of groups) {
      const r = await supabase.from('students').update({ belt_rank: belt || null, belt_date: belt ? today() : null }).in('id', ids).select('id')
      if (r.error) errs.push(/belt_rank/.test(r.error.message) ? 'Supabase에서 schema-v34-belt-rank.sql 을 먼저 실행해 주세요.' : errText(r.error))
      else if (!r.data?.length) errs.push('저장되지 않았어요. 새로고침해 보세요.')
      else done += r.data.length
    }
    setBusy(false)
    if (errs.length) { setLocal(prev); setMsg({ t: `띠를 바꾸지 못했어요: ${[...new Set(errs)].join(' / ')}`, bad: true }); return }
    setMsg({ t: `✅ ${label} (${done}명)` })
    setSel(new Set())
    reload()
  }

  const toggle = (id: string): void => setSel((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const allOn = shown.length > 0 && shown.every((x) => sel.has(x.s.id))
  const selected = list.filter((x) => sel.has(x.s.id))
  const promotable = selected.filter((x) => nextBelt(x.belt) && !isOut(x.s.id))
  const skipped = selected.filter((x) => nextBelt(x.belt) && isOut(x.s.id))
  const outCount = examOn && absMap ? base.filter((x) => isOut(x.s.id)).length : 0

  return (
    <div className="belt-board">
      <div className="pills sess-pills" role="tablist" aria-label="부">
        <button role="tab" aria-selected={sess === 'all'} className={sess === 'all' ? 'pill on' : 'pill'} onClick={() => { setSess('all'); setSel(new Set()) }}>전체<span className="pill-count">{activeAll.length}</span></button>
        {sessNos.map((n) => (
          <button key={n} role="tab" aria-selected={sess === String(n)} className={sess === String(n) ? 'pill on' : 'pill'} onClick={() => { setSess(String(n)); setSel(new Set()) }}>
            {n}부 <span className="sess-time">{SESSION_TIMES[n]?.split('~')[0]}</span><span className="pill-count">{activeAll.filter((s) => inSess(s, n)).length}</span>
          </button>
        ))}
        {hasNone && <button role="tab" aria-selected={sess === 'none'} className={sess === 'none' ? 'pill on' : 'pill'} onClick={() => { setSess('none'); setSel(new Set()) }}>미지정<span className="pill-count">{activeAll.filter((s) => !s.session_no).length}</span></button>}
      </div>

      <div className="seg belt-seg">
        <button className={kind === 'kup' ? 'on' : ''} onClick={() => { setKind('kup'); setPick('all'); setSel(new Set()) }}>유급자 <b>{kup.filter((x) => x.belt !== KUP_PLUS).length}</b>명{kup.some((x) => x.belt === KUP_PLUS) && <small> +1품 {kup.filter((x) => x.belt === KUP_PLUS).length}</small>}</button>
        <button className={kind === 'poom' ? 'on' : ''} onClick={() => { setKind('poom'); setPick('all'); setSel(new Set()) }}>유품(단)자 <b>{poom.length}</b>명</button>
      </div>

      <div className="belt-filter">
        {chips.filter((b) => b === 'all' || b === pick || count(b) > 0).map((b) => (
          <button key={b} className={`belt-chip ${pick === b ? 'on' : ''}`} aria-pressed={pick === b} onClick={() => setPick(b)}>
            {b !== 'all' && b !== '미정' && <i style={beltStyle(b)} />}
            {b === 'all' ? '전체' : b} <small>{b === 'all' ? base.length : count(b)}</small>
          </button>
        ))}
      </div>

      <div className={`belt-exam ${examOn ? 'on' : ''}`}>
        <label className="belt-exam-toggle"><input type="checkbox" checked={examOn} onChange={(e) => setExamOn(e.target.checked)} /> 📋 심사 대상 보기</label>
        {examOn && (<>
          <select aria-label="심사 달" value={examMonth} onChange={(e) => { setExamMonth(e.target.value); setExamPick('all') }}>
            {examMonths.map((m) => <option key={m} value={m}>{mLabel(m)} 심사</option>)}
          </select>
          <p className="muted tiny">그달 결석 {EXAM_MAX_ABSENT}회 이상이면 심사 제외예요. 출석 요일인데 안 온 날 + 결석·병가·체험학습을 세요 (입관 전·공휴일·도장에 아무도 등원 안 한 날 빼고, {upto.slice(5).replace('-', '/')}까지).</p>
          {absErr ? <p className="error small">결석 기록을 못 불러왔어요: {absErr}</p> : !absMap ? <p className="muted small">결석 세는 중…</p> : (
            <div className="belt-exam-pills">
              <button className={`pill ${examPick === 'all' ? 'on' : ''}`} onClick={() => setExamPick('all')}>전체</button>
              <button className={`pill ${examPick === 'ok' ? 'on' : ''}`} onClick={() => setExamPick('ok')}>✅ 심사 대상 {base.length - outCount}</button>
              <button className={`pill ${examPick === 'out' ? 'on' : ''}`} onClick={() => setExamPick('out')}>⛔ 심사 제외 {outCount}</button>
            </div>
          )}
        </>)}
      </div>

      <input className="search" type="search" aria-label="학생 검색" placeholder="🔍 이름 또는 출석번호" value={q} onChange={(e) => setQ(e.target.value)} />

      {msg && <p className={msg.bad ? 'error' : 'notice small'}>{msg.t}</p>}

      <div className="belt-listhead">
        <label className="belt-all"><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(shown.map((x) => x.s.id)))} /> 보이는 학생 모두 선택</label>
        <span className="muted small">{shown.length}명</span>
      </div>

      <ul className="belt-list">
        {shown.map(({ s, belt }) => {
          const nx = nextBelt(belt)
          return (
            <li key={s.id} className={sel.has(s.id) ? 'on' : ''}>
              <input type="checkbox" aria-label={`${s.name} 선택`} checked={sel.has(s.id)} onChange={() => toggle(s.id)} />
              <div className="belt-who" onClick={() => toggle(s.id)}>
                <b>{s.name}</b>
                {absOf(s.id) && <span className={`belt-abs ${isOut(s.id) ? 'out' : ''}`} title={`결석 ${absOf(s.id)!.absent} · 병가 ${absOf(s.id)!.sick} · 체험학습 ${absOf(s.id)!.trip} · 안 나옴 ${absOf(s.id)!.noshow}`}>
                  {isOut(s.id) ? `⛔ 심사 제외 · 결석 ${absOf(s.id)!.n}회` : `결석 ${absOf(s.id)!.n}회`}
                </span>}
                <span className="muted tiny">{[sess === 'all' ? (daySessionSummary(s) ? `부 ${daySessionSummary(s)}` : s.session_no ? `${s.session_no}부` : '') : '', s.grade, s.group_name].filter(Boolean).join(' · ')}{!belt && legacyBelt(s) ? ` · 예전: ${legacyBelt(s)}` : ''}{belt && s.belt_date && !(s.id in local) ? ` · ${s.belt_date.slice(2).replace(/-/g, '.')}` : ''}</span>
              </div>
              <select className="belt-sel" aria-label={`${s.name} 띠`} value={belt ?? ''} disabled={busy} style={beltStyle(belt)}
                onChange={(e) => save([{ id: s.id, belt: e.target.value || null }], `${s.name} → ${e.target.value || '띠 미정'}`)}>
                <option value="">띠 미정</option>
                <optgroup label="유급자">{KUP.map((b) => <option key={b} value={b}>{b}</option>)}</optgroup>
                <optgroup label="유품자">{POOM.map((b) => <option key={b} value={b}>{b}</option>)}</optgroup>
                <optgroup label="유단자">{DAN.map((b) => <option key={b} value={b}>{b}</option>)}</optgroup>
              </select>
              <button className="belt-up" disabled={busy || !nx} title={nx ? `${nx}(으)로 올리기` : '더 올릴 띠가 없어요'} aria-label={nx ? `${s.name} ${nx}(으)로 올리기` : '더 올릴 띠 없음'}
                onClick={() => { if (!nx) return; if (isOut(s.id) && !window.confirm(`${s.name}은(는) ${mLabel(examMonth)} 결석이 ${absOf(s.id)!.n}회라 심사 대상이 아니에요.\n그래도 ${nx}(으)로 올릴까요?`)) return; void save([{ id: s.id, belt: nx }], `${s.name} → ${nx}`) }}>▲</button>
            </li>
          )
        })}
        {!shown.length && <li className="muted small belt-empty">{q ? '찾는 학생이 없어요.' : '이 띠인 학생이 없어요.'}</li>}
      </ul>

      {sel.size > 0 && (
        <div className="belt-bulk">
          <b>{sel.size}명 선택</b>
          <button className="primary" disabled={busy || !promotable.length}
            onClick={() => { if (window.confirm(`${promotable.length}명을 한 단계씩 올릴까요?${skipped.length ? `\n(심사 제외 ${skipped.length}명은 빼요: ${skipped.map((x) => x.s.name).join(', ')})` : ''}\n${promotable.slice(0, 8).map((x) => `${x.s.name}: ${x.belt ?? '미정'} → ${nextBelt(x.belt)}`).join('\n')}${promotable.length > 8 ? '\n…' : ''}`)) void save(promotable.map((x) => ({ id: x.s.id, belt: nextBelt(x.belt) })), '한 단계 올렸어요') }}>
            ▲ 한 단계씩 올리기{skipped.length ? ` (제외 ${skipped.length}명 빼고)` : ''}
          </button>
          <select aria-label="선택한 학생 띠 한꺼번에 정하기" value={bulkTo} disabled={busy} onChange={(e) => {
            const b = e.target.value; setBulkTo('')
            if (b && window.confirm(`선택한 ${sel.size}명을 모두 ${b === '-' ? '띠 미정' : b}(으)로 바꿀까요?`)) void save([...sel].map((id) => ({ id, belt: b === '-' ? null : b })), `${b === '-' ? '띠 미정' : b}(으)로 바꿨어요`)
          }}>
            <option value="">띠 한꺼번에 정하기…</option>
            {ALL_BELTS.map((b) => <option key={b} value={b}>{b}</option>)}
            <option value="-">띠 미정</option>
          </select>
          <button className="ghost" onClick={() => setSel(new Set())}>선택 해제</button>
        </div>
      )}
    </div>
  )
}
