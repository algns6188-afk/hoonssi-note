/* 방학 차량표 옆 지도: 지금 고치는 쪽의 정류장을 순서대로 번호 붙여 보여 줌 (네이버 지도, 안 되면 OpenStreetMap) */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { addressQuery, geocode, roadPath, type LL } from '../mapAdapter'
import { useMapAdapter, usePlace } from './ShuttleLive'
import type { VacPage } from '../hwpx'

export interface KnownStop { name: string; address: string; lat: number | null; lng: number | null }
const GEO = 'kc-vac-geo'   // 주소 → 위치 (이 기기에 저장해서 다시 안 찾음)
const geoCache = (): Record<string, LL | 0> => { try { return JSON.parse(localStorage.getItem(GEO) || '{}') } catch { return {} } }
const esc = (s: string): string => s.replace(/[<>&"]/g, '')

export default function VacMap({ page, stops, active, onPick, pickFor, onPlace, onCancelPick, onStartPick }: {
  page: VacPage; stops: KnownStop[]; active: string | null; onPick: (rowId: string) => void
  /** 지도를 눌러 위치를 찍을 줄 */
  pickFor: string | null; onPlace: (rowId: string, ll: LL) => void; onCancelPick: () => void; onStartPick: (rowId: string) => void
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const map = useMapAdapter(box, [37.32, 126.83], 14)
  const place = usePlace()
  const [geo, setGeo] = useState<Record<string, LL | 0>>(geoCache)
  const [road, setRoad] = useState<LL[] | null>(null)

  const rows = page.rows.filter((r) => r.kind === 'stop' && (r.place.trim() || r.address.trim())) as Extract<VacPage['rows'][number], { kind: 'stop' }>[]
  // 정류장 위치: 1) 등록된 정류장 이름과 같으면 그 위치 2) 주소로 찾기
  const locOf = useCallback((r: { place: string; address: string; lat?: number | null; lng?: number | null }): LL | null | undefined => {
    if (r.lat != null && r.lng != null) return [r.lat, r.lng]       // 지도에서 직접 찍거나 옮긴 위치
    const s = stops.find((x) => x.name === r.place.trim() && x.lat != null && x.lng != null)
    if (s) return [s.lat!, s.lng!]
    const q = addressQuery(r.address, r.place)
    if (!q) return null
    const g = geo[q]
    return g === 0 ? null : g          // undefined = 아직 안 찾아봄
  }, [stops, geo])

  // 주소로 위치 찾기 (한 번 찾으면 기억)
  useEffect(() => {
    const need = [...new Set(rows.map((r) => (locOf(r) === undefined ? addressQuery(r.address, r.place) : null)).filter((q): q is string => !!q))]
    if (!need.length) return
    let alive = true
    ;(async () => {
      const got: Record<string, LL | 0> = {}
      for (const q of need.slice(0, 10)) {
        const ll = await geocode(q)
        if (ll === 'unavailable') return
        got[q] = ll ?? 0
      }
      if (!alive) return
      setGeo((g) => { const n = { ...g, ...got }; try { localStorage.setItem(GEO, JSON.stringify(n)) } catch { /* 공간 없음 */ } return n })
    })()
    return () => { alive = false }
  }, [rows.map((r) => `${r.place}|${r.address}`).join(';'), locOf]) // eslint-disable-line react-hooks/exhaustive-deps

  const pts = useMemo(() => {
    const out: { ll: LL; label: string; id: string; name: string }[] = []
    const dj = place?.lat != null && place.lng != null ? { ll: [place.lat, place.lng] as LL, label: '🥋', name: '도장' } : null
    if (dj && page.word === '하원') out.push({ ...dj, id: 'dojang' })
    let n = 0
    for (const r of page.rows) {
      if (r.kind !== 'stop') continue
      n++
      const ll = locOf(r)
      if (ll) out.push({ ll, label: String(n), id: r.id, name: r.place || r.address })
    }
    if (dj && page.word === '등원') out.push({ ...dj, id: 'dojang-end' })
    return out
  }, [page, place, locOf])
  const missing = rows.filter((r) => !locOf(r))
  const key = pts.map((p) => p.ll.join(',')).join(';')

  // 도로 따라 선 (안 되면 직선)
  useEffect(() => {
    setRoad(null)
    if (pts.length < 2) return
    let alive = true
    roadPath(pts.map((p) => p.ll)).then((r) => { if (alive && r) setRoad(r.path) })
    return () => { alive = false }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!map) return
    const made: { remove(): void }[] = []
    if (pts.length > 1) made.push(map.polyline(road ?? pts.map((p) => p.ll), { color: page.word === '등원' ? '#e11d48' : '#2563eb', weight: 4, opacity: 0.7, dashed: !road }))
    pts.forEach((p) => {
      const cls = `${p.id === active ? 'mine' : ''} ${p.id.startsWith('dojang') ? 'passed' : ''}`
      const dj = p.id.startsWith('dojang')
      made.push(map.handle(p.ll, `<div class="map-stop ${cls}" style="cursor:${dj ? 'default' : 'grab'}"><span class="num">${p.label}</span><span class="nm">${esc(p.name)}</span></div>`, 26,
        dj ? { z: 800 } : { onTap: () => cbs.current.onPick(p.id), onMove: (ll) => cbs.current.onPlace(p.id, ll), z: p.id === active ? 950 : 900 }))
    })
    return () => made.forEach((x) => x.remove())
  }, [map, key, road, active, page.word, pickFor]) // eslint-disable-line react-hooks/exhaustive-deps

  // 지도 누르기: 위치 찍는 중이면 그 줄 위치로
  const cbs = useRef({ onPick, onPlace, pickFor })
  cbs.current = { onPick, onPlace, pickFor }
  useEffect(() => {
    if (!map) return
    map.onClick((lat, lng) => { const id = cbs.current.pickFor; if (id) cbs.current.onPlace(id, [lat, lng]) })
  }, [map])
  const pickRow = page.rows.findIndex((r) => r.id === pickFor)
  const pickNo = page.rows.slice(0, pickRow + 1).filter((r) => r.kind === 'stop').length
  const pickName = (() => { const r = page.rows[pickRow]; return r && r.kind === 'stop' ? r.place || r.address : '' })()

  const fitAll = useCallback(() => { map?.fit(pts.map((p) => p.ll)) }, [map, key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fitAll() }, [map, page.id, pts.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // 고르는 줄이 바뀌면 그 정류장으로
  useEffect(() => { const p = pts.find((x) => x.id === active); if (p && map) map.setView(p.ll, 16) }, [active]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={pickFor ? 'vac-map picking' : 'vac-map'} id="vac-map">
      {pickFor && pickRow >= 0 && (
        <div className="vac-pick-hint">
          <span className="grow">👆 지도를 눌러 <b>{pickNo}번 {pickName}</b> 위치를 찍어 주세요</span>
          <button className="small-btn" onClick={onCancelPick}>그만</button>
        </div>
      )}
      <div ref={box} className="vac-map-box" />
      <div className="row" style={{ alignItems: 'center', marginTop: 6 }}>
        <button className="small-btn" onClick={fitAll}>전체 보기</button>
        <span className="muted tiny grow">번호를 끌어서 옮기면 위치가 바뀌고, 누르면 그 줄로 가요. {page.word === '등원' ? '빨간 선' : '파란 선'} = 차 도는 순서</span>
      </div>
      {missing.length > 0 && (
        <div className="vac-missing">
          <span className="muted tiny">📍 위치를 못 찾은 곳 (눌러서 지도에 찍기):</span>
          {missing.map((r) => <button key={r.id} className="small-btn" onClick={() => onStartPick(r.id)}>{r.place || r.address}</button>)}
        </div>
      )}
    </div>
  )
}
