/* 방학 차량표: 방학 때 바뀌는 차량 시간·정류장·명단을 미리 짜 두고, 도장에서 쓰던 한글 양식 그대로 .hwpx 로 받기 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, errText, type Member, type Student } from '../supabase'
import { useKeep } from '../keep'
import { buildHwpx, pageTitle, type VacData, type VacName, type VacPage, type VacRow } from '../hwpx'
import { loadShuttle, type ShuttleData } from './Shuttle'
import { SESSION_TIMES } from '../sessions'
import VacMap, { type KnownStop } from './VacMap'
import VacCompare from './VacCompare'
import VacText from './VacText'
import { importVacFile } from '../hwpImport'
import { useWide, placeSearch, type PlaceHit } from './ShuttleLive'
import { addressQuery, geocode, reverseGeocode, shortAddr, type LL } from '../mapAdapter'

interface Plan { id: string; title: string; start_day: string | null; end_day: string | null; data: VacData; updated_at?: string }

const WEEK = ['월', '화', '수', '목', '금', '토']
const rid = (): string => Math.random().toString(36).slice(2, 10)
const LOCAL = 'kc-vac-local'   // 표가 아직 없을 때(SQL 실행 전) 이 기기에 임시 저장
/** 15:05 → 03:05 (차량표는 오후 시간을 12시간제로 씀) */
const t12 = (t: string): string => { const m = /^(\d{1,2}):(\d{2})/.exec(t); if (!m) return t; const h = Number(m[1]) % 12 || 12; return `${String(h).padStart(2, '0')}:${m[2]}` }
const sessLabel = (no: number): string => { const v = SESSION_TIMES[no]; return v ? v.split('~').map(t12).join('~') : '' }
const sortDays = (d: string[]): string => WEEK.filter((w) => d.includes(w)).join(',')
const daysOf = (s: string): string[] => s.split(/[,\s·]+/).filter(Boolean)
const emptyStop = (): VacRow => ({ kind: 'stop', id: rid(), time: '', days: '', place: '', address: '', names: [], next: [] })
const newPage = (no: number, word: '등원' | '하원'): VacPage => ({ id: rid(), no, label: sessLabel(no), word, next: word === '하원' ? `${no + 1}부 등원` : null, rows: word === '등원' ? [emptyStop(), { kind: 'sep', id: rid(), text: '태권도장 하차' }] : [emptyStop()] })

/** 지금 차량표(평소 운행)를 방학 차량표 모양으로 옮기기 */
function fromShuttle(d: ShuttleData, students: Student[]): VacPage[] {
  const nameOf = new Map(students.map((s) => [s.id, s.name]))
  const stopOf = new Map(d.stops.map((s) => [s.id, s]))
  const vehicles = new Set(d.runs.filter((r) => r.active).map((r) => r.vehicle_id))
  const out: { first: string; page: VacPage }[] = []
  for (const run of d.runs.filter((r) => r.active)) {
    const rss = d.runStops.filter((x) => x.run_id === run.id).sort((a, b) => a.at_time.localeCompare(b.at_time))
    if (!rss.length) continue
    const no = run.session_no ?? 0
    const word: '등원' | '하원' = run.kind === 'to' ? '등원' : '하원'
    const veh = vehicles.size > 1 ? d.vehicles.find((v) => v.id === run.vehicle_id)?.name ?? '' : ''
    const label = [sessLabel(no), veh].filter(Boolean).join(' ')
    const rows: VacRow[] = rss.map((rs) => {
      const st = stopOf.get(rs.stop_id)
      const stopDays = rs.weekdays || ''
      const nm = (act: 'board' | 'alight'): VacName[] => d.rides.filter((r) => r.run_stop_id === rs.id && r.action === act)
        .map((r) => ({ name: nameOf.get(r.student_id) ?? '', days: r.weekdays && r.weekdays !== stopDays ? sortDays(daysOf(r.weekdays)) : '' }))
        .filter((n) => n.name).sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      return word === '등원'
        ? { kind: 'stop', id: rid(), time: t12(rs.at_time), days: stopDays ? sortDays(daysOf(stopDays)) : '', place: st?.name ?? '', address: st?.address ?? '', names: nm('board'), next: [] }
        : { kind: 'stop', id: rid(), time: t12(rs.at_time), days: stopDays ? sortDays(daysOf(stopDays)) : '', place: st?.name ?? '', address: st?.address ?? '', names: nm('alight'), next: nm('board') }
    })
    if (word === '등원') rows.push({ kind: 'sep', id: rid(), text: '태권도장 하차' })
    out.push({ first: rss[0].at_time, page: { id: rid(), no: no || 1, label, word, next: word === '하원' ? `${(no || 1) + 1}부 등원` : null, rows } })
  }
  return out.sort((a, b) => a.first.localeCompare(b.first)).map((x) => x.page)
}

function download(title: string, pages: VacPage[]): void {
  const bytes = buildHwpx(title, pages)
  const blob = new Blob([bytes], { type: 'application/hwp+zip' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `${title.replace(/[\\/:*?"<>|]/g, ' ').trim() || '방학 차량표'}.hwpx`
  document.body.appendChild(a); a.click()
  setTimeout(() => { a.remove(); URL.revokeObjectURL(a.href) }, 4000)
}

export default function VacationShuttle({ students, member }: { students: Student[]; member: Member }): JSX.Element {
  const [plans, setPlans] = useState<Plan[] | null>(null)
  const [noTable, setNoTable] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [openId, setOpenId] = useKeep<string | null>('vac-open', null)
  const [pageId, setPageId] = useKeep<string | null>('vac-page', null)
  const [save, setSave] = useState<'' | 'wait' | 'saving' | 'saved' | 'error'>('')
  const [preview0, setPreview] = useState(false)
  const [textView, setTextView] = useState(false)
  const preview = preview0 || textView
  const timer = useRef<number | null>(null)
  const pending = useRef<Plan | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('vacation_shuttles').select('*').order('updated_at', { ascending: false })
    if (error) {
      if (/vacation_shuttles|PGRST205|42P01|does not exist|schema cache/i.test(`${error.code} ${error.message}`)) {
        setNoTable(true)
        try { setPlans(JSON.parse(localStorage.getItem(LOCAL) || '[]')) } catch { setPlans([]) }
      } else { setErr(errText(error)); setPlans([]) }
      return
    }
    setNoTable(false); setPlans((data ?? []) as Plan[])
  }, [])
  useEffect(() => { load() }, [load])

  const plan = plans?.find((p) => p.id === openId) ?? null
  const pages = plan?.data.pages ?? []
  const page = pages.find((p) => p.id === pageId) ?? pages[0] ?? null

  // 고치면 잠깐 뒤 자동 저장 (화면 떠날 때도 저장)
  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    const p = pending.current
    if (!p) return
    pending.current = null
    if (noTable) {
      const all = (JSON.parse(localStorage.getItem(LOCAL) || '[]') as Plan[]).filter((x) => x.id !== p.id)
      localStorage.setItem(LOCAL, JSON.stringify([p, ...all])); setSave('saved'); return
    }
    setSave('saving')
    const { error } = await supabase.from('vacation_shuttles').update({ title: p.title, start_day: p.start_day, end_day: p.end_day, data: p.data }).eq('id', p.id)
    if (error) { setSave('error'); setErr(`저장 못 했어요: ${errText(error)}`); pending.current = pending.current ?? p } else setSave('saved')
  }, [noTable])
  useEffect(() => () => { void flush() }, [flush])
  useEffect(() => {
    const h = (): void => { void flush() }
    window.addEventListener('pagehide', h)
    return () => window.removeEventListener('pagehide', h)
  }, [flush])

  // 가장 최근 상태에 고침을 쌓음 (주소 찾기처럼 늦게 끝나는 일이 그 사이 고친 걸 덮어쓰지 않게)
  const planRef = useRef(plan)
  planRef.current = plan
  const change = (fn: (p: Plan) => Plan): void => {
    const cur = planRef.current
    if (!cur) return
    const next = fn(cur)
    planRef.current = next
    setPlans((ps) => ps?.map((x) => (x.id === next.id ? next : x)) ?? ps)
    pending.current = next; setSave('wait'); setErr(null)
    if (timer.current) clearTimeout(timer.current)
    timer.current = window.setTimeout(() => { void flush() }, 900)
  }
  const setPages = (fn: (ps: VacPage[]) => VacPage[]): void => change((p) => ({ ...p, data: { ...p.data, pages: fn(p.data.pages ?? []) } }))
  const setPage = (fn: (pg: VacPage) => VacPage): void => { if (page) setPages((ps) => ps.map((x) => (x.id === page.id ? fn(x) : x))) }
  const setRows = (fn: (rs: VacRow[]) => VacRow[]): void => setPage((pg) => ({ ...pg, rows: fn(pg.rows) }))
  /** 어느 쪽에 있든 그 줄만 고치기 */
  const patchRow = (rowId: string, p: Partial<Extract<VacRow, { kind: 'stop' }>>): void =>
    setPages((ps) => ps.map((pg) => ({ ...pg, rows: pg.rows.map((x) => (x.id === rowId && x.kind === 'stop' ? { ...x, ...p } : x)) })))

  async function create(copyFrom?: Plan, fill?: 'shuttle', from?: { title: string; pages: VacPage[]; base: true }): Promise<Plan | null> {
    await flush()
    const y = new Date(Date.now() + 9 * 3600_000)
    const m = y.getUTCMonth() + 1
    const season = m >= 11 || m <= 2 ? '겨울' : m >= 6 && m <= 8 ? '여름' : ''
    let pagesNew: VacPage[] = from ? from.pages : copyFrom ? structuredClone(copyFrom.data.pages) : [newPage(1, '등원'), newPage(1, '하원')]
    if (fill === 'shuttle') {
      try {
        const sd = await loadShuttle()
        const got = fromShuttle(sd, students)
        if (got.length) pagesNew = got
      } catch (e) { setErr(`지금 차량표를 못 불러왔어요: ${errText(e)}`) }
    }
    // 새로 짜는 표는 가장 최근에 불러온 기존 차량표와 비교 (복사한 표가 기존 차량표면 그걸로)
    const latestBase = (plans ?? []).find((x) => x.data.kind === 'base')
    const data: VacData = from ? { pages: pagesNew, kind: 'base' } : { pages: pagesNew, compareId: copyFrom?.data.kind === 'base' ? copyFrom.id : copyFrom?.data.compareId ?? latestBase?.id ?? null }
    const row = {
      title: from ? from.title : copyFrom ? (copyFrom.data.kind === 'base' ? `${String(y.getUTCFullYear()).slice(2)}년 ${season}방학 차량표`.replace('  ', ' ') : `${copyFrom.title} (복사)`) : `${String(y.getUTCFullYear()).slice(2)}년 ${season}방학 차량표`.replace('  ', ' '),
      start_day: from ? null : copyFrom?.start_day ?? null, end_day: from ? null : copyFrom?.end_day ?? null, data
    }
    if (noTable) {
      const p: Plan = { id: rid(), ...row }
      const all = JSON.parse(localStorage.getItem(LOCAL) || '[]') as Plan[]
      localStorage.setItem(LOCAL, JSON.stringify([p, ...all]))
      setPlans((ps) => [p, ...(ps ?? [])]); if (!from) { setOpenId(p.id); setPageId(p.data.pages[0]?.id ?? null) } return p
    }
    const { data: saved, error } = await supabase.from('vacation_shuttles').insert({ ...row, org_id: member.org_id }).select().single()
    if (error) { setErr(`만들지 못했어요: ${errText(error)}`); return null }
    setPlans((ps) => [saved as Plan, ...(ps ?? [])]); if (!from) { setOpenId((saved as Plan).id); setPageId(pagesNew[0]?.id ?? null) }
    return saved as Plan
  }
  /** 한글 파일 → 기존 차량표로 저장 */
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const afterImport = useRef<((p: Plan) => void) | null>(null)
  async function importFile(f: File): Promise<void> {
    setImporting(true); setErr(null)
    try {
      const pagesIn = await importVacFile(f)
      const p = await create(undefined, undefined, { title: `기존 차량표 · ${f.name.replace(/\.(hwpx?|HWPX?)$/, '').replace(/_+/g, ' ').trim()}`, pages: pagesIn, base: true })
      if (p) { afterImport.current?.(p); afterImport.current = null; setNotice(`한글 파일에서 ${pagesIn.length}쪽을 불러왔어요.`) }
    } catch (e) { setErr(`한글 파일을 못 읽었어요: ${e instanceof Error ? e.message : String(e)}`) }
    setImporting(false)
  }
  const [notice, setNotice] = useState<string | null>(null)
  const pickFile = (then?: (p: Plan) => void): void => { afterImport.current = then ?? null; fileRef.current?.click() }
  const fileInput = <input ref={fileRef} type="file" accept=".hwp,.hwpx" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importFile(f) }} />
  async function remove(p: Plan): Promise<void> {
    if (!confirm(`'${p.title}' 을(를) 지울까요? 되돌릴 수 없어요.`)) return
    pending.current = null
    if (noTable) localStorage.setItem(LOCAL, JSON.stringify((JSON.parse(localStorage.getItem(LOCAL) || '[]') as Plan[]).filter((x) => x.id !== p.id)))
    else { const { error } = await supabase.from('vacation_shuttles').delete().eq('id', p.id); if (error) { setErr(errText(error)); return } }
    setPlans((ps) => ps?.filter((x) => x.id !== p.id) ?? ps); setOpenId(null)
  }
  async function refill(): Promise<void> {
    if (!plan) return
    if (pages.some((p) => p.rows.some((r) => r.kind === 'stop' && (r.place || r.names.length))) && !confirm('지금 짜 둔 내용을 지우고 평소 차량표로 새로 채울까요?')) return
    try {
      const got = fromShuttle(await loadShuttle(), students)
      if (!got.length) { alert('평소 차량표에 운행이 없어요.'); return }
      setPages(() => got); setPageId(got[0].id)
    } catch (e) { setErr(errText(e)) }
  }

  const [stopsList, setStopsList] = useState<KnownStop[]>([])
  useEffect(() => { loadShuttle().then((d) => setStopsList(d.stops.filter((s) => s.active).map((s) => ({ name: s.name, address: s.address, lat: s.lat, lng: s.lng })))).catch(() => undefined) }, [])
  const wide = useWide(1100)
  const [side, setSide] = useKeep<'map' | 'cmp' | 'none'>('vac-side', 'map')
  const showMap = side === 'map'
  const [activeRow, setActiveRow] = useState<string | null>(null)
  // 지도에서 위치 찍기 / 끌어 옮기기
  const [pickFor, setPickFor] = useState<string | null>(null)
  const [suggest, setSuggest] = useState<Record<string, string>>({})
  const placeAt = (rowId: string, ll: LL): void => {
    patchRow(rowId, { lat: ll[0], lng: ll[1] })
    setPickFor(null); setActiveRow(rowId)
    reverseGeocode(ll).then((full) => {
      if (!full) return
      const a = shortAddr(full)
      const r = planRef.current?.data.pages.flatMap((pg) => pg.rows).find((x) => x.id === rowId)
      if (!r || r.kind !== 'stop') return
      if (!r.address.trim()) patchRow(rowId, { address: a })
      else if (r.address.trim() !== a) setSuggest((m) => ({ ...m, [rowId]: a }))
    })
  }
  const startPick = (rowId: string): void => {
    setPickFor(rowId); setActiveRow(rowId); setSide('map')
    setTimeout(() => document.getElementById('vac-map')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
  }
  // 줄 사이에 새 줄 넣기 (위 정류장의 요일을 이어받음)
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const insertRow = (at: number, kind: 'stop' | 'sep'): void => {
    if (!page) return
    const prev = page.rows.slice(0, at).reverse().find((x) => x.kind === 'stop')
    const nr: VacRow = kind === 'stop' ? { ...emptyStop(), days: prev && prev.kind === 'stop' ? prev.days : '' } as VacRow : { kind: 'sep', id: rid(), text: page.word === '등원' ? '태권도장 도보 이동' : '태권도장 하차' }
    setRows((rs) => [...rs.slice(0, at), nr, ...rs.slice(at)])
    setInsertAt(null); if (kind === 'stop') setActiveRow(nr.id)
    setTimeout(() => { const el = document.getElementById(`vac-row-${nr.id}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); el?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true }) }, 60)
  }
  const pickRow = (id: string): void => {
    setActiveRow(id)
    document.getElementById(`vac-row-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }
  const studentNames = useMemo(() => [...new Set(students.filter((s) => s.active).map((s) => s.name))].sort((a, b) => a.localeCompare(b, 'ko')), [students])

  // 이 쪽에 이미 들어간 이름 (빠진 아이 찾기용)
  const placed = useMemo(() => { const s = new Set<string>(); for (const pg of pages) for (const r of pg.rows) if (r.kind === 'stop') for (const n of [...r.names, ...r.next]) s.add(n.name); return s }, [pages])

  if (!plans) return <div className="card"><p className="muted">불러오는 중…</p></div>

  if (!plan) {
    return (
      <div className="vac">
        {noTable && <p className="error small">서버에 방학 차량표 칸이 아직 없어서 이 기기에만 임시로 저장돼요. 원장님이 SQL(v36)을 한 번 실행하면 모든 기기에서 같이 보여요.</p>}
        {err && <p className="error small">{err}</p>}
        {notice && <p className="ok-note small">✓ {notice}</p>}
        <div className="card">
          <h3 style={{ margin: '0 0 6px' }}>🏖 방학 차량표</h3>
          <p className="muted small" style={{ margin: '0 0 12px' }}>방학 때 바뀌는 차량 시간·정류장·명단을 미리 짜 두고, 도장에서 쓰던 한글 양식 그대로 뽑아요.</p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="primary" onClick={() => create(undefined, 'shuttle')}>＋ 평소 차량표에서 시작</button>
            <button onClick={() => create()}>＋ 빈 표로 시작</button>
            <button onClick={() => pickFile()} disabled={importing}>{importing ? '읽는 중…' : '📥 한글 파일 불러오기 (기존 차량표)'}</button>
          </div>
          {fileInput}
          <p className="muted tiny" style={{ margin: '8px 0 0' }}>지금 쓰는 차량표 한글 파일(.hwp·.hwpx)을 불러오면 '기존 차량표'로 저장돼서, 새 차량표를 짤 때 옆에 놓고 비교할 수 있어요. 파일은 이 기기에서만 읽어요.</p>
        </div>
        {plans.length > 0 && (
          <div className="card">
            <ul className="vac-plans">
              {plans.map((p) => (
                <li key={p.id}>
                  <button className="vac-plan" onClick={() => { setOpenId(p.id); setPageId(p.data.pages?.[0]?.id ?? null) }}>
                    <b>{p.data.kind === 'base' && <span className="chip changed" style={{ marginRight: 6 }}>기존</span>}{p.title}</b>
                    <span className="muted tiny">{[p.start_day && `${p.start_day.slice(5).replace('-', '/')}~${(p.end_day ?? '').slice(5).replace('-', '/')}`, `${p.data.pages?.length ?? 0}쪽`, p.updated_at && `${p.updated_at.slice(5, 10).replace('-', '/')} 고침`].filter(Boolean).join(' · ')}</span>
                  </button>
                  <button className="small-btn" onClick={() => download(p.title, p.data.pages ?? [])}>📄 한글</button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="vac">
      {noTable && <p className="error small">이 기기에만 임시 저장 중이에요 (SQL v36 실행 전).</p>}
      {fileInput}
      {notice && <p className="ok-note small">✓ {notice}</p>}
      {err && <p className="error small">{err}</p>}
      {plan.data.kind === 'base' && (
        <div className="card vac-base-note">
          <p className="small" style={{ margin: '0 0 8px' }}>📄 한글 파일에서 불러온 <b>기존 차량표</b>예요. 그대로 고쳐도 되지만, 복사해서 새 방학 차량표를 짜면 이 표와 옆에 놓고 비교할 수 있어요.</p>
          <button className="primary" onClick={() => create(plan)}>이 표를 복사해서 방학 차량표 짜기</button>
        </div>
      )}
      <div className="card vac-head">
        <button className="ghost small-btn vac-back" onClick={async () => { await flush(); setOpenId(null) }}>‹ 방학 차량표 목록</button>
        <div className="row">
          <input className="grow vac-title" value={plan.title} onChange={(e) => change((p) => ({ ...p, title: e.target.value }))} aria-label="차량표 이름" />
        </div>
        <div className="row vac-dates">
          <label className="grow">시작 <input type="date" value={plan.start_day ?? ''} onChange={(e) => change((p) => ({ ...p, start_day: e.target.value || null }))} /></label>
          <label className="grow">끝 <input type="date" value={plan.end_day ?? ''} min={plan.start_day ?? undefined} onChange={(e) => change((p) => ({ ...p, end_day: e.target.value || null }))} /></label>
        </div>
        <div className="row" style={{ flexWrap: 'wrap', alignItems: 'center' }}>
          <button className="primary" onClick={async () => { await flush(); download(plan.title, pages) }} disabled={!pages.length}>📄 한글 파일로 받기</button>
          <button className="small-btn" onClick={() => { setTextView(false); setPreview((v) => !v) }}>{preview0 && !textView ? '편집으로' : '👀 미리보기'}</button>
          <button className={textView ? 'small-btn on' : 'small-btn'} onClick={() => { setPreview(false); setTextView((v) => !v) }} disabled={!pages.length}>{textView ? '편집으로' : '💬 문자 텍스트'}</button>
          <button className={side === 'map' ? 'small-btn on' : 'small-btn'} onClick={() => setSide((v) => (v === 'map' ? 'none' : 'map'))}>🗺 지도</button>
          <button className={side === 'cmp' ? 'small-btn on' : 'small-btn'} onClick={() => setSide((v) => (v === 'cmp' ? 'none' : 'cmp'))}>📋 기존 차량표와 비교</button>
          <span className="muted tiny grow" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{{ '': '', wait: '고치는 중…', saving: '저장 중…', saved: '✓ 저장됨', error: '⚠ 저장 실패' }[save]}</span>
        </div>
      </div>

      <div className="vac-pages">
        {pages.map((pg, i) => (
          <button key={pg.id} className={page?.id === pg.id ? 'pill on' : 'pill'} onClick={() => setPageId(pg.id)}>
            {i + 1}. {pg.no}부 <span style={{ color: pg.word === '등원' ? '#e11d48' : '#2563eb' }}>{pg.word}</span>
          </button>
        ))}
        <AddPage pages={pages} onAdd={(pg) => { setPages((ps) => [...ps, pg]); setPageId(pg.id) }} />
      </div>

      <div className={side !== 'none' && !preview && page ? 'vac-split' : ''}>
      {!wide && side === 'cmp' && !preview && page && <div className="card vac-cmp-card"><VacCompare plan={plan.data} page={page} plans={plans.filter((x) => x.id !== plan.id)} compareId={plan.data.compareId ?? plans.find((x) => x.data.kind === 'base' && x.id !== plan.id)?.id ?? null}
            onSelect={(id) => change((p) => ({ ...p, data: { ...p.data, compareId: id } }))} importing={importing}
            onImport={() => pickFile((np) => change((p) => ({ ...p, data: { ...p.data, compareId: np.id } })))}
            onTake={(r) => setRows((rs) => { const nr = { ...structuredClone(r), id: rid() }; const at = rs.length && rs[rs.length - 1].kind === 'sep' && nr.kind === 'stop' ? rs.length - 1 : rs.length; return [...rs.slice(0, at), nr, ...rs.slice(at)] })} /></div>}
      {!wide && showMap && !preview && page && <div className="card vac-map-card"><VacMap page={page} stops={stopsList} active={activeRow} onPick={pickRow} pickFor={pickFor} onPlace={placeAt} onCancelPick={() => setPickFor(null)} onStartPick={startPick} /></div>}
      {textView ? <VacText pages={pages} /> : preview ? <Preview pages={pages} /> : page && (
        <div className="card vac-page">
          <div className="vac-page-head">
            <label>부 <select value={page.no} onChange={(e) => { const no = Number(e.target.value); setPage((pg) => ({ ...pg, no, label: pg.label === sessLabel(pg.no) ? sessLabel(no) : pg.label, next: pg.next === `${pg.no + 1}부 등원` ? `${no + 1}부 등원` : pg.next })) }}>
              {[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n} value={n}>{n}부</option>)}
            </select></label>
            <label className="grow">시간 (제목 괄호 안) <input value={page.label} placeholder="02:00~03:00" onChange={(e) => setPage((pg) => ({ ...pg, label: e.target.value }))} /></label>
            <div className="seg small-seg">
              {(['등원', '하원'] as const).map((w) => <button key={w} className={page.word === w ? 'on' : ''} onClick={() => setPage((pg) => ({ ...pg, word: w, next: w === '하원' ? pg.next ?? `${pg.no + 1}부 등원` : null }))}>{w}</button>)}
            </div>
          </div>
          {page.word === '하원' && (
            <label className="vac-check"><input type="checkbox" checked={page.next !== null} onChange={(e) => setPage((pg) => ({ ...pg, next: e.target.checked ? `${pg.no + 1}부 등원` : null }))} />
              하원 길에 태워 오는 다음 부 아이들 칸 ({page.next ?? `${page.no + 1}부 등원`})</label>
          )}
          <p className="muted tiny" style={{ margin: '4px 0' }}>시간 옆 요일을 누르면 그 요일에만 서는 정류장, 이름을 누르면 그 아이만 타는 요일 (둘 다 빨간 글씨로 나가요). 아무것도 안 누르면 매일.</p>
          <p className="muted tiny" style={{ margin: '4px 0 8px' }}>한글 제목: <b>{pageTitle(page)} <span style={{ color: page.word === '등원' ? '#e11d48' : '#2563eb' }}>{page.word}</span></b></p>

          {page.rows.map((r, i) => (<Fragment key={r.id}>
            <InsertBar open={insertAt === i} onOpen={() => setInsertAt(insertAt === i ? null : i)} onAdd={(k) => insertRow(i, k)} />
            <div id={`vac-row-${r.id}`} className={`${r.kind === 'sep' ? 'vac-row sep' : 'vac-row'}${activeRow === r.id ? ' active' : ''}`} onFocusCapture={() => { if (r.kind === 'stop') setActiveRow(r.id) }}>
              {r.kind === 'sep' ? (
                <div className="row" style={{ alignItems: 'center' }}>
                  <select className="grow" value={['태권도장 하차', '태권도장 도보 이동'].includes(r.text) ? r.text : '직접'} onChange={(e) => { if (e.target.value !== '직접') setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, text: e.target.value } : x))) }}>
                    <option>태권도장 하차</option><option>태권도장 도보 이동</option><option value="직접">직접 쓰기…</option>
                  </select>
                  <RowTools i={i} n={page.rows.length} onMove={(d) => setRows((rs) => move(rs, i, d))} onDel={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} />
                </div>
              ) : (
                <StopEditor row={r} four={page.word === '하원' && page.next !== null} nextLabel={page.next ?? ''} stops={stopsList} names={studentNames}
                  onChange={(nr) => setRows((rs) => rs.map((x) => (x.id === r.id ? nr : x)))}
                  picking={pickFor === r.id} onPickMap={() => (pickFor === r.id ? setPickFor(null) : startPick(r.id))}
                  suggest={suggest[r.id]} onSuggest={(ok) => { if (ok) patchRow(r.id, { address: suggest[r.id] }); setSuggest((m) => { const n = { ...m }; delete n[r.id]; return n }) }}
                  tools={<RowTools i={i} n={page.rows.length} onMove={(d) => setRows((rs) => move(rs, i, d))} onDel={() => { if (!r.names.length && !r.next.length || confirm('이 정류장 줄을 지울까요?')) setRows((rs) => rs.filter((x) => x.id !== r.id)) }} />} />
              )}
              {r.kind === 'sep' && !['태권도장 하차', '태권도장 도보 이동'].includes(r.text) && (
                <input style={{ marginTop: 6, width: '100%' }} value={r.text} placeholder="구분 줄에 쓸 말" onChange={(e) => setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, text: e.target.value } : x)))} />
              )}
            </div>
          </Fragment>))}
          <InsertBar open={insertAt === page.rows.length} onOpen={() => setInsertAt(insertAt === page.rows.length ? null : page.rows.length)} onAdd={(k) => insertRow(page.rows.length, k)} />
          <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <button onClick={() => { const last = [...page.rows].reverse().find((x) => x.kind === 'stop'); const nr = emptyStop(); if (last && last.kind === 'stop' && nr.kind === 'stop') nr.days = last.days; setRows((rs) => { const at = rs.length && rs[rs.length - 1].kind === 'sep' && page.word === '등원' ? rs.length - 1 : rs.length; return [...rs.slice(0, at), nr, ...rs.slice(at)] }) }}>＋ 정류장</button>
            <button onClick={() => setRows((rs) => [...rs, { kind: 'sep', id: rid(), text: page.word === '등원' ? '태권도장 도보 이동' : '태권도장 하차' }])}>＋ 구분 줄</button>
          </div>
          <div className="row vac-page-tools">
            <button className="small-btn" disabled={pages[0]?.id === page.id} onClick={() => setPages((ps) => move(ps, ps.findIndex((x) => x.id === page.id), -1))}>◀ 쪽 앞으로</button>
            <button className="small-btn" disabled={pages[pages.length - 1]?.id === page.id} onClick={() => setPages((ps) => move(ps, ps.findIndex((x) => x.id === page.id), 1))}>쪽 뒤로 ▶</button>
            <button className="small-btn" onClick={() => { const c: VacPage = { ...structuredClone(page), id: rid() }; c.rows = c.rows.map((x) => ({ ...x, id: rid() })); setPages((ps) => { const k = ps.findIndex((x) => x.id === page.id); return [...ps.slice(0, k + 1), c, ...ps.slice(k + 1)] }); setPageId(c.id) }}>쪽 복사</button>
            <button className="small-btn danger" onClick={() => { if (confirm(`${pageTitle(page)} ${page.word} 쪽을 지울까요?`)) { const k = pages.findIndex((x) => x.id === page.id); setPages((ps) => ps.filter((x) => x.id !== page.id)); setPageId(pages[k + 1]?.id ?? pages[k - 1]?.id ?? null) } }}>쪽 지우기</button>
          </div>
        </div>
      )}

      {wide && side === 'cmp' && !preview && page && <div className="vac-split-map card vac-cmp-card"><VacCompare plan={plan.data} page={page} plans={plans.filter((x) => x.id !== plan.id)} compareId={plan.data.compareId ?? plans.find((x) => x.data.kind === 'base' && x.id !== plan.id)?.id ?? null}
            onSelect={(id) => change((p) => ({ ...p, data: { ...p.data, compareId: id } }))} importing={importing}
            onImport={() => pickFile((np) => change((p) => ({ ...p, data: { ...p.data, compareId: np.id } })))}
            onTake={(r) => setRows((rs) => { const nr = { ...structuredClone(r), id: rid() }; const at = rs.length && rs[rs.length - 1].kind === 'sep' && nr.kind === 'stop' ? rs.length - 1 : rs.length; return [...rs.slice(0, at), nr, ...rs.slice(at)] })} /></div>}
      {wide && showMap && !preview && page && <div className="vac-split-map card"><VacMap page={page} stops={stopsList} active={activeRow} onPick={pickRow} pickFor={pickFor} onPlace={placeAt} onCancelPick={() => setPickFor(null)} onStartPick={startPick} /></div>}
      </div>

      <Missing students={students} placed={placed} />

      <div className="card">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="small-btn" onClick={refill}>↺ 평소 차량표로 다시 채우기</button>
          <button className="small-btn" onClick={() => create(plan)}>📑 통째로 복사</button>
          <button className="small-btn danger" onClick={() => remove(plan)}>차량표 지우기</button>
        </div>
        <p className="muted tiny" style={{ margin: '8px 0 0' }}>받은 파일(.hwpx)은 한글 2014 이상에서 바로 열려요. 한글에서 [다른 이름으로 저장] → .hwp 로 바꿀 수도 있어요. 평소 차량표는 바뀌지 않아요.</p>
      </div>
    </div>
  )
}

function move<T>(a: T[], i: number, d: number): T[] {
  const j = i + d
  if (i < 0 || j < 0 || j >= a.length) return a
  const b = [...a]; [b[i], b[j]] = [b[j], b[i]]; return b
}

/** 줄 사이 ＋: 누르면 정류장 / 구분 줄 고르기 */
function InsertBar({ open, onOpen, onAdd }: { open: boolean; onOpen: () => void; onAdd: (k: 'stop' | 'sep') => void }): JSX.Element {
  return (
    <div className={open ? 'vac-ins open' : 'vac-ins'}>
      {open ? (
        <span className="vac-ins-menu">
          <button className="small-btn primary" onClick={() => onAdd('stop')}>＋ 정류장</button>
          <button className="small-btn" onClick={() => onAdd('sep')}>＋ 구분 줄</button>
          <button className="ghost small-btn" onClick={onOpen}>닫기</button>
        </span>
      ) : <button className="vac-ins-btn" onClick={onOpen} aria-label="여기에 줄 넣기" title="여기에 줄 넣기">＋</button>}
    </div>
  )
}

function RowTools({ i, n, onMove, onDel }: { i: number; n: number; onMove: (d: number) => void; onDel: () => void }): JSX.Element {
  return (
    <span className="vac-tools">
      <button className="small-btn" disabled={i === 0} onClick={() => onMove(-1)} aria-label="위로">▲</button>
      <button className="small-btn" disabled={i === n - 1} onClick={() => onMove(1)} aria-label="아래로">▼</button>
      <button className="small-btn danger" onClick={onDel} aria-label="지우기">✕</button>
    </span>
  )
}

function DayPick({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }): JSX.Element {
  const on = daysOf(value)
  return (
    <span className="vac-days" aria-label={label}>
      {WEEK.map((d) => <button key={d} className={on.includes(d) ? 'on' : ''} onClick={() => onChange(sortDays(on.includes(d) ? on.filter((x) => x !== d) : [...on, d]))}>{d}</button>)}
    </span>
  )
}

function StopEditor({ row, four, nextLabel, stops, names, onChange, tools, picking, onPickMap, suggest, onSuggest }: {
  row: Extract<VacRow, { kind: 'stop' }>; four: boolean; nextLabel: string; stops: KnownStop[]; names: string[]
  onChange: (r: VacRow) => void; tools: JSX.Element
  picking: boolean; onPickMap: () => void; suggest?: string; onSuggest: (ok: boolean) => void
}): JSX.Element {
  const set = (p: Partial<Extract<VacRow, { kind: 'stop' }>>): void => onChange({ ...row, ...p })
  const [hits, setHits] = useState<PlaceHit[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const known = stops.find((s) => s.name === row.place.trim() && s.lat != null)
  // 장소 이름·주소로 찾기 (네이버 지역 검색 + 주소 검색)
  const search = async (): Promise<void> => {
    const text = (row.address.trim() || row.place.trim())
    if (!text) { setNote('장소 이름이나 주소를 먼저 적어 주세요.'); return }
    setBusy(true); setNote(null); setHits(null)
    const addr = addressQuery(text, '') ?? (/[로길동리]\s?\d/.test(text) ? text : null)
    const [places, g] = await Promise.all([placeSearch(row.address.trim() && row.place.trim() ? `${row.place.trim()}` : text), addr ? geocode(addr) : Promise.resolve(null)])
    const out: PlaceHit[] = []
    if (Array.isArray(g)) out.push({ name: `📮 ${addr}`, address: addr!, lat: g[0], lng: g[1], category: '주소' })
    if (Array.isArray(places)) out.push(...places.slice(0, 6))
    setBusy(false)
    if (out.length === 1 && out[0].category === '주소') { choose(out[0]); return }
    setHits(out)
    if (!out.length) setNote(places === 'unavailable' && !addr ? '주소로 써 주세요 (예: 원곡로 28). 장소 이름 검색이 안 되면 📍 지도에서 직접 찍어 주세요.' : '찾는 곳이 없어요. 다르게 써 보거나 📍 지도에서 직접 찍어 주세요.')
  }
  const choose = (h: PlaceHit): void => {
    const isAddr = h.category === '주소'
    set({ lat: h.lat, lng: h.lng, address: isAddr ? (row.address || shortAddr(h.address)) : shortAddr(h.address), place: row.place.trim() || (isAddr ? '' : h.name.replace(/<[^>]+>/g, '')) })
    setHits(null); setNote(null)
  }
  return (
    <>
      <div className="row" style={{ alignItems: 'center' }}>
        <input className="vac-time" value={row.time} placeholder="03:05" inputMode="numeric" aria-label="시간"
          onChange={(e) => set({ time: e.target.value })}
          onBlur={(e) => { const m = /^(\d{1,2})[:.\s]?(\d{2})$/.exec(e.target.value.trim()); if (m) set({ time: t12(`${m[1]}:${m[2]}`) }) }} />
        <DayPick value={row.days} onChange={(v) => set({ days: v })} label="운행 요일" />
      </div>
      <div className="row" style={{ alignItems: 'center' }}>
        <input list="vac-stops" value={row.place} placeholder="장소 (정류장 이름)" aria-label="장소" className="vac-place grow"
          onChange={(e) => { const v = e.target.value; const hit = stops.find((s) => s.name === v); set({ place: v, address: hit && !row.address ? hit.address : row.address }) }} />
        {tools}
      </div>
      <div className="row vac-sub">
        <input className="grow" value={row.address} placeholder="주소 (예: 원곡로 28 · 없어도 됨)" aria-label="주소" onChange={(e) => set({ address: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void search() } }} />
        <button className="small-btn" onClick={() => void search()} disabled={busy} title="이름·주소로 위치 찾기">{busy ? '…' : '🔍 찾기'}</button>
        <button className={picking ? 'small-btn on' : 'small-btn'} onClick={onPickMap} title="지도에서 위치 찍기">📍</button>
      </div>
      {hits && hits.length > 0 && (
        <ul className="plain map-hits">
          {hits.map((h, k) => (
            <li tabIndex={0} role="button" data-kbd key={k} onClick={() => choose(h)}>
              <b>{h.name.replace(/<[^>]+>/g, '')}</b> {h.category && <span className="muted tiny">{h.category}</span>}
              <div className="muted tiny">{h.address}</div>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="muted tiny" style={{ margin: 0 }}>{note}</p>}
      {suggest && (
        <p className="tiny vac-suggest">옮긴 곳 주소: <b>{suggest}</b> <button className="small-btn" onClick={() => onSuggest(true)}>주소 바꾸기</button> <button className="ghost small-btn" onClick={() => onSuggest(false)}>그대로</button></p>
      )}
      <p className="muted tiny" style={{ margin: 0 }}>{picking ? '👆 지도를 눌러 위치를 찍어 주세요' : row.lat != null ? '📍 지도에 찍음 — 지도에서 번호를 끌어 옮길 수 있어요' : known ? '📍 등록된 정류장 위치' : row.address.trim() ? '📍 주소로 위치를 찾아요 (안 맞으면 지도에서 끌어 옮기세요)' : '주소를 적거나 🔍 찾기 · 📍 지도에서 찍기'}{row.lat != null && <button className="ghost small-btn" style={{ padding: '0 6px' }} onClick={() => set({ lat: null, lng: null })}>찍은 위치 지우기</button>}</p>
      <NameList title="이름" list={row.names} names={names} onChange={(l) => set({ names: l })} />
      {four && <NameList title={nextLabel} list={row.next} names={names} onChange={(l) => set({ next: l })} />}
      <datalist id="vac-stops">{stops.map((s) => <option key={s.name} value={s.name} />)}</datalist>
      <datalist id="vac-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
    </>
  )
}

function NameList({ title, list, names, onChange }: { title: string; list: VacName[]; names: string[]; onChange: (l: VacName[]) => void }): JSX.Element {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const add = (): void => {
    const v = q.trim(); if (!v) return
    const parts = v.split(/[,\s]+/).filter(Boolean)
    // "홍길동(월,수)" 처럼 써도 됨
    const items = (/[()]/.test(v) ? [v] : parts).map((t) => { const m = /^(.+?)\((.*)\)$/.exec(t); return m ? { name: m[1].trim(), days: sortDays(daysOf(m[2])) } : { name: t, days: '' } })
    onChange([...list, ...items.filter((x) => x.name)]); setQ('')
  }
  return (
    <div className="vac-names">
      <span className="muted tiny">{title} {list.length > 0 && <b>{list.length}명</b>}</span>
      <div className="vac-chips">
        {list.map((n, k) => (
          <span key={k} className={open === k ? 'vac-name on' : 'vac-name'}>
            <button onClick={() => setOpen(open === k ? null : k)}>{n.name}{n.days && <em>({n.days})</em>}</button>
            {open === k && (
              <span className="vac-name-edit">
                <DayPick value={n.days} onChange={(v) => onChange(list.map((x, j) => (j === k ? { ...x, days: v } : x)))} label="이 아이 요일" />
                <button className="small-btn" disabled={k === 0} onClick={() => { onChange(move(list, k, -1)); setOpen(k - 1) }}>▲</button>
                <button className="small-btn danger" onClick={() => { onChange(list.filter((_, j) => j !== k)); setOpen(null) }}>빼기</button>
              </span>
            )}
          </span>
        ))}
      </div>
      <div className="row">
        <input className="grow" list="vac-names" value={q} placeholder="이름 넣기 (여러 명은 띄어쓰기)" aria-label={`${title} 넣기`}
          onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); add() } }} />
        <button className="small-btn" onClick={add} disabled={!q.trim()}>넣기</button>
      </div>
    </div>
  )
}

function AddPage({ pages, onAdd }: { pages: VacPage[]; onAdd: (p: VacPage) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const maxNo = Math.max(0, ...pages.map((p) => p.no))
  if (!open) return <button className="pill" onClick={() => setOpen(true)}>＋ 쪽</button>
  return (
    <span className="vac-add">
      {Array.from({ length: Math.min(maxNo + 1, 7) }, (_, i) => i + 1).flatMap((no) => (['등원', '하원'] as const).map((w) => (
        <button key={`${no}${w}`} className="pill" onClick={() => { onAdd(newPage(no, w)); setOpen(false) }}>{no}부 {w}</button>
      )))}
      <button className="pill" onClick={() => setOpen(false)}>닫기</button>
    </span>
  )
}

/** 빠진 아이 찾기: 재원생 중 어느 쪽에도 이름이 없는 아이 */
function Missing({ students, placed }: { students: Student[]; placed: Set<string> }): JSX.Element | null {
  const [open, setOpen] = useState(false)
  const miss = students.filter((s) => s.active && !placed.has(s.name))
  if (!placed.size) return null
  return (
    <div className="card">
      <button className="ghost" style={{ padding: 0 }} onClick={() => setOpen((v) => !v)}>🔎 차량표에 없는 학생 {miss.length}명 {open ? '▲' : '▼'}</button>
      {open && <p className="small" style={{ margin: '8px 0 0' }}>{miss.length ? miss.map((s) => s.name).join(', ') : '모두 들어 있어요.'}</p>}
      {open && <p className="muted tiny" style={{ margin: '4px 0 0' }}>차량을 안 타는 아이도 같이 나와요. 확인용으로만 보세요.</p>}
    </div>
  )
}

/** 한글 파일과 비슷한 모양으로 미리보기 */
function Preview({ pages }: { pages: VacPage[] }): JSX.Element {
  const nm = (n: VacName, k: number): JSX.Element => <div key={k}>{n.name}{n.days && <span className="r">({n.days})</span>}</div>
  return (
    <div className="vac-prev">
      {pages.map((pg) => {
        const four = pg.word === '하원' && pg.next !== null
        const cols = four ? 4 : 3
        return (
          <table key={pg.id}>
            <thead>
              <tr><th colSpan={cols} className="t">{pageTitle(pg)} <span className={pg.word === '등원' ? 'r' : 'b'}>{pg.word}</span></th></tr>
              <tr><th>시간</th><th>장소</th><th>이름</th>{four && <th>{pg.next!.replace(/등원$/, '')}<span className="r">{/등원$/.test(pg.next!) ? '등원' : ''}</span></th>}</tr>
            </thead>
            <tbody>
              {pg.rows.map((r) => r.kind === 'sep'
                ? <tr key={r.id}><td colSpan={cols} className="s">{r.text}</td></tr>
                : (
                  <tr key={r.id}>
                    <td><b className="big">{r.time}</b>{r.days && <div className="r">({r.days})</div>}</td>
                    <td><b className="big">{r.place}</b>{r.address && <div className="a">[{r.address}]</div>}</td>
                    <td>{r.names.map(nm)}</td>
                    {four && <td>{r.next.map(nm)}</td>}
                  </tr>
                ))}
            </tbody>
          </table>
        )
      })}
    </div>
  )
}
