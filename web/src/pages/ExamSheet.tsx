/* 학생 > 심사 채점표: 짝수달 승급심사는 입시반 빼고 모두가 3일 동안 봄 (1일차 품새, 2일차 줄넘기, 3일차 격파 …)
 * - 날마다 종목을 적고, 그날 채점표를 인쇄. 입시반은 자동 합격이라 뺌
 * - 일정표의 '심사' 일정(여러 날)을 그대로 씀. 없으면 날짜를 직접
 * - 정렬: 부별 / 학년별 / 띠별 / 이름순 / 출석번호순, 묶음마다 새 쪽
 * - 채점 항목은 직접 바꿈 (쉼표로) */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase, type Student } from '../supabase'
import { useKeep } from '../keep'
import { ALL_BELTS, beltKind, nextBelt, normBelt, beltStyle } from '../belts'
import { SESSION_TIMES } from '../sessions'
import { useMonthAbsences, EXAM_MAX_ABSENT } from './BeltBoard'
import type { StudentFull } from './StudentForm'

interface Ev { id: string; title: string; day: string; end_day: string | null }
type SortBy = 'session' | 'grade' | 'belt' | 'name' | 'code'
const SORTS: [SortBy, string][] = [['session', '부별'], ['grade', '학년별'], ['belt', '띠별'], ['name', '이름순'], ['code', '출석번호순']]
const DEF_SUBJECTS = ['품새', '줄넘기', '격파']   // 1일차 품새, 2일차 줄넘기, 3일차 격파
const isPrep = (s: StudentFull): boolean => /입시/.test(s.class_name ?? '')   // 입시반은 심사 자동 합격

const kstToday = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
const addDays = (d: string, n: number): string => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10)
const md = (d: string): string => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${'일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()]})`
const gradeKey = (g: string): number => { const m = /(유|초|중|고)\s*-?\s*(\d+)/.exec(g ?? ''); return m ? '유초중고'.indexOf(m[1]) * 10 + Number(m[2]) : 99 }
const beltKey = (b: string | null | undefined): number => { const i = ALL_BELTS.indexOf(normBelt(b) ?? ''); return i < 0 ? 99 : i }
const gradeName = (g: string): string => g?.replace('-', '') || '학년 없음'

export default function ExamSheet({ students }: { students: Student[] }): JSX.Element {
  const [evs, setEvs] = useState<Ev[] | null>(null)
  const [evId, setEvId] = useKeep<string>('exam-ev', '')
  const [manStart, setManStart] = useKeep<string>('exam-man-start', kstToday())
  const [manDays, setManDays] = useKeep<number>('exam-man-days', 3)
  const [subj0, setSubj] = useKeep<string[]>('exam-subjects', DEF_SUBJECTS)
  const [skipPrep, setSkipPrep] = useKeep<boolean>('exam-skip-prep', true)
  const [sort, setSort] = useKeep<SortBy>('exam-sort', 'session')
  const [breakEach, setBreakEach] = useKeep<boolean>('exam-break', false)
  const [kind, setKind] = useKeep<'all' | 'kup' | 'poom'>('exam-kind', 'all')
  const [onlyOk, setOnlyOk] = useKeep<boolean>('exam-only-ok', true)
  const [landscape, setLandscape] = useKeep<boolean>('exam-land', true)
  const [blank, setBlank] = useKeep<number>('exam-blank', 3)
  const [showDay, setShowDay] = useState<number | 'all'>(0)

  useEffect(() => {
    supabase.from('dojang_events').select('id,title,day,end_day').ilike('title', '%심사%').gte('day', addDays(kstToday(), -120)).order('day').then(({ data }) => setEvs((data ?? []) as Ev[]))
  }, [])
  // 기억한 일정이 없으면: 오늘 이후(진행 중 포함) 가장 가까운 심사
  const ev = evs?.find((e) => e.id === evId) ?? evs?.find((e) => (e.end_day ?? e.day) >= kstToday()) ?? evs?.[evs.length - 1] ?? null
  const evKey = ev?.id ?? 'manual'
  const dates = useMemo(() => {
    if (ev) { const n = Math.min(7, Math.round((Date.parse((ev.end_day ?? ev.day) + 'T00:00:00Z') - Date.parse(ev.day + 'T00:00:00Z')) / 86400_000) + 1); return Array.from({ length: n }, (_, i) => addDays(ev.day, i)) }
    return Array.from({ length: Math.max(1, Math.min(7, manDays)) }, (_, i) => addDays(manStart, i))
  }, [ev, manStart, manDays])

  const actives = useMemo(() => (students as StudentFull[]).filter((s) => s.active), [students])
  const subjects = dates.map((_, i) => subj0[i] ?? DEF_SUBJECTS[i] ?? '')
  const setSubject = (di: number, v: string): void => setSubj(dates.map((_, i) => (i === di ? v : subjects[i])))
  const itemsOf = (di: number): string[] => subjects[di].split(/[,，]/).map((x) => x.trim()).filter(Boolean)
  const [outIds, setOut] = useKeep<string[]>(`exam-out-${evKey}`, [])
  const out = new Set(outIds)

  const examMonth = (ev?.day ?? manStart).slice(0, 7)
  const { map: absMap } = useMonthAbsences(examMonth, actives)
  const absN = (id: string): number => absMap?.get(id)?.n ?? 0


  const preps = actives.filter(isPrep)
  const pool = actives.filter((s) => !(skipPrep && isPrep(s))).filter((s) => kind === 'all' || (kind === 'poom' ? beltKind(s.belt_rank) === 'poom' : beltKind(s.belt_rank) !== 'poom'))
  const dropped = onlyOk && absMap ? pool.filter((s) => absN(s.id) >= EXAM_MAX_ABSENT) : []
  const cmp = (a: StudentFull, b: StudentFull): number => {
    const byName = a.name.localeCompare(b.name, 'ko')
    if (sort === 'session') return (a.session_no || 99) - (b.session_no || 99) || beltKey(a.belt_rank) - beltKey(b.belt_rank) || byName
    if (sort === 'grade') return gradeKey(a.grade) - gradeKey(b.grade) || byName
    if (sort === 'belt') return beltKey(a.belt_rank) - beltKey(b.belt_rank) || byName
    if (sort === 'code') return (Number(a.code) || 9999) - (Number(b.code) || 9999) || byName
    return byName
  }
  const groupOf = (s: StudentFull): string => sort === 'session' ? (s.session_no ? `${s.session_no}부 ${SESSION_TIMES[s.session_no] ?? ''}` : '부 없음') : sort === 'grade' ? gradeName(s.grade) : sort === 'belt' ? (normBelt(s.belt_rank) ?? '띠 없음') : ''
  const list = pool.filter((s) => !dropped.includes(s)).sort(cmp)   // 심사는 3일 모두 같은 아이들이 봄
  const dayList = (_di: number): StudentFull[] => list
  const title = ev?.title || '승급심사'

  const doPrint = (): void => {
    const st = document.createElement('style')
    st.textContent = `@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 9mm; }`
    document.head.appendChild(st)
    document.body.classList.add('print-exam')
    const done = (): void => { document.body.classList.remove('print-exam'); st.remove(); window.removeEventListener('afterprint', done) }
    window.addEventListener('afterprint', done)
    window.print()
    setTimeout(done, 1500)
  }

  const days = showDay === 'all' ? dates.map((_, i) => i) : [showDay]
  const sheets = (forPrint: boolean): JSX.Element => (
    <div className={forPrint ? 'exam-sheets' : 'exam-sheets exam-screen'}>
      {days.map((di) => <DaySheet key={di} title={title} date={dates[di]} di={di} subject={subjects[di]} skipPrep={skipPrep && preps.length > 0} list={dayList(di).filter((s) => forPrint ? !out.has(s.id) : true)}
        out={out} onToggle={forPrint ? undefined : (id) => setOut(out.has(id) ? outIds.filter((x) => x !== id) : [...outIds, id])}
        items={itemsOf(di)} groupOf={groupOf} breakEach={breakEach && sort !== 'name' && sort !== 'code'} blank={blank} />)}
    </div>
  )

  return (
    <div className="exam">
      <div className="card exam-opts">
        <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <b>📝 심사 일정</b>
          {evs?.length ? (
            <select value={ev?.id ?? ''} onChange={(e) => setEvId(e.target.value)} aria-label="심사 일정" style={{ width: 'auto', minWidth: 0 }}>
              {evs.map((e) => <option key={e.id} value={e.id}>{e.title} · {md(e.day)}{e.end_day && e.end_day !== e.day ? `~${md(e.end_day)}` : ''}</option>)}
            </select>
          ) : (
            <>
              <input type="date" value={manStart} onChange={(e) => setManStart(e.target.value)} aria-label="첫날" style={{ width: 'auto' }} />
              <select value={manDays} onChange={(e) => setManDays(Number(e.target.value))} aria-label="며칠" style={{ width: 'auto' }}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}일</option>)}</select>
              <span className="muted tiny">일정표에 '심사' 일정을 넣으면 자동으로 잡혀요</span>
            </>
          )}
        </div>

        <div className="exam-days">
          {dates.map((d, di) => (
            <div key={d} className="exam-day">
              <b>{di + 1}일차 <span className="muted small">{md(d)}</span></b>
              <input value={subjects[di]} onChange={(e) => setSubject(di, e.target.value)} placeholder="종목 (예: 품새)" aria-label={`${di + 1}일차 종목`} list="exam-subj" />
              <span className="muted tiny">{list.length}명</span>
            </div>
          ))}
          <datalist id="exam-subj">{['품새', '줄넘기', '격파', '발차기', '겨루기', '기본동작', '체력'].map((x) => <option key={x} value={x} />)}</datalist>
          <p className="muted tiny" style={{ margin: 0 }}>날마다 종목을 적어요. 한 날에 여러 개면 쉼표로 (예: 품새, 기본동작). 심사는 모든 날 같은 아이들이 봐요.</p>
        </div>

        <div className="exam-grid">
          <label>정렬
            <select value={sort} onChange={(e) => setSort(e.target.value as SortBy)}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label>누구
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="all">전체</option><option value="kup">유급자(색띠)</option><option value="poom">유품(단)자</option></select>
          </label>
          <label>빈 줄 (추가 응시자용)
            <select value={blank} onChange={(e) => setBlank(Number(e.target.value))}>{[0, 2, 3, 5, 8].map((n) => <option key={n} value={n}>{n}줄</option>)}</select>
          </label>
          <label>용지
            <select value={landscape ? 'l' : 'p'} onChange={(e) => setLandscape(e.target.value === 'l')}><option value="l">A4 가로</option><option value="p">A4 세로</option></select>
          </label>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: '6px 16px' }}>
          <label className="inline"><input type="checkbox" checked={skipPrep} onChange={(e) => setSkipPrep(e.target.checked)} /> 입시반 빼기 (자동 합격 {preps.length}명)</label>
          <label className="inline"><input type="checkbox" checked={onlyOk} onChange={(e) => setOnlyOk(e.target.checked)} /> 결석 {EXAM_MAX_ABSENT}회 이상은 빼기{onlyOk && dropped.length ? ` (${dropped.length}명 빠짐)` : ''}</label>
          {sort !== 'name' && sort !== 'code' && <label className="inline"><input type="checkbox" checked={breakEach} onChange={(e) => setBreakEach(e.target.checked)} /> {SORTS.find((x) => x[0] === sort)?.[1].replace('별', '')}마다 새 쪽에서 시작</label>}
        </div>
      </div>

      <div className="card exam-printbar">
        <div className="pills">
          {dates.map((d, di) => <button key={d} className={showDay === di ? 'pill on' : 'pill'} onClick={() => setShowDay(di)}>{di + 1}일차 <small>{subjects[di] && `· ${subjects[di]} `}{list.filter((s) => !out.has(s.id)).length}</small></button>)}
          {dates.length > 1 && <button className={showDay === 'all' ? 'pill on' : 'pill'} onClick={() => setShowDay('all')}>전체 날짜</button>}
        </div>
        <button className="primary" onClick={doPrint}>🖨 {showDay === 'all' ? '전체 날짜' : `${(showDay as number) + 1}일차`} 인쇄</button>
        <span className="muted tiny">아래 표에서 이름을 누르면 이번 채점표에서 뺄 수 있어요 (다시 누르면 넣기).</span>
      </div>

      {sheets(false)}
      {createPortal(<div className="exam-print-root">{sheets(true)}</div>, document.body)}
    </div>
  )
}

function DaySheet({ title, date, di, subject, skipPrep, list, out, onToggle, items, groupOf, breakEach, blank }: {
  title: string; date: string; di: number; subject: string; skipPrep: boolean; list: StudentFull[]; out: Set<string>; onToggle?: (id: string) => void
  items: string[]; groupOf: (s: StudentFull) => string; breakEach: boolean; blank: number
}): JSX.Element {
  const many = items.length > 1
  const cols = 7 + items.length + (many ? 1 : 0) + 2
  const groups: { g: string; rows: StudentFull[] }[] = []
  for (const s of list) { const g = groupOf(s); const last = groups[groups.length - 1]; if (last && last.g === g) last.rows.push(s); else groups.push({ g, rows: [s] }) }
  const counted = list.filter((s) => !out.has(s.id)).length
  let no = 0
  const head = (sub: string, n = counted): JSX.Element => (
    <div className="exam-head">
      <h2>{title} 채점표 <span>{di + 1}일차{subject ? ` · ${subject}` : ''} · {md(date)}</span></h2>
      <div className="exam-meta">
        <span>{sub ? `${sub} · ` : ''}{n}명{skipPrep ? ' (입시반 자동 합격 제외)' : ''}</span>
        <span>심사위원 ______________ (서명)</span>
      </div>
    </div>
  )
  const table = (rows: StudentFull[], withBlank: boolean): JSX.Element => (
    <table className="exam-table">
      <thead>
        <tr>
          <th className="c-no">번호</th><th className="c-name">이름</th><th>학년</th><th>부</th><th>현재 띠</th><th>응시 띠</th><th>성별</th>
          {items.map((it) => <th key={it} className="c-score">{it}{many ? '' : ' 점수'}</th>)}
          {many && <th className="c-score">합계</th>}<th className="c-pass">판정</th><th className="c-memo">비고</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((s, i) => {
          const x = out.has(s.id), b = normBelt(s.belt_rank), nb = nextBelt(b)
          if (!x) no++
          return [
            !breakEach && groupOf(s) && (i === 0 || groupOf(rows[i - 1]) !== groupOf(s)) ? <tr key={`g-${s.id}`} className="exam-group"><td colSpan={cols}>{groupOf(s)}</td></tr> : null,
            <tr key={s.id} className={x ? 'out' : ''}>
              <td className="c-no">{x ? '' : no}</td>
              <td className="c-name">{onToggle ? <button className="linkish" onClick={() => onToggle(s.id)} title={x ? '다시 넣기' : '이번 채점표에서 빼기'}>{s.name}</button> : s.name}</td>
              <td>{s.grade?.replace('-', '')}</td>
              <td>{s.session_no ? `${s.session_no}부` : ''}</td>
              <td><i className="exam-dot" style={beltStyle(b)} />{b ?? ''}</td>
              <td>{b === '4품' ? '' : nb ?? ''}</td>
              <td>{s.gender}</td>
              {items.map((it) => <td key={it} className="c-score" />)}
              {many && <td className="c-score" />}<td className="c-pass">합 · 불</td><td className="c-memo" />
            </tr>
          ]
        })}
        {withBlank && Array.from({ length: blank }, (_, i) => (
          <tr key={`b${i}`} className="exam-blank"><td className="c-no" /><td className="c-name" /><td /><td /><td /><td /><td />{items.map((it) => <td key={it} className="c-score" />)}{many && <td className="c-score" />}<td className="c-pass">합 · 불</td><td className="c-memo" /></tr>
        ))}
        {!rows.length && !withBlank && <tr><td colSpan={cols} className="muted">아이가 없어요</td></tr>}
      </tbody>
    </table>
  )
  if (breakEach && groups.length > 1) {
    return <>{groups.map((gr, i) => <section key={gr.g} className="exam-day-sheet">{head(gr.g, gr.rows.filter((s) => !out.has(s.id)).length)}{table(gr.rows, i === groups.length - 1)}</section>)}</>
  }
  return <section className="exam-day-sheet">{head('')}{table(list, true)}</section>
}
