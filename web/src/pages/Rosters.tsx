/* 명단: 특강·체험학습 같은 행사마다 아이 명단 모으기
 * - 명단 종류(특강, 체험학습 …)는 도장에서 직접 추가
 * - 이름은 직접 넣거나, 네이버 밴드 댓글 캡처를 올리면 AI가 아이를 찾아 줌 (넣기 전에 확인) */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, errText, type Member, type Student } from '../supabase'
import { useKeep } from '../keep'
import { shotsOf } from '../shots'
import type { StudentFull } from './StudentForm'

interface Kind { id: string; name: string; emoji: string; sort: number }
interface Roster { id: string; kind_id: string | null; title: string; day: string | null; memo: string; check_label: string; closed: boolean; created_at: string }
interface Entry { id: string; roster_id: string; student_id: string | null; name: string; note: string; checked: boolean; source: string; created_at: string }
interface AiKid { written: string; students: { id: string; name: string }[] }
interface AiComment { writer: string; text: string; intent: 'join' | 'cancel' | 'other'; kids: AiKid[] }

const SUGGEST: [string, string][] = [['🎓', '특강'], ['🚌', '체험학습'], ['⛺', '캠프'], ['🏆', '대회'], ['🥋', '승급심사'], ['🎉', '행사']]
const EMOJIS = ['📋', '🎓', '🚌', '⛺', '🏆', '🥋', '🎉', '🏊', '🎨', '⚽', '🎄', '📸']
const kstToday = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
const md = (d: string | null): string => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}(${'일월화수목금토'[new Date(d + 'T00:00:00Z').getUTCDay()]})` : '')
const norm = (s: string): string => s.replace(/\s/g, '')

export default function Rosters({ students, member }: { students: Student[]; member: Member }): JSX.Element {
  const [kinds, setKinds] = useState<Kind[] | null>(null)
  const [rosters, setRosters] = useState<Roster[]>([])
  const [counts, setCounts] = useState<Record<string, { n: number; c: number }>>({})
  const [missing, setMissing] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [kindF, setKindF] = useKeep<string>('roster-kind', 'all')
  const [openId, setOpenId] = useKeep<string | null>('roster-open', null)
  const [manage, setManage] = useState(false)
  const [making, setMaking] = useState(false)

  const load = useCallback(async () => {
    const [k, r, e] = await Promise.all([
      supabase.from('event_roster_kinds').select('*').order('sort').order('created_at'),
      supabase.from('event_rosters').select('*').order('created_at', { ascending: false }),
      supabase.from('event_roster_entries').select('roster_id,checked')
    ])
    const bad = k.error ?? r.error ?? e.error
    if (bad) {
      if (/event_roster|PGRST205|42P01|schema cache|does not exist/i.test(`${bad.code} ${bad.message}`)) setMissing(true)
      else setErr(errText(bad))
      setKinds([]); return
    }
    setMissing(false)
    if (!(k.data ?? []).length) setManage(true)   // 처음: 종류부터 만들게 열어 둠
    setKinds((k.data ?? []) as Kind[]); setRosters((r.data ?? []) as Roster[])
    const c: Record<string, { n: number; c: number }> = {}
    for (const x of (e.data ?? []) as { roster_id: string; checked: boolean }[]) { const v = (c[x.roster_id] ??= { n: 0, c: 0 }); v.n++; if (x.checked) v.c++ }
    setCounts(c)
  }, [])
  useEffect(() => { load() }, [load])

  const kindOf = (id: string | null): Kind | undefined => kinds?.find((k) => k.id === id)
  const open = rosters.find((r) => r.id === openId) ?? null

  async function addKind(name: string, emoji: string): Promise<Kind | null> {
    const n = name.trim(); if (!n) return null
    if (kinds?.some((k) => k.name === n)) return kinds.find((k) => k.name === n)!
    const { data, error } = await supabase.from('event_roster_kinds').insert({ org_id: member.org_id, name: n, emoji, sort: (kinds?.length ?? 0) + 1 }).select().single()
    if (error) { setErr(errText(error)); return null }
    setKinds((ks) => [...(ks ?? []), data as Kind]); return data as Kind
  }

  if (!kinds) return <div className="card"><p className="muted">불러오는 중…</p></div>
  if (missing) {
    return (
      <div className="card">
        <h3 style={{ marginTop: 0 }}>📋 명단</h3>
        <p className="error small">명단을 저장할 칸이 서버에 아직 없어요. 원장님이 SQL(v37)을 한 번 실행하면 바로 쓸 수 있어요.</p>
      </div>
    )
  }
  if (open) return <RosterView roster={open} kinds={kinds} students={students} member={member} onBack={() => { setOpenId(null); load() }} onChanged={(r) => setRosters((rs) => rs.map((x) => (x.id === r.id ? r : x)))} onDeleted={() => { setOpenId(null); load() }} />

  const shown = rosters.filter((r) => kindF === 'all' || r.kind_id === kindF)
  return (
    <div className="roster">
      {err && <p className="error small">{err}</p>}
      <div className="roster-kinds">
        <button className={kindF === 'all' ? 'pill on' : 'pill'} onClick={() => setKindF('all')}>전체 {rosters.length}</button>
        {kinds.map((k) => <button key={k.id} className={kindF === k.id ? 'pill on' : 'pill'} onClick={() => setKindF(k.id)}>{k.emoji} {k.name} {rosters.filter((r) => r.kind_id === k.id).length}</button>)}
        <button className="pill" onClick={() => setManage((v) => !v)}>{manage ? '닫기' : '⚙ 종류 관리'}</button>
      </div>
      {(manage || !kinds.length) && <KindManager kinds={kinds} onAdd={addKind} onChange={setKinds} setErr={setErr} first={!kinds.length} />}

      <div className="card">
        {making ? (
          <NewRoster kinds={kinds} defKind={kindF !== 'all' ? kindF : kinds[0]?.id ?? null} onAddKind={addKind} onCancel={() => setMaking(false)}
            onCreate={async (row) => {
              const { data, error } = await supabase.from('event_rosters').insert({ ...row, org_id: member.org_id }).select().single()
              if (error) { setErr(errText(error)); return }
              setRosters((rs) => [data as Roster, ...rs]); setMaking(false); setOpenId((data as Roster).id)
            }} />
        ) : <button className="primary" onClick={() => setMaking(true)}>＋ 새 명단 만들기</button>}
      </div>

      {shown.length > 0 ? (
        <ul className="roster-list">
          {shown.map((r) => {
            const k = kindOf(r.kind_id), c = counts[r.id]
            return (
              <li key={r.id}>
                <button className={r.closed ? 'roster-item closed' : 'roster-item'} onClick={() => setOpenId(r.id)}>
                  <span className="roster-emoji">{k?.emoji ?? '📋'}</span>
                  <span className="grow">
                    <b>{r.title}</b>
                    <span className="muted tiny">{[k?.name, md(r.day), r.closed ? '마감' : ''].filter(Boolean).join(' · ')}</span>
                  </span>
                  <span className="roster-count"><b>{c?.n ?? 0}</b>명{c?.c ? <span className="muted tiny"> · {r.check_label} {c.c}</span> : null}</span>
                </button>
              </li>
            )
          })}
        </ul>
      ) : <p className="muted small" style={{ padding: '0 4px' }}>{rosters.length ? '이 종류의 명단이 없어요.' : '아직 명단이 없어요. 위에서 새 명단을 만들어 보세요.'}</p>}
    </div>
  )
}

function KindManager({ kinds, onAdd, onChange, setErr, first }: { kinds: Kind[]; onAdd: (n: string, e: string) => Promise<Kind | null>; onChange: (k: Kind[]) => void; setErr: (s: string | null) => void; first: boolean }): JSX.Element {
  const [name, setName] = useState('')
  const [emoji, setEmoji] = useState('📋')
  const save = async (k: Kind, p: Partial<Kind>): Promise<void> => {
    const { error } = await supabase.from('event_roster_kinds').update(p).eq('id', k.id)
    if (error) setErr(errText(error)); else onChange(kinds.map((x) => (x.id === k.id ? { ...x, ...p } : x)))
  }
  const del = async (k: Kind): Promise<void> => {
    if (!confirm(`'${k.name}' 종류를 지울까요? 이 종류의 명단은 지워지지 않고 '종류 없음'이 돼요.`)) return
    const { error } = await supabase.from('event_roster_kinds').delete().eq('id', k.id)
    if (error) setErr(errText(error)); else onChange(kinds.filter((x) => x.id !== k.id))
  }
  return (
    <div className="card roster-kindman">
      <b>{first ? '어떤 명단을 모으세요? 종류를 먼저 만들어 주세요' : '명단 종류'}</b>
      <div className="roster-suggest">
        {SUGGEST.filter(([, n]) => !kinds.some((k) => k.name === n)).map(([e, n]) => <button key={n} className="chip-btn" onClick={() => onAdd(n, e)}>＋ {e} {n}</button>)}
      </div>
      {kinds.map((k) => (
        <div key={k.id} className="row" style={{ alignItems: 'center' }}>
          <select value={k.emoji} onChange={(e) => save(k, { emoji: e.target.value })} aria-label="아이콘" className="roster-emo">{EMOJIS.map((x) => <option key={x}>{x}</option>)}</select>
          <input className="grow" defaultValue={k.name} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== k.name) save(k, { name: v }) }} aria-label="종류 이름" />
          <button className="small-btn danger" onClick={() => del(k)}>지우기</button>
        </div>
      ))}
      <div className="row" style={{ alignItems: 'center' }}>
        <select value={emoji} onChange={(e) => setEmoji(e.target.value)} aria-label="아이콘" className="roster-emo">{EMOJIS.map((x) => <option key={x}>{x}</option>)}</select>
        <input className="grow" value={name} placeholder="새 종류 이름 (예: 수영 캠프)" onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); onAdd(name, emoji).then((k) => { if (k) setName('') }) } }} />
        <button className="small-btn" disabled={!name.trim()} onClick={() => onAdd(name, emoji).then((k) => { if (k) setName('') })}>＋ 추가</button>
      </div>
    </div>
  )
}

function NewRoster({ kinds, defKind, onAddKind, onCancel, onCreate }: {
  kinds: Kind[]; defKind: string | null; onAddKind: (n: string, e: string) => Promise<Kind | null>; onCancel: () => void
  onCreate: (r: { kind_id: string | null; title: string; day: string | null; check_label: string }) => Promise<void>
}): JSX.Element {
  const [kind, setKind] = useState<string | null>(defKind)
  const [title, setTitle] = useState('')
  const [day, setDay] = useState('')
  const [label, setLabel] = useState('확인')
  const [busy, setBusy] = useState(false)
  const k = kinds.find((x) => x.id === kind)
  return (
    <div className="form roster-new">
      <b>새 명단</b>
      <div className="roster-suggest">
        {kinds.map((x) => <button key={x.id} className={kind === x.id ? 'pill on' : 'pill'} onClick={() => setKind(x.id)}>{x.emoji} {x.name}</button>)}
        <button className="pill" onClick={async () => { const n = prompt('새 종류 이름 (예: 수영 캠프)'); if (n) { const nk = await onAddKind(n, '📋'); if (nk) setKind(nk.id) } }}>＋ 종류</button>
      </div>
      <label>명단 이름 <input value={title} placeholder={k ? `예: 겨울방학 ${k.name}` : '예: 겨울방학 특강'} onChange={(e) => setTitle(e.target.value)} autoFocus /></label>
      <div className="grid2">
        <label>날짜 (없어도 됨) <input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></label>
        <label>체크 칸 이름 <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="확인 · 입금 · 참석" list="roster-labels" /></label>
      </div>
      <datalist id="roster-labels"><option value="확인" /><option value="입금" /><option value="참석" /><option value="동의서" /></datalist>
      <div className="row">
        <button className="primary" disabled={busy || !(title.trim() || k)} onClick={async () => { setBusy(true); await onCreate({ kind_id: kind, title: title.trim() || `${k?.name ?? '명단'} ${day ? md(day) : md(kstToday())}`, day: day || null, check_label: label.trim() || '확인' }); setBusy(false) }}>만들기</button>
        <button className="ghost" onClick={onCancel}>취소</button>
      </div>
    </div>
  )
}

/* ---------------- 명단 하나 ---------------- */

function RosterView({ roster, kinds, students, member, onBack, onChanged, onDeleted }: {
  roster: Roster; kinds: Kind[]; students: Student[]; member: Member
  onBack: () => void; onChanged: (r: Roster) => void; onDeleted: () => void
}): JSX.Element {
  const [entries, setEntries] = useState<Entry[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [sort, setSort] = useKeep<'added' | 'name' | 'session'>('roster-sort', 'added')
  const [edit, setEdit] = useState(false)
  const [ai, setAi] = useState<AiComment[] | null>(null)
  const [aiBusy, setAiBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const sf = useMemo(() => new Map((students as StudentFull[]).map((s) => [s.id, s])), [students])
  const active = useMemo(() => (students as StudentFull[]).filter((s) => s.active), [students])

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('event_roster_entries').select('*').eq('roster_id', roster.id).order('created_at')
    if (error) setErr(errText(error)); else setEntries((data ?? []) as Entry[])
  }, [roster.id])
  useEffect(() => {
    load()
    const ch = supabase.channel(`roster-${roster.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'event_roster_entries', filter: `roster_id=eq.${roster.id}` }, () => load()).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [load, roster.id])

  const has = (sid: string | null, name: string): boolean => !!entries?.some((e) => (sid ? e.student_id === sid : !e.student_id && norm(e.name) === norm(name)))
  const info = (sid: string | null): string => { const s = sid ? sf.get(sid) : undefined; return s ? [s.grade, s.session_no ? `${s.session_no}부` : ''].filter(Boolean).join(' · ') : '' }

  async function addMany(items: { student_id: string | null; name: string; source: string; note?: string }[]): Promise<number> {
    const fresh = items.filter((x, i) => x.name.trim() && !has(x.student_id, x.name) && items.findIndex((y) => (x.student_id ? y.student_id === x.student_id : norm(y.name) === norm(x.name))) === i)
    if (!fresh.length) return 0
    const { data, error } = await supabase.from('event_roster_entries').insert(fresh.map((x) => ({ org_id: member.org_id, roster_id: roster.id, student_id: x.student_id, name: x.name.trim(), source: x.source, note: x.note ?? '' }))).select()
    if (error) { setErr(errText(error)); return 0 }
    setEntries((es) => [...(es ?? []), ...((data ?? []) as Entry[])].filter((e, i, a) => a.findIndex((y) => y.id === e.id) === i))
    return fresh.length
  }
  /** 직접 넣기: 학생 이름이면 학생과 연결 (같은 이름이 여럿이면 물어봄) */
  async function addTyped(text: string): Promise<void> {
    const parts = text.split(/[\n,，、·]+|\s{2,}/).flatMap((p) => (/^[가-힣]{2,4}(\s+[가-힣]{2,4})+$/.test(p.trim()) ? p.trim().split(/\s+/) : [p])).map((p) => p.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean)
    const items: { student_id: string | null; name: string; source: string }[] = []
    for (const p of parts) {
      const same = active.filter((s) => norm(s.name) === norm(p))
      if (same.length === 1) items.push({ student_id: same[0].id, name: same[0].name, source: 'manual' })
      else if (same.length > 1) {
        const pick = prompt(`'${p}' 학생이 ${same.length}명이에요. 번호를 골라 주세요.\n${same.map((s, i) => `${i + 1}. ${s.name} (${info(s.id) || '정보 없음'})`).join('\n')}`, '1')
        const s = same[Number(pick) - 1]; if (s) items.push({ student_id: s.id, name: s.name, source: 'manual' })
      } else items.push({ student_id: null, name: p, source: 'manual' })
    }
    const n = await addMany(items)
    if (items.length && !n) setErr('이미 명단에 있어요.'); else setErr(null)
  }

  async function readShots(files: File[]): Promise<void> {
    if (!files.length) return
    setAiBusy('📷 캡처를 읽는 중… (20초~1분)'); setErr(null); setAi(null)
    try {
      const images = await shotsOf(files)
      const { data, error } = await supabase.functions.invoke('assistant', { body: { action: 'roster_photo', images, title: roster.title } })
      let e2 = (data as { error?: string } | null)?.error
      if (error) { const ctx = (error as { context?: Response }).context; const j = ctx ? await ctx.json().catch(() => null) : null; e2 = j?.error ?? errText(error) }
      if (e2) throw new Error(e2 === 'no_api_key' ? 'AI 키가 아직 없어요 (Supabase 비밀값 ANTHROPIC_API_KEY 또는 OPENAI_API_KEY)' : e2 === 'too_big' ? '캡처가 너무 많아요. 나눠서 올려 주세요.' : /action|empty/.test(e2) ? 'AI 비서 서버 함수를 새로 배포해야 해요 (밴드 캡처 읽기가 추가됨).' : e2)
      const cs = (data as { comments: AiComment[] }).comments ?? []
      if (!cs.length) throw new Error('캡처에서 댓글을 못 찾았어요. 댓글이 보이게 캡처해 주세요.')
      setAi(cs)
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)) }
    setAiBusy(null)
  }

  const patch = async (e: Entry, p: Partial<Entry>): Promise<void> => {
    setEntries((es) => es?.map((x) => (x.id === e.id ? { ...x, ...p } : x)) ?? es)
    const { error } = await supabase.from('event_roster_entries').update(p).eq('id', e.id)
    if (error) { setErr(errText(error)); load() }
  }
  const remove = async (e: Entry): Promise<void> => {
    setEntries((es) => es?.filter((x) => x.id !== e.id) ?? es)
    const { error } = await supabase.from('event_roster_entries').delete().eq('id', e.id)
    if (error) { setErr(errText(error)); load() }
  }
  const saveRoster = async (p: Partial<Roster>): Promise<void> => {
    onChanged({ ...roster, ...p })
    const { error } = await supabase.from('event_rosters').update(p).eq('id', roster.id)
    if (error) setErr(errText(error))
  }

  const list = useMemo(() => {
    const l = [...(entries ?? [])].filter((e) => !q.trim() || e.name.includes(q.trim()))
    if (sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
    if (sort === 'session') l.sort((a, b) => ((a.student_id && sf.get(a.student_id)?.session_no) || 99) - ((b.student_id && sf.get(b.student_id)?.session_no) || 99) || a.name.localeCompare(b.name, 'ko'))
    return l
  }, [entries, q, sort, sf])
  const nChecked = entries?.filter((e) => e.checked).length ?? 0
  const k = kinds.find((x) => x.id === roster.kind_id)

  const copyText = async (): Promise<void> => {
    const head = `${k?.emoji ?? '📋'} ${roster.title}${roster.day ? ` (${md(roster.day)})` : ''} — ${entries?.length ?? 0}명`
    const body = list.map((e, i) => `${i + 1}. ${e.name}${e.note ? ` (${e.note})` : ''}`).join('\n')
    try { await navigator.clipboard.writeText(`${head}\n${body}`); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { prompt('아래 내용을 복사하세요', `${head}\n${body}`) }
  }

  return (
    <div className="roster">
      <div className="card roster-head">
        <button className="ghost small-btn" style={{ justifySelf: 'start', padding: '4px 0' }} onClick={onBack}>‹ 명단 목록</button>
        {edit ? (
          <div className="form">
            <label>명단 이름 <input defaultValue={roster.title} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== roster.title) saveRoster({ title: v }) }} /></label>
            <div className="roster-suggest">{kinds.map((x) => <button key={x.id} className={roster.kind_id === x.id ? 'pill on' : 'pill'} onClick={() => saveRoster({ kind_id: x.id })}>{x.emoji} {x.name}</button>)}</div>
            <div className="grid2">
              <label>날짜 <input type="date" value={roster.day ?? ''} onChange={(e) => saveRoster({ day: e.target.value || null })} /></label>
              <label>체크 칸 이름 <input defaultValue={roster.check_label} list="roster-labels" onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== roster.check_label) saveRoster({ check_label: v }) }} /></label>
            </div>
            <datalist id="roster-labels"><option value="확인" /><option value="입금" /><option value="참석" /><option value="동의서" /></datalist>
            <label>메모 <textarea rows={2} defaultValue={roster.memo} placeholder="장소, 준비물, 참가비 등" onBlur={(e) => { if (e.target.value !== roster.memo) saveRoster({ memo: e.target.value }) }} /></label>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <button className="primary" onClick={() => setEdit(false)}>완료</button>
              <button onClick={() => saveRoster({ closed: !roster.closed })}>{roster.closed ? '마감 풀기' : '🔒 마감하기'}</button>
              <button className="danger" onClick={async () => { if (!confirm(`'${roster.title}' 명단을 통째로 지울까요? 되돌릴 수 없어요.`)) return; const { error } = await supabase.from('event_rosters').delete().eq('id', roster.id); if (error) setErr(errText(error)); else onDeleted() }}>명단 지우기</button>
            </div>
          </div>
        ) : (
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <div className="grow">
              <h3 style={{ margin: 0 }}>{k?.emoji ?? '📋'} {roster.title} {roster.closed && <span className="chip">마감</span>}</h3>
              <p className="muted small" style={{ margin: '2px 0 0' }}>{[k?.name, md(roster.day)].filter(Boolean).join(' · ')}</p>
              {roster.memo && <p className="small" style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{roster.memo}</p>}
            </div>
            <button className="small-btn" onClick={() => setEdit(true)}>✏️ 고치기</button>
          </div>
        )}
        <div className="roster-stats">
          <span><b>{entries?.length ?? 0}</b>명</span>
          <span>{roster.check_label} <b>{nChecked}</b></span>
          <span className="muted">안 됨 {(entries?.length ?? 0) - nChecked}</span>
          <button className="small-btn" onClick={copyText} disabled={!entries?.length}>{copied ? '✓ 복사됨' : '📋 명단 복사'}</button>
        </div>
      </div>

      {err && <p className="error small">{err}</p>}

      <div className="card roster-add">
        <AddBox active={active} info={info} onAdd={addTyped} disabled={roster.closed} />
        <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="primary" disabled={!!aiBusy || roster.closed} onClick={() => fileRef.current?.click()}>📷 밴드 댓글 캡처로 넣기</button>
          <span className="muted tiny roster-hint">댓글 캡처 여러 장을 한 번에 골라도 돼요. AI가 아이를 찾아 주면 확인하고 넣어요.</span>
          <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; void readShots(fs) }} />
        </div>
        {aiBusy && <p className="muted small" style={{ margin: 0 }}>{aiBusy}</p>}
      </div>

      {ai && <AiReview comments={ai} active={active} info={info} has={has} entries={entries ?? []}
        onClose={() => setAi(null)}
        onApply={async (add, del) => {
          const n = await addMany(add.map((x) => ({ ...x, source: 'photo' })))
          for (const e of del) await remove(e)
          setAi(null)
          setErr(null)
          if (n || del.length) setAiBusy(null)
        }} />}

      <div className="card">
        <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <input className="grow" value={q} placeholder="🔍 명단에서 찾기" onChange={(e) => setQ(e.target.value)} style={{ minWidth: 0 }} />
          <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="정렬">
            <option value="added">넣은 순</option><option value="name">이름순</option><option value="session">부별</option>
          </select>
        </div>
        {!entries ? <p className="muted">불러오는 중…</p> : !list.length ? <p className="muted small">{entries.length ? '찾는 이름이 없어요.' : '아직 아무도 없어요. 위에서 이름을 넣거나 밴드 캡처를 올려 주세요.'}</p> : (
          <ul className="roster-entries">
            {list.map((e, i) => (
              <li key={e.id} className={e.checked ? 'on' : ''}>
                <span className="roster-no">{i + 1}</span>
                <label className="roster-check" title={roster.check_label}>
                  <input type="checkbox" checked={e.checked} onChange={() => patch(e, { checked: !e.checked })} />
                  <span>{roster.check_label}</span>
                </label>
                <span className="grow roster-name">
                  <b>{e.name}</b>{e.source === 'photo' && <span title="밴드 캡처로 넣음"> 📷</span>}
                  <span className="muted tiny">{e.student_id ? info(e.student_id) : '학생 명단에 없는 이름'}</span>
                  <input className="roster-note" defaultValue={e.note} placeholder="메모 (예: 형제, 픽업)" onBlur={(ev) => { if (ev.target.value !== e.note) patch(e, { note: ev.target.value }) }} />
                </span>
                <button className="small-btn danger" aria-label={`${e.name} 빼기`} onClick={() => { if (confirm(`${e.name} 을(를) 명단에서 뺄까요?`)) remove(e) }}>✕</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** 이름 직접 넣기: 학생 이름 자동완성, 여러 명은 쉼표·줄바꿈 (붙여넣기 가능) */
function AddBox({ active, info, onAdd, disabled }: { active: StudentFull[]; info: (sid: string | null) => string; onAdd: (t: string) => Promise<void>; disabled: boolean }): JSX.Element {
  const [t, setT] = useState('')
  const [busy, setBusy] = useState(false)
  const go = async (): Promise<void> => { if (!t.trim()) return; setBusy(true); await onAdd(t); setT(''); setBusy(false) }
  const hits = t.trim().length >= 1 && !/[\n,]/.test(t) ? active.filter((s) => s.name.includes(t.trim())).slice(0, 6) : []
  return (
    <div className="roster-addbox">
      <div className="row">
        <input className="grow" value={t} disabled={disabled} placeholder={disabled ? '마감된 명단이에요' : '이름 넣기 (여러 명은 쉼표로, 붙여넣기도 돼요)'} aria-label="이름 넣기"
          onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void go() } }}
          onPaste={(e) => { const v = e.clipboardData.getData('text'); if (/\n/.test(v)) { e.preventDefault(); setT((x) => (x ? `${x}, ` : '') + v.split(/\n+/).map((s) => s.trim()).filter(Boolean).join(', ')) } }} />
        <button className="small-btn" disabled={busy || !t.trim()} onClick={() => void go()}>넣기</button>
      </div>
      {hits.length > 0 && (
        <div className="roster-hits">
          {hits.map((s) => <button key={s.id} className="chip-btn" onClick={() => { setT(''); void onAdd(s.name) }}>{s.name} <span className="muted tiny">{info(s.id)}</span></button>)}
        </div>
      )}
    </div>
  )
}

/** AI가 찾은 결과 확인: 고른 아이만 넣고, 취소 댓글은 명단에서 빼기 */
function AiReview({ comments, active, info, has, entries, onApply, onClose }: {
  comments: AiComment[]; active: StudentFull[]; info: (sid: string | null) => string; has: (sid: string | null, name: string) => boolean; entries: Entry[]
  onApply: (add: { student_id: string | null; name: string; note?: string }[], del: Entry[]) => Promise<void>; onClose: () => void
}): JSX.Element {
  // 아이마다: 고른 학생 id ('' = 명단에 없는 이름 그대로), 넣을지
  type Pick = { key: string; ci: number; written: string; options: { id: string; name: string }[]; sel: string; on: boolean; intent: AiComment['intent'] }
  const [picks, setPicks] = useState<Pick[]>(() => comments.flatMap((c, ci) => c.kids.map((kd, ki) => {
    const opts = kd.students.filter((s) => active.some((a) => a.id === s.id))
    const sel = opts.length === 1 ? opts[0].id : opts.length > 1 ? opts[0].id : ''
    const name = sel ? opts.find((o) => o.id === sel)!.name : kd.written
    return { key: `${ci}-${ki}`, ci, written: kd.written, options: opts, sel, intent: c.intent, on: c.intent === 'join' ? !has(sel || null, name) && !!(sel || kd.written) : c.intent === 'cancel' ? has(sel || null, name) : false }
  })))
  const [busy, setBusy] = useState(false)
  const set = (key: string, p: Partial<Pick>): void => setPicks((ps) => ps.map((x) => (x.key === key ? { ...x, ...p } : x)))
  const nameOf = (p: Pick): string => (p.sel ? p.options.find((o) => o.id === p.sel)?.name ?? p.written : p.written)
  const entryOf = (p: Pick): Entry | undefined => entries.find((e) => (p.sel ? e.student_id === p.sel : !e.student_id && norm(e.name) === norm(p.written)))
  const adds = picks.filter((p) => p.on && p.intent !== 'cancel' && !has(p.sel || null, nameOf(p)))
  const dels = picks.filter((p) => p.on && p.intent === 'cancel').map(entryOf).filter((e): e is Entry => !!e)
  const noKids = comments.filter((c) => !c.kids.length)

  return (
    <div className="card roster-ai">
      <div className="row" style={{ alignItems: 'center' }}>
        <b className="grow">🤖 캡처에서 찾은 댓글 {comments.length}개</b>
        <button className="ghost small-btn" onClick={onClose}>닫기</button>
      </div>
      <p className="muted tiny" style={{ margin: '0 0 6px' }}>체크한 아이만 넣어요. 이름이 틀리면 옆에서 골라 주세요. AI가 잘못 읽을 수 있으니 꼭 확인해 주세요.</p>
      {comments.map((c, ci) => c.kids.length > 0 && (
        <div key={ci} className={`roster-ai-c ${c.intent}`}>
          <div className="tiny"><b>{c.writer || '(작성자?)'}</b> <span className="muted">“{c.text}”</span> {c.intent === 'cancel' ? <span className="chip danger">취소</span> : c.intent === 'other' ? <span className="chip">기타</span> : null}</div>
          {picks.filter((p) => p.ci === ci).map((p) => {
            const already = p.intent !== 'cancel' && has(p.sel || null, nameOf(p))
            const inList = p.intent === 'cancel' && !!entryOf(p)
            return (
              <div key={p.key} className="roster-ai-k">
                <label className="roster-check">
                  <input type="checkbox" checked={p.on && !already && (p.intent !== 'cancel' || inList)} disabled={already || (p.intent === 'cancel' && !inList)} onChange={() => set(p.key, { on: !p.on })} />
                </label>
                <span className="grow">
                  {p.options.length > 1 || (p.options.length === 0) ? (
                    <select value={p.sel} onChange={(e) => set(p.key, { sel: e.target.value })} aria-label="학생 고르기">
                      {p.options.map((o) => <option key={o.id} value={o.id}>{o.name} ({info(o.id) || '정보 없음'})</option>)}
                      <option value="">'{p.written}' (학생 명단에 없음)</option>
                      {p.options.length === 0 && active.filter((s) => s.name.includes(p.written.replace(/^.*?([가-힣]{2})$/, '$1'))).slice(0, 5).map((s) => <option key={s.id} value={s.id}>{s.name} ({info(s.id) || '정보 없음'})</option>)}
                    </select>
                  ) : <><b>{nameOf(p)}</b> <span className="muted tiny">{info(p.sel)}</span>{p.written && norm(p.written) !== norm(nameOf(p)) && <span className="muted tiny"> · 댓글: {p.written}</span>}</>}
                  {already && <span className="chip"> 이미 있음</span>}
                  {p.intent === 'cancel' && (inList ? <span className="chip danger"> 명단에서 빼기</span> : <span className="chip"> 명단에 없음</span>)}
                </span>
              </div>
            )
          })}
        </div>
      ))}
      {noKids.length > 0 && <p className="muted tiny">아이를 못 찾은 댓글: {noKids.map((c) => `${c.writer} “${c.text}”`).join(' / ')}</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={busy || (!adds.length && !dels.length)} onClick={async () => { setBusy(true); await onApply(adds.map((p) => ({ student_id: p.sel || null, name: nameOf(p) })), dels); setBusy(false) }}>
          {adds.length ? `${adds.length}명 넣기` : ''}{adds.length && dels.length ? ' · ' : ''}{dels.length ? `${dels.length}명 빼기` : ''}{!adds.length && !dels.length ? '넣을 아이 없음' : ''}
        </button>
      </div>
    </div>
  )
}
