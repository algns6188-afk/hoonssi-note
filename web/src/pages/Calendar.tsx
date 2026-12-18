import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase, errText, type Member, type Student, deleteRows } from '../supabase'
import { useKeep } from '../keep'
import type { StudentFull } from './StudentForm'
import { holidaysBetween, loadExtraHolidays } from '../holidays'

/* 일정표(달력): 한 달씩 보기 · ⭐ 중요 일정 · 아이들 생일 자동 표시 · 할 일 기한도 함께 */

interface Ev {
  id: string; org_id: string; owner: string | null; title: string; day: string; end_day: string | null
  at_time: string | null; memo: string; important: boolean; created_by: string | null; created_at: string
}
type Item =
  | { kind: 'event'; ev: Ev }
  | { kind: 'birthday'; name: string; age: number; sid: string }
  | { kind: 'todo'; title: string; mine: boolean }

const pad = (n: number): string => String(n).padStart(2, '0')
const kstToday = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
const ymd = (y: number, m: number, d: number): string => `${y}-${pad(m)}-${pad(d)}`
const addDays = (s: string, n: number): string => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const shiftMonth = (m: string, n: number): string => { const d = new Date(m + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7) }
const DOW = ['일', '월', '화', '수', '목', '금', '토']
const md = (s: string): string => `${Number(s.slice(5, 7))}/${Number(s.slice(8))}`
const hm = (t: string | null): string => (t ? t.slice(0, 5) : '')

export default function CalendarTab({ students, member }: { students: Student[]; member: Member }): JSX.Element {
  const today = kstToday()
  const [month, setMonth] = useKeep<string>('cal-month', today.slice(0, 7))
  const [sel, setSel] = useState<string>(today)
  const [events, setEvents] = useState<Ev[] | null>(null)
  const [todos, setTodos] = useState<{ title: string; due: string; owner: string | null }[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [holReady, setHolReady] = useState(0)
  useEffect(() => { loadExtraHolidays().then(() => setHolReady(1)) }, [])
  const [filter, setFilter] = useKeep<'all' | 'shared' | 'mine'>('cal-filter', 'all')   // 전체 / 도장 공통만 / 내 것만

  // 달력에 보이는 칸: 그 달 1일이 있는 주 일요일 ~ 6주
  const first = month + '-01'
  const start = addDays(first, -new Date(first + 'T00:00:00Z').getUTCDay())
  const cells = Array.from({ length: 42 }, (_, i) => addDays(start, i))
  const end = cells[41]

  const load = useCallback(async () => {
    const [e, t] = await Promise.all([
      supabase.from('dojang_events').select('*').gte('day', addDays(start, -62)).lte('day', end).order('day'),
      supabase.from('dojang_todos').select('title,due,owner').eq('kind', 'todo').eq('done', false).gte('due', start).lte('due', end)
    ])
    if (e.error) { setErr(/dojang_events/.test(e.error.message) ? 'v31' : errText(e.error)); return }
    setEvents((e.data as Ev[]) ?? [])
    setTodos(t.error ? [] : (t.data as { title: string; due: string; owner: string | null }[]) ?? [])
  }, [start, end])
  useEffect(() => {
    load()
    const ch = supabase.channel('cal-' + Math.random().toString(36).slice(2)).on('postgres_changes', { event: '*', schema: 'public', table: 'dojang_events' }, () => load()).subscribe()
    return () => void supabase.removeChannel(ch)
  }, [load])

  // 날짜별 항목 (⭐ 중요 → 시간 순 일정 → 생일 → 할 일 기한)
  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>()
    const push = (d: string, it: Item): void => { if (d >= start && d <= end) map.set(d, [...(map.get(d) ?? []), it]) }
    const show = (owner: string | null): boolean => filter === 'all' || (filter === 'shared' ? !owner : !!owner)
    for (const ev of (events ?? []).filter((e) => show(e.owner))) {
      const last = ev.end_day && ev.end_day > ev.day ? ev.end_day : ev.day
      for (let d = ev.day; d <= last && d <= end; d = addDays(d, 1)) push(d, { kind: 'event', ev })
    }
    for (const s of filter === 'mine' ? [] : students as StudentFull[]) {   // 생일은 도장 공통 정보
      if (!s.active || !s.birth) continue
      const [by, bm, bd] = s.birth.split('-').map(Number)
      for (const y of new Set([Number(start.slice(0, 4)), Number(end.slice(0, 4))])) {
        const d = ymd(y, bm, Math.min(bd, new Date(Date.UTC(y, bm, 0)).getUTCDate()))
        push(d, { kind: 'birthday', name: s.name, age: y - by, sid: s.id })
      }
    }
    for (const t of todos.filter((x) => show(x.owner))) push(t.due, { kind: 'todo', title: t.title, mine: !!t.owner })
    const rank = (it: Item): number => (it.kind === 'event' ? (it.ev.important ? 0 : 1) : it.kind === 'birthday' ? 2 : 3)
    for (const [d, list] of map) map.set(d, list.sort((a, b) => rank(a) - rank(b) || (a.kind === 'event' && b.kind === 'event' ? (a.ev.at_time ?? '99').localeCompare(b.ev.at_time ?? '99') : 0)))
    return map
  }, [events, students, todos, start, end, filter])

  const hols = useMemo(() => holidaysBetween(start, end), [start, end, holReady])   // 공휴일·대체공휴일

  if (err === 'v31') return <p className="notice">일정표는 Supabase에서 <b>schema-v31-calendar.sql</b> 을 실행한 뒤 쓸 수 있어요.</p>
  if (err) return <p className="error">{err}</p>

  const dayItems = byDay.get(sel) ?? []
  const upcoming = (events ?? []).filter((e) => (filter === 'all' || (filter === 'shared' ? !e.owner : !!e.owner)) && e.important && (e.end_day ?? e.day) >= today).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 5)
  const upd = async (ev: Ev, patch: Partial<Ev>): Promise<void> => {
    setEvents((xs) => xs?.map((x) => (x.id === ev.id ? { ...x, ...patch } : x)) ?? null)
    const { error } = await supabase.from('dojang_events').update(patch).eq('id', ev.id)
    if (error) { alert('실패: ' + errText(error)); load() }
  }
  const del = async (ev: Ev): Promise<void> => {
    if (!window.confirm(`"${ev.title}" 일정을 지울까요?`)) return
    setEvents((xs) => xs?.filter((x) => x.id !== ev.id) ?? null)
    const fail = await deleteRows(supabase.from('dojang_events').delete().eq('id', ev.id).select('id'))
    if (fail) { alert('일정을 지우지 못했어요: ' + fail); load() }
  }
  const label = (it: Item): string => it.kind === 'event' ? `${it.ev.important ? '⭐ ' : ''}${it.ev.at_time ? hm(it.ev.at_time) + ' ' : ''}${it.ev.title}`
    : it.kind === 'birthday' ? `🎂 ${it.name}` : `📋 ${it.title}`

  return (
    <div className="page calendar">
      <div className="pills">
        {([['all', '전체 (공통 + 내 것)'], ['shared', '🏫 도장 공통만'], ['mine', '🙋 내 것만']] as const).map(([k, l]) => (
          <button key={k} className={filter === k ? 'pill on' : 'pill'} onClick={() => setFilter(k)}>{l}</button>
        ))}
      </div>
      {upcoming.length > 0 && (
        <div className="cal-upcoming">
          <b>⭐ 다가오는 중요 일정</b>
          {upcoming.map((e) => (
            <button key={e.id} onClick={() => { setMonth(e.day.slice(0, 7)); setSel(e.day) }}>
              <span className="cal-up-date">{md(e.day)}{e.day === today ? ' 오늘' : ''}</span> {e.title}
            </button>
          ))}
        </div>
      )}

      <div className="cal-layout">
        <section className="card cal-month">
          <div className="cal-head">
            <button aria-label="이전" className="ghost" onClick={() => setMonth(shiftMonth(month, -1))}>◀</button>
            <b>{month.slice(0, 4)}년 {Number(month.slice(5))}월</b>
            <button aria-label="다음" className="ghost" onClick={() => setMonth(shiftMonth(month, 1))}>▶</button>
            {month !== today.slice(0, 7) && <button className="ghost small-btn" onClick={() => { setMonth(today.slice(0, 7)); setSel(today) }}>오늘</button>}
          </div>
          <div className="cal-grid">
            {DOW.map((d, i) => <div key={d} className={`cal-dow ${i === 0 ? 'sun' : i === 6 ? 'sat' : ''}`}>{d}</div>)}
            {cells.map((d, i) => {
              const items = byDay.get(d) ?? []
              const out = d.slice(0, 7) !== month
              const hol = hols.get(d)
              return (
                <button key={d} className={`cal-cell ${out ? 'out' : ''} ${hol ? 'hol' : ''} ${d === today ? 'today' : ''} ${d === sel ? 'sel' : ''} ${i % 7 === 0 ? 'sun' : i % 7 === 6 ? 'sat' : ''}`}
                  onClick={() => { setSel(d); setAdding(false); setEditing(null); if (out) setMonth(d.slice(0, 7)) }}>
                  <span className="cal-num">{Number(d.slice(8))}</span>
                  {hol && <span className="cal-hol" title={hol.join(', ')}>{hol[0].startsWith('대체공휴일') ? '대체휴일' : hol[0]}</span>}
                  {items.slice(0, 3).map((it, k) => (
                    <span key={k} className={`cal-chip ${it.kind} ${it.kind === 'event' && it.ev.important ? 'imp' : ''} ${it.kind === 'event' && it.ev.owner ? 'mine' : ''}`}>{label(it)}</span>
                  ))}
                  {items.length > 3 && <span className="cal-more">+{items.length - 3}</span>}
                </button>
              )
            })}
          </div>
          <div className="cal-legend muted tiny">
            <span><i className="lg hol" />공휴일</span><span><i className="lg imp" />⭐ 중요</span><span><i className="lg event" />공통 일정</span><span><i className="lg mine" />나만</span>
            <span><i className="lg birthday" />🎂 생일</span><span><i className="lg todo" />📋 할 일 기한</span>
          </div>
        </section>

        <section className="card cal-day">
          <div className="row">
            <h3 className="grow">{Number(sel.slice(5, 7))}월 {Number(sel.slice(8))}일 ({DOW[new Date(sel + 'T00:00:00Z').getUTCDay()]}){sel === today ? ' · 오늘' : ''}</h3>
            {!adding && <button className="primary" onClick={() => { setAdding(true); setEditing(null) }}>+ 일정 추가</button>}
          </div>
          {adding && (
            <EventForm me={member.user_id} init={{ day: sel }} onCancel={() => setAdding(false)}
              onSave={async (v) => {
                const { error } = await supabase.from('dojang_events').insert({ org_id: member.org_id, ...v })
                if (error) return alert(/dojang_events/.test(error.message) ? 'Supabase에서 schema-v31-calendar.sql 을 먼저 실행해 주세요.' : '저장 실패: ' + errText(error))
                setAdding(false); await load()
              }} />
          )}
          {hols.get(sel) && <div className="cal-hol-row">🇰🇷 {hols.get(sel)!.join(' · ')} <span className="muted tiny">(공휴일)</span></div>}
          {dayItems.length === 0 && !adding && <p className="muted small">이날은 일정이 없어요.</p>}
          <ul className="cal-list">
            {dayItems.map((it, k) => it.kind === 'event' ? (
              editing === it.ev.id ? (
                <li key={k} className="editing">
                  <EventForm me={member.user_id} init={it.ev} onCancel={() => setEditing(null)}
                    onSave={async (v) => { await upd(it.ev, v); setEditing(null) }} />
                </li>
              ) : (
                <li key={k} className={it.ev.important ? 'imp' : ''}>
                  <button className={`star ${it.ev.important ? 'on' : ''}`} title={it.ev.important ? '중요 표시 끄기' : '중요 표시'} onClick={() => upd(it.ev, { important: !it.ev.important })}>{it.ev.important ? '★' : '☆'}</button>
                  <div className="grow">
                    <b onClick={() => setEditing(it.ev.id)}>{it.ev.title}</b>
                    <div className="todo-meta">
                      {it.ev.owner ? <span className="chip todo-mine">🙋 나만</span> : <span className="chip todo-shared">🏫 공통</span>}
                      <span className="muted tiny">{it.ev.at_time ? hm(it.ev.at_time) : '하루 종일'}{it.ev.end_day && it.ev.end_day > it.ev.day ? ` · ${md(it.ev.day)}~${md(it.ev.end_day)}` : ''}</span>
                    </div>
                    {it.ev.memo && <div className="memo-body small">{it.ev.memo}</div>}
                  </div>
                  <div className="todo-actions">
                    <button className="act-btn" onClick={() => setEditing(it.ev.id)}>✏️ 수정</button>
                    <button className="act-btn danger" onClick={() => del(it.ev)}>🗑 삭제</button>
                  </div>
                </li>
              )
            ) : it.kind === 'birthday' ? (
              <li key={k} className="bday"><span className="cal-ico">🎂</span><div className="grow"><b>{it.name}</b> 생일 <span className="muted small">({it.age}번째 생일)</span></div></li>
            ) : (
              <li key={k} className="todo"><span className="cal-ico">📋</span><div className="grow">{it.title} <span className="muted small">· 할 일 기한{it.mine ? ' (나만)' : ''}</span></div></li>
            ))}
          </ul>
          <p className="muted tiny">🇰🇷 공휴일·대체공휴일은 자동으로 표시되고, 임시공휴일·선거일도 서버가 매일 확인해 채워요. 🎂 생일은 학생 정보의 생년월일로 자동 표시돼요. 📋 할 일은 기한이 있는 것만 보여요.</p>
        </section>
      </div>
    </div>
  )
}

/* ---------------- 일정 추가·수정 ---------------- */

function EventForm({ me, init, onSave, onCancel }: {
  me: string; init: Partial<Ev> & { day: string }; onSave(v: Partial<Ev>): Promise<void>; onCancel(): void
}): JSX.Element {
  const [title, setTitle] = useState(init.title ?? '')
  const [day, setDay] = useState(init.day)
  const [multi, setMulti] = useState(!!init.end_day && init.end_day > init.day)
  const [endDay, setEndDay] = useState(init.end_day ?? init.day)
  const [time, setTime] = useState(init.at_time ? init.at_time.slice(0, 5) : '')
  const [memo, setMemo] = useState(init.memo ?? '')
  const [important, setImportant] = useState(!!init.important)
  const [mine, setMine] = useState(!!init.owner)
  const [busy, setBusy] = useState(false)
  const canScope = !init.owner || init.owner === me
  const save = async (): Promise<void> => {
    if (!title.trim() || !day) return
    setBusy(true)
    await onSave({
      title: title.trim(), day, end_day: multi && endDay > day ? endDay : null, at_time: time || null, memo: memo.trim(), important,
      ...(canScope ? { owner: mine ? me : null } : {})
    })
    setBusy(false)
  }
  return (
    <div className="edit-form ev-form">
      <label>일정<input autoFocus value={title} placeholder="예: 승급심사, 학부모 상담" onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="row wrap">
        <label className="grow">날짜<input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /></label>
        <label className="grow">시간 <span className="muted tiny">(없으면 하루 종일)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      </div>
      <label className="check"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> 여러 날 일정</label>
      {multi && <label>끝나는 날<input type="date" value={endDay} min={day} onChange={(e) => setEndDay(e.target.value)} /></label>}
      <label>메모 <span className="muted tiny">(선택)</span><textarea rows={2} value={memo} onChange={(e) => setMemo(e.target.value)} /></label>
      <button className={`imp-toggle ${important ? 'on' : ''}`} onClick={() => setImportant(!important)}>{important ? '★ 중요 일정' : '☆ 중요 표시하기'}</button>
      {canScope && (
        <div className="seg">
          <button className={!mine ? 'on' : ''} onClick={() => setMine(false)}>🏫 도장 공통</button>
          <button className={mine ? 'on' : ''} onClick={() => setMine(true)}>🙋 나만 보기</button>
        </div>
      )}
      <div className="row">
        <button className="primary grow" disabled={busy || !title.trim()} onClick={save}>{busy ? '저장 중…' : '💾 저장'}</button>
        <button className="ghost" onClick={onCancel}>취소</button>
      </div>
    </div>
  )
}
