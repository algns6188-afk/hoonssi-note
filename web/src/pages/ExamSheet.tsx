/* 승급심사 채점표: 짝수달 심사는 입시반 빼고 모두가 3일 동안 봄 (1일차 품새, 2일차 줄넘기, 3일차 격파 …)
 * - 한 장에 1·2·3일차가 다 있고, 날마다 볼 부분(3칸 정도)으로 나눠 채점
 * - 입시반은 자동 합격이라 뺌. 일정표의 '심사' 일정(여러 날)을 그대로 씀
 * - 정렬: 부별 / 학년별 / 띠별 / 이름순 / 출석번호순, 묶음마다 새 쪽 */
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { supabase, type Student } from '../supabase'
import { useKeep } from '../keep'
import { ALL_BELTS, beltKind, normBelt, beltStyle } from '../belts'
import { SESSION_TIMES } from '../sessions'
import { useMonthAbsences, EXAM_MAX_ABSENT } from './BeltBoard'
import type { StudentFull } from './StudentForm'

interface Ev { id: string; title: string; day: string; end_day: string | null }
type SortBy = 'session' | 'grade' | 'belt' | 'name' | 'code'
const SORTS: [SortBy, string][] = [['session', '부별'], ['grade', '학년별'], ['belt', '띠별'], ['name', '이름순'], ['code', '출석번호순']]
interface Day { name: string; parts: string }   // parts: 쉼표로 나눈 채점 부분
const DEF_DAYS: Day[] = [
  { name: '품새', parts: '정확성, 힘·절도, 태도' },
  { name: '줄넘기', parts: '모아뛰기, 번갈아뛰기, 이중뛰기' },
  { name: '격파', parts: '자세, 정확성, 성공' }
]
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
  const [days0, setDays] = useKeep<Day[]>('exam-days', DEF_DAYS)
  const [skipPrep, setSkipPrep] = useKeep<boolean>('exam-skip-prep', true)
  const [sort, setSort] = useKeep<SortBy>('exam-sort', 'session')
  const [breakEach, setBreakEach] = useKeep<boolean>('exam-break', false)
  const [kind, setKind] = useKeep<'all' | 'kup' | 'poom'>('exam-kind', 'all')
  const [onlyOk, setOnlyOk] = useKeep<boolean>('exam-only-ok', true)
  const [blank, setBlank] = useKeep<number>('exam-blank', 3)
  const [perPage, setPerPage] = useKeep<number>('exam-per-page2', 18)
  const [skipNoSess, setSkipNoSess] = useKeep<boolean>('exam-skip-nosess', true)

  useEffect(() => {
    supabase.from('dojang_events').select('id,title,day,end_day').ilike('title', '%심사%').gte('day', addDays(kstToday(), -120)).order('day').then(({ data }) => setEvs((data ?? []) as Ev[]))
  }, [])
  // 기억한 일정이 없으면: 오늘 이후(진행 중 포함) 가장 가까운 심사
  const ev = evs?.find((e) => e.id === evId) ?? evs?.find((e) => (e.end_day ?? e.day) >= kstToday()) ?? evs?.[evs.length - 1] ?? null
  const evKey = ev?.id ?? 'manual'
  const dates = useMemo(() => {
    if (ev) { const n = Math.min(5, Math.round((Date.parse((ev.end_day ?? ev.day) + 'T00:00:00Z') - Date.parse(ev.day + 'T00:00:00Z')) / 86400_000) + 1); return Array.from({ length: n }, (_, i) => addDays(ev.day, i)) }
    return Array.from({ length: Math.max(1, Math.min(5, manDays)) }, (_, i) => addDays(manStart, i))
  }, [ev, manStart, manDays])

  const actives = useMemo(() => (students as StudentFull[]).filter((s) => s.active), [students])
  const days = dates.map((_, i) => days0[i] ?? DEF_DAYS[i] ?? { name: '', parts: '1, 2, 3' })
  const setDay = (di: number, p: Partial<Day>): void => setDays(dates.map((_, i) => (i === di ? { ...days[i], ...p } : days[i])))
  const cols: SheetDay[] = days.map((d, i) => ({ no: i + 1, date: dates[i], name: d.name.trim(), parts: d.parts.split(/[,，]/).map((x) => x.trim()) }))
  const [outIds, setOut] = useKeep<string[]>(`exam-out-${evKey}`, [])
  const out = new Set(outIds)

  const examMonth = (ev?.day ?? manStart).slice(0, 7)
  const { map: absMap } = useMonthAbsences(examMonth, actives)
  const absN = (id: string): number => absMap?.get(id)?.n ?? 0

  const preps = actives.filter(isPrep)
  const noSess = actives.filter((s) => !s.session_no && !(skipPrep && isPrep(s)))
  const pool = actives.filter((s) => !(skipPrep && isPrep(s)) && !(skipNoSess && !s.session_no)).filter((s) => kind === 'all' || (kind === 'poom' ? beltKind(s.belt_rank) === 'poom' : beltKind(s.belt_rank) !== 'poom'))
  const dropped = onlyOk && absMap ? pool.filter((s) => absN(s.id) >= EXAM_MAX_ABSENT) : []
  const cmp = (a: StudentFull, b: StudentFull): number => {
    const byName = a.name.localeCompare(b.name, 'ko')
    if (sort === 'session') return (a.session_no || 99) - (b.session_no || 99) || beltKey(a.belt_rank) - beltKey(b.belt_rank) || byName
    if (sort === 'grade') return gradeKey(a.grade) - gradeKey(b.grade) || byName
    if (sort === 'belt') return beltKey(a.belt_rank) - beltKey(b.belt_rank) || byName
    if (sort === 'code') return (Number(a.code) || 9999) - (Number(b.code) || 9999) || byName
    return byName
  }
  const groupOf = (s: StudentFull): string => sort === 'session' ? (s.session_no ? `${s.session_no}부 ${SESSION_TIMES[s.session_no] ?? ''}` : '') : sort === 'grade' ? gradeName(s.grade) : sort === 'belt' ? (normBelt(s.belt_rank) ?? '띠 없음') : ''
  const list = pool.filter((s) => !dropped.includes(s)).sort(cmp)   // 3일 모두 같은 아이들
  const title = ev?.title || '승급심사'
  const nParts = cols.reduce((a, c) => a + Math.max(1, c.parts.length), 0)

  const doPrint = (): void => {
    const st = document.createElement('style')
    st.textContent = `@page { size: A4 landscape; margin: 8mm; } body.print-exam { --exam-rh: ${Math.max(6.5, Math.min(12, Math.floor(155 / perPage * 10) / 10))}mm; --exam-fs: ${perPage <= 14 ? 12 : perPage <= 18 ? 11 : 10}pt; }`
    document.head.appendChild(st)
    document.body.classList.add('print-exam')
    const done = (): void => { document.body.classList.remove('print-exam'); st.remove(); window.removeEventListener('afterprint', done) }
    window.addEventListener('afterprint', done)
    window.print()
    setTimeout(done, 1500)
  }

  const sheet = (forPrint: boolean): JSX.Element => (
    <Sheet title={title} days={cols} skipPrep={skipPrep && preps.length > 0} list={forPrint ? list.filter((s) => !out.has(s.id)) : list}
      out={out} onToggle={forPrint ? undefined : (id) => setOut(out.has(id) ? outIds.filter((x) => x !== id) : [...outIds, id])}
      groupOf={groupOf} breakEach={breakEach && sort !== 'name' && sort !== 'code'} blank={blank} perPage={forPrint ? perPage : 0}
      edit={forPrint ? undefined : {
        name: (di, v) => setDay(di, { name: v }),
        parts: (di, ps) => setDay(di, { parts: ps.join(', ') })
      }} />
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
              <input value={days[di].name} onChange={(e) => setDay(di, { name: e.target.value })} placeholder="종목 (예: 품새)" aria-label={`${di + 1}일차 종목`} list="exam-subj" className="exam-subj" />
              <input value={days[di].parts} onChange={(e) => setDay(di, { parts: e.target.value })} placeholder="채점할 부분 (쉼표로, 예: 정확성, 힘, 태도)" aria-label={`${di + 1}일차 채점 부분`} className="exam-parts" />
            </div>
          ))}
          <datalist id="exam-subj">{['품새', '줄넘기', '격파', '발차기', '겨루기', '기본동작', '체력'].map((x) => <option key={x} value={x} />)}</datalist>
          <p className="muted tiny" style={{ margin: 0 }}>날마다 종목과 채점할 부분을 적어요 (부분은 쉼표로 나눠요, 3칸 정도 권장). 1·2·3일차가 한 장에 다 나와요.</p>
        </div>

        <div className="exam-grid">
          <label>정렬
            <select value={sort} onChange={(e) => setSort(e.target.value as SortBy)}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
          <label>누구
            <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="all">전체</option><option value="kup">유급자(색띠)</option><option value="poom">유품(단)자</option></select>
          </label>
          <label>인쇄 한 장에
            <select value={perPage} onChange={(e) => setPerPage(Number(e.target.value))}>{[12, 14, 16, 18, 20, 22, 24].map((n) => <option key={n} value={n}>{n}줄 (글씨 {n <= 14 ? '크게' : n <= 18 ? '보통' : '작게'})</option>)}</select>
          </label>
          <label>빈 줄 (추가 응시자용)
            <select value={blank} onChange={(e) => setBlank(Number(e.target.value))}>{[0, 2, 3, 5, 8].map((n) => <option key={n} value={n}>{n}줄</option>)}</select>
          </label>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: '6px 16px' }}>
          <label className="inline"><input type="checkbox" checked={skipPrep} onChange={(e) => setSkipPrep(e.target.checked)} /> 입시반 빼기 (자동 합격 {preps.length}명)</label>
          {noSess.length > 0 && <label className="inline"><input type="checkbox" checked={skipNoSess} onChange={(e) => setSkipNoSess(e.target.checked)} /> 부 없는 아이 빼기 ({noSess.length}명)</label>}
          <label className="inline"><input type="checkbox" checked={onlyOk} onChange={(e) => setOnlyOk(e.target.checked)} /> 결석 {EXAM_MAX_ABSENT}회 이상은 빼기{onlyOk && dropped.length ? ` (${dropped.length}명 빠짐)` : ''}</label>
          {sort !== 'name' && sort !== 'code' && <label className="inline"><input type="checkbox" checked={breakEach} onChange={(e) => setBreakEach(e.target.checked)} /> {SORTS.find((x) => x[0] === sort)?.[1].replace('별', '')}마다 새 쪽에서 시작</label>}
        </div>
      </div>

      <div className="card exam-printbar">
        <button className="primary" onClick={doPrint}>🖨 채점표 인쇄 (A4 가로)</button>
        <span className="muted small">{list.filter((s) => !out.has(s.id)).length}명 · 채점 칸 {nParts}개</span>
        <span className="muted tiny">아래 표에서 이름을 누르면 이번 채점표에서 뺄 수 있어요 (다시 누르면 넣기).</span>
      </div>

      <div className="exam-screen">{sheet(false)}</div>
      {createPortal(<div className="exam-print-root">{sheet(true)}</div>, document.body)}
    </div>
  )
}

interface SheetDay { no: number; date: string; name: string; parts: string[] }

function Sheet({ title, days, skipPrep, list, out, onToggle, groupOf, breakEach, blank, perPage, edit }: {
  title: string; days: SheetDay[]; skipPrep: boolean; list: StudentFull[]; out: Set<string>; onToggle?: (id: string) => void
  groupOf: (s: StudentFull) => string; breakEach: boolean; blank: number; perPage: number
  edit?: { name: (di: number, v: string) => void; parts: (di: number, ps: string[]) => void }
}): JSX.Element {
  const partsOf = (d: SheetDay): string[] => (d.parts.length ? d.parts : [''])
  const nScore = days.reduce((a, d) => a + partsOf(d).length, 0)
  const cols = 4 + nScore + 3
  type Item = { k: 'g'; g: string; cont?: boolean } | { k: 's'; s: StudentFull; no: number } | { k: 'b'; i: number }
  const items: Item[] = []
  let no = 0
  list.forEach((st, i) => {
    const g = groupOf(st)
    if (g && (i === 0 || groupOf(list[i - 1]) !== g)) items.push({ k: 'g', g })
    items.push({ k: 's', s: st, no: out.has(st.id) ? 0 : ++no })
  })
  // 인쇄: 한 장에 perPage 줄씩 끊고, 같은 부가 다음 장으로 이어지면 그 장 맨 위에 '○부 (이어서)'
  const pages: Item[][] = []
  if (!perPage) pages.push(items)
  else {
    let cur: Item[] = [], g = ''
    const flush = (): void => { if (cur.length) pages.push(cur); cur = [] }
    for (const it of items) {
      if (it.k === 'g') {
        if ((breakEach && cur.some((x) => x.k === 's')) || cur.length >= perPage - 1) flush()   // 묶음 제목만 장 끝에 남지 않게
        g = it.g; cur.push(it); continue
      }
      if (cur.length >= perPage) { flush(); if (it.k === 's' && g) cur.push({ k: 'g', g, cont: true }) }
      cur.push(it)
    }
    flush()
  }
  // 빈 줄은 마지막 장 남는 자리에만 (빈 줄 때문에 새 장이 생기지 않게)
  {
    const last = pages[pages.length - 1] ?? (pages[0] = [])
    const room = perPage ? Math.max(0, perPage - last.length) : blank
    for (let i = 0; i < Math.min(blank, room); i++) last.push({ k: 'b', i })
  }
  const head = (pi: number): JSX.Element => (
    <div className="exam-head">
      <h2>{title} 채점표 <span>{days.map((d) => `${d.no}일차 ${d.name || ''} ${md(d.date)}`.replace(/\s+/g, ' ')).join(' · ')}</span></h2>
      <div className="exam-meta">
        <span>{no}명{skipPrep ? ' (입시반 자동 합격 제외)' : ''}{pages.length > 1 ? ` · ${pi + 1} / ${pages.length}쪽` : ''}</span>
        <span>심사위원 ______________ (서명)</span>
      </div>
    </div>
  )
  const scoreCells = (k: string): JSX.Element[] => days.flatMap((d) => partsOf(d).map((_, j) => <td key={`${k}-${d.no}-${j}`} className={j === 0 ? 'c-score day-start' : 'c-score'} />))
  const table = (rows: Item[]): JSX.Element => (
    <table className="exam-table">
      <thead>
        <tr>
          <th rowSpan={2} className="c-no">번호</th><th rowSpan={2} className="c-name">이름</th><th rowSpan={2} className="c-belt">학년</th><th rowSpan={2} className="c-belt">띠</th>
          {days.map((d) => (
            <th key={d.no} colSpan={partsOf(d).length} className="day-start day-h">
              {edit ? (
                <span className="exam-dh-edit">{d.no}일차 <input className="exam-hin" value={d.name} placeholder="종목" aria-label={`${d.no}일차 종목`} onChange={(e) => edit.name(d.no - 1, e.target.value)} />
                  <small>{md(d.date)}</small>
                  <button className="exam-hbtn" title="채점 칸 하나 더" onClick={() => edit.parts(d.no - 1, [...d.parts, ''])}>＋칸</button>
                </span>
              ) : <>{d.no}일차{d.name ? ` ${d.name}` : ''} <small>{md(d.date)}</small></>}
            </th>
          ))}
          <th rowSpan={2} className="c-score">총점</th><th rowSpan={2} className="c-pass">판정</th><th rowSpan={2} className="c-memo">비고</th>
        </tr>
        <tr>{days.flatMap((d) => partsOf(d).map((p, j) => (
          <th key={`${d.no}-${j}`} className={j === 0 ? 'c-score day-start part-h' : 'c-score part-h'}>
            {edit ? (
              <span className="exam-ph-edit">
                <input className="exam-hin" value={p} placeholder="채점 부분" aria-label={`${d.no}일차 ${j + 1}번째 채점 부분`} onChange={(e) => edit.parts(d.no - 1, d.parts.map((x, k) => (k === j ? e.target.value.replace(/[,，]/g, ' ') : x)))} />
                {d.parts.length > 1 && <button className="exam-hbtn x" title="이 칸 지우기" aria-label="이 칸 지우기" onClick={() => edit.parts(d.no - 1, d.parts.filter((_, k) => k !== j))}>✕</button>}
              </span>
            ) : p}
          </th>
        )))}</tr>
      </thead>
      <tbody>
        {rows.map((it) => {
          if (it.k === 'g') return <tr key={`g-${it.g}`} className="exam-group"><td colSpan={cols}>{it.g}{it.cont && <span className="exam-cont"> (이어서)</span>}</td></tr>
          if (it.k === 'b') return <tr key={`b${it.i}`} className="exam-blank"><td className="c-no" /><td className="c-name" /><td className="c-belt" /><td className="c-belt" />{scoreCells(`b${it.i}`)}<td className="c-score" /><td className="c-pass">합 · 불</td><td className="c-memo" /></tr>
          const st = it.s, x = out.has(st.id), b = normBelt(st.belt_rank)
          return (
            <tr key={st.id} className={x ? 'out' : ''}>
              <td className="c-no">{x ? '' : it.no}</td>
              <td className="c-name">{onToggle ? <button className="linkish" onClick={() => onToggle(st.id)} title={x ? '다시 넣기' : '이번 채점표에서 빼기'}>{st.name}</button> : st.name}</td>
              <td className="c-belt">{st.grade?.replace('-', '')}</td>
              <td className="c-belt"><i className="exam-dot" style={beltStyle(b)} />{b ?? ''}</td>
              {scoreCells(st.id)}
              <td className="c-score" /><td className="c-pass">합 · 불</td><td className="c-memo" />
            </tr>
          )
        })}
      </tbody>
    </table>
  )
  return <>{pages.map((pg, pi) => <section key={pi} className="exam-day-sheet">{head(pi)}{table(pg)}</section>)}</>
}
