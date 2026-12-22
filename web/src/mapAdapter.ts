import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

/* 지도 공통 모듈: 네이버 지도를 먼저 쓰고, 안 되면(키·네트워크 문제) OpenStreetMap(Leaflet)으로 자동 전환 */

// 네이버 클라우드 Maps Client ID (공개용 값. 등록된 주소 https://algns6188-afk.github.io 에서만 작동)
const NAVER_CLIENT_ID = 'zc0mshtqki'

export type LL = [number, number]
export interface MarkerH { setPos(ll: LL): void; remove(): void }
export interface LineH { setPath(lls: LL[]): void; remove(): void }
export interface MapAdapter {
  kind: 'naver' | 'osm'
  setView(ll: LL, zoom: number): void
  fit(lls: LL[]): void
  marker(ll: LL, html: string, size: number, title?: string, z?: number, anchor?: [number, number]): MarkerH
  polyline(lls: LL[], o: { color: string; weight: number; dashed?: boolean; opacity?: number }): LineH
  polygon(lls: LL[], o: { fill: string; fillOpacity: number; stroke: string; weight: number; dashed?: boolean; strokeOpacity?: number }): LineH
  onClick(cb: (lat: number, lng: number) => void): void
  /** 끌어서 옮기거나 누를 수 있는 점 (구역 그리기용) */
  handle(ll: LL, html: string, size: number, o: { onMove?(ll: LL): void; onTap?(): void; z?: number }): MarkerH
  destroy(): void
}

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global { interface Window { naver?: any; navermap_authFailure?: () => void } }

let naverState: Promise<boolean> | null = null
function loadNaver(): Promise<boolean> {
  if (naverState) return naverState
  naverState = new Promise<boolean>((ok) => {
    if (window.naver?.maps) return ok(true)
    let done = false
    const finish = (v: boolean): void => { if (!done) { done = true; ok(v) } }
    // 키가 안 맞거나 주소 미등록: 지도를 이미 만들었으면 OpenStreetMap 으로 다시 그리게 알림
    window.navermap_authFailure = () => { naverFailed = true; finish(false); fallbackSubs.forEach((f) => f()) }
    const sc = document.createElement('script')
    sc.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${NAVER_CLIENT_ID}&submodules=geocoder`
    sc.onload = () => finish(!!window.naver?.maps)
    sc.onerror = () => finish(false)
    document.head.appendChild(sc)
    window.setTimeout(() => finish(!!window.naver?.maps), 8000)
  })
  return naverState
}
let naverFailed = false
const fallbackSubs = new Set<() => void>()
/** 네이버 인증이 나중에 실패했을 때 다시 그리기 */
export function onMapFallback(cb: () => void): () => void { fallbackSubs.add(cb); return () => fallbackSubs.delete(cb) }

/** 지도에서 빼기 (지도가 먼저 없어졌으면 네이버가 오류를 내서 화면이 멈추므로 조용히 넘김) */
const off = (o: any): void => { try { o.setMap(null) } catch { /* 지도가 이미 없음 */ } }

function naverMap(el: HTMLElement, center: LL, zoom: number): MapAdapter {
  const N = window.naver.maps
  const P = (ll: LL): any => new N.LatLng(ll[0], ll[1])
  const map = new N.Map(el, { center: P(center), zoom, zoomControl: true, zoomControlOptions: { position: N.Position.TOP_LEFT, style: N.ZoomControlStyle.SMALL }, scaleControl: false, mapDataControl: false })
  return {
    kind: 'naver',
    setView: (ll, z) => { map.setCenter(P(ll)); map.setZoom(z) },
    fit: (lls) => {
      if (!lls.length) return
      if (lls.length === 1) { map.setCenter(P(lls[0])); map.setZoom(16); return }
      const b = new N.LatLngBounds(P(lls[0]), P(lls[0]))
      for (const ll of lls) b.extend(P(ll))
      map.fitBounds(b, { top: 40, right: 30, bottom: 30, left: 30 })
      if (map.getZoom() > 16) map.setZoom(16)
    },
    marker: (ll, html, size, title, z, anchor) => {
      const a = anchor ?? [size / 2, size / 2]
      const m = new N.Marker({ position: P(ll), map, title, zIndex: z ?? 100, icon: { content: html, anchor: new N.Point(a[0], a[1]) } })
      return { setPos: (p) => m.setPosition(P(p)), remove: () => off(m) }
    },
    polyline: (lls, o) => {
      const l = new N.Polyline({ map, path: lls.map(P), strokeColor: o.color, strokeWeight: o.weight, strokeOpacity: o.opacity ?? 1, strokeStyle: o.dashed ? 'shortdash' : 'solid', strokeLineCap: 'round', strokeLineJoin: 'round' })
      return { setPath: (p) => l.setPath(p.map(P)), remove: () => off(l) }
    },
    polygon: (lls, o) => {
      const g = new N.Polygon({ map, paths: [lls.map(P)], fillColor: o.fill, fillOpacity: o.fillOpacity, strokeColor: o.stroke, strokeWeight: o.weight, strokeOpacity: o.strokeOpacity ?? 0.8, strokeStyle: o.dashed ? 'shortdash' : 'solid', clickable: false })
      return { setPath: (p) => g.setPaths([p.map(P)]), remove: () => off(g) }
    },
    onClick: (cb) => { N.Event.addListener(map, 'click', (e: any) => cb(e.coord.lat(), e.coord.lng())) },
    handle: (ll, html, size, o) => {
      const wrap = document.createElement('div'); wrap.innerHTML = html
      const node = (wrap.firstElementChild as HTMLElement | null) ?? wrap
      const m = new N.Marker({ position: P(ll), map, draggable: !!o.onMove, clickable: true, zIndex: o.z ?? 900, icon: { content: node, anchor: new N.Point(size / 2, size / 2) } })
      // 막 생긴 점은 0.5초 동안 누름을 무시해요: 폰에서 지도를 눌러 점을 찍으면 같은 손가락 터치가
      // 바로 그 자리에 생긴 점까지 눌러서 찍자마자 지워지는 일이 있어요.
      let dragged = Date.now() + 100, lastTap = 0
      const tap = (): void => { const now = Date.now(); if (now - dragged <= 400 || now - lastTap < 400) return; lastTap = now; o.onTap!() }
      if (o.onMove) N.Event.addListener(m, 'dragend', () => { dragged = Date.now(); const q = m.getPosition(); o.onMove!([q.lat(), q.lng()]) })
      if (o.onTap) {
        N.Event.addListener(m, 'click', tap)
        // 폰: 끌 수 있는 점은 네이버 지도가 터치를 가져가서 click 이 안 와요 → 짧게 콕 누른 걸 직접 알아봐요
        let sx = 0, sy = 0, st = 0
        node.addEventListener('touchstart', (e) => { const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now() }, { passive: true })
        node.addEventListener('touchend', (e) => { const t = e.changedTouches[0]; if (st && Date.now() - st < 500 && Math.hypot(t.clientX - sx, t.clientY - sy) < 10) tap(); st = 0 }, { passive: true })
      }
      return { setPos: (p) => m.setPosition(P(p)), remove: () => off(m) }
    },
    destroy: () => { try { map.destroy() } catch { /* 없음 */ } }
  }
}

function osmMap(el: HTMLElement, center: LL, zoom: number): MapAdapter {
  const map = L.map(el, { zoomControl: true, attributionControl: true }).setView(center, zoom)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(map)
  return {
    kind: 'osm',
    setView: (ll, z) => map.setView(ll, z),
    fit: (lls) => { if (lls.length) map.fitBounds(L.latLngBounds(lls), { padding: [30, 30], maxZoom: 16 }) },
    marker: (ll, html, size, title, z, anchor) => {
      const m = L.marker(ll, { icon: L.divIcon({ className: '', html, iconSize: anchor ? undefined : [size, size], iconAnchor: anchor ?? [size / 2, size / 2] }), zIndexOffset: z ?? 0 }).addTo(map)
      if (title) m.bindTooltip(title)
      return { setPos: (p) => m.setLatLng(p), remove: () => m.remove() }
    },
    polyline: (lls, o) => {
      const l = L.polyline(lls, { color: o.color, weight: o.weight, opacity: o.opacity ?? 1, dashArray: o.dashed ? '8 8' : undefined, interactive: false }).addTo(map)
      return { setPath: (p) => l.setLatLngs(p), remove: () => l.remove() }
    },
    polygon: (lls, o) => {
      const g = L.polygon(lls, { fillColor: o.fill, fillOpacity: o.fillOpacity, color: o.stroke, weight: o.weight, opacity: o.strokeOpacity ?? 0.8, dashArray: o.dashed ? '6 6' : undefined, interactive: false }).addTo(map)
      return { setPath: (p) => g.setLatLngs(p), remove: () => g.remove() }
    },
    onClick: (cb) => { map.on('click', (e: L.LeafletMouseEvent) => cb(e.latlng.lat, e.latlng.lng)) },
    handle: (ll, html, size, o) => {
      const m = L.marker(ll, { icon: L.divIcon({ className: '', html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] }), draggable: !!o.onMove, zIndexOffset: o.z ?? 900, bubblingMouseEvents: false }).addTo(map)
      if (o.onMove) m.on('dragend', () => { const q = m.getLatLng(); o.onMove!([q.lat, q.lng]) })
      const born = Date.now()
      if (o.onTap) m.on('click', (e) => { L.DomEvent.stopPropagation(e); if (Date.now() - born > 500) o.onTap!() })
      return { setPos: (p) => m.setLatLng(p), remove: () => m.remove() }
    },
    destroy: () => map.remove()
  }
}

/** 지도 만들기: 네이버 → 안 되면 OpenStreetMap */
export async function createMap(el: HTMLElement, center: LL, zoom: number): Promise<MapAdapter> {
  if (!naverFailed && (await loadNaver()) && !naverFailed) {
    try { return naverMap(el, center, zoom) } catch { naverFailed = true }
  }
  el.innerHTML = ''
  return osmMap(el, center, zoom)
}

/** 주소 → 위치 (네이버 Geocoding). 못 찾으면 null, 네이버 주소검색을 못 쓰면 'unavailable' */
export async function geocode(query: string): Promise<LL | null | 'unavailable'> {
  if (!(await loadNaver()) || !window.naver?.maps?.Service) return 'unavailable'
  const S = window.naver.maps.Service
  return new Promise((ok) => {
    const timer = window.setTimeout(() => ok('unavailable'), 8000)
    try {
      S.geocode({ query }, (status: unknown, res: any) => {
        clearTimeout(timer)
        if (status !== S.Status.OK) return ok('unavailable')
        const a = res?.v2?.addresses?.[0]
        ok(a ? [Number(a.y), Number(a.x)] : null)
      })
    } catch { clearTimeout(timer); ok('unavailable') }
  })
}

/** 위치 → 도로명 주소 (네이버). 못 찾으면 null */
export async function reverseGeocode(ll: LL): Promise<string | null> {
  if (!(await loadNaver()) || !window.naver?.maps?.Service) return null
  const N = window.naver.maps
  return new Promise((ok) => {
    const timer = window.setTimeout(() => ok(null), 8000)
    try {
      N.Service.reverseGeocode({ coords: new N.LatLng(ll[0], ll[1]), orders: [N.Service.OrderType.ROAD_ADDR, N.Service.OrderType.ADDR].join(',') }, (status: unknown, res: any) => {
        clearTimeout(timer)
        if (status !== N.Service.Status.OK) return ok(null)
        const a = res?.v2?.address
        ok(a?.roadAddress || a?.jibunAddress || null)
      })
    } catch { clearTimeout(timer); ok(null) }
  })
}

/** "경기도 안산시 단원구 원곡로 28" → "원곡로 28" (차량표에는 짧게) */
export const shortAddr = (a: string): string => a.replace(/^\S+(도|특별시|광역시|특별자치시|특별자치도)\s+/, '').replace(/^\S+시\s+/, '').replace(/^\S+[구군]\s+/, '').trim()

/** "원초로9 안산8차푸르지오" → "경기도 안산시 단원구 원초로 9" 처럼 검색용 주소 만들기 */
export function addressQuery(address: string, name: string): string | null {
  const src = `${address} ${name}`
  if (/경기|안산시/.test(address)) return address.trim()
  const m = /([가-힣][가-힣0-9]*?(?:로|길)(?:[0-9]+(?:번|안)?길)?)\s?([0-9]+(?:-[0-9]+)?)/.exec(src)
  return m ? `경기도 안산시 단원구 ${m[1]} ${m[2]}` : null
}

/** 정류장 순서대로 도로를 따라가는 경로 (무료 OSRM). 한 번 구하면 이 기기에 저장. 실패하면 null(직선으로 그림)
 *  idx[i] = i번째 정류장이 경로의 몇 번째 점인지 */
export async function roadPath(points: LL[]): Promise<{ path: LL[]; idx: number[] } | null> {
  if (points.length < 2) return null
  const key = 'kc-road-' + points.map((p) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`).join(';')
  try {
    const c = localStorage.getItem(key)
    if (c) return JSON.parse(c)
  } catch { /* 없음 */ }
  try {
    const coords = points.map((p) => `${p[1]},${p[0]}`).join(';')
    const ctl = new AbortController()
    const tm = window.setTimeout(() => ctl.abort(), 10000)
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`, { signal: ctl.signal })
    clearTimeout(tm)
    const j = await r.json()
    const line: [number, number][] = j?.routes?.[0]?.geometry?.coordinates
    if (!line?.length) return null
    const path: LL[] = line.map(([x, y]) => [y, x])
    // 각 정류장에 가장 가까운 경로 점 (앞에서부터 차례로)
    const idx: number[] = []
    let from = 0
    for (const p of points) {
      let best = from, bd = Infinity
      for (let i = from; i < path.length; i++) {
        const d = (path[i][0] - p[0]) ** 2 + (path[i][1] - p[1]) ** 2
        if (d < bd) { bd = d; best = i }
      }
      idx.push(best)
      from = best
    }
    const out = { path, idx }
    try { localStorage.setItem(key, JSON.stringify(out)) } catch { /* 저장 공간 없음 */ }
    return out
  } catch {
    return null
  }
}

/** 영역 안을 채우는 빗금(대각선) 선분들. spacing 은 대략 미터 */
export function hatchLines(poly: LL[], spacingM = 18): LL[][] {
  if (poly.length < 3) return []
  const lat0 = poly[0][0]
  const kx = Math.cos((lat0 * Math.PI) / 180) * 111320, ky = 110540   // 위경도 → 미터
  const pts = poly.map(([la, ln]) => [ln * kx, la * ky] as [number, number])
  const cs = pts.map(([x, y]) => y - x)
  const lo = Math.min(...cs), hi = Math.max(...cs)
  const out: LL[][] = []
  const step = Math.max(spacingM, (hi - lo) / 120)                     // 너무 많지 않게
  for (let c = lo + step / 2; c < hi; c += step) {
    const xs: number[] = []
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length]
      const f1 = y1 - x1 - c, f2 = y2 - x2 - c
      if ((f1 < 0) !== (f2 < 0)) { const t = f1 / (f1 - f2); xs.push(x1 + t * (x2 - x1)) }
    }
    xs.sort((a, b) => a - b)
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = xs[i], b = xs[i + 1]
      out.push([[(a + c) / ky, a / kx], [(b + c) / ky, b / kx]])
    }
  }
  return out
}

export interface Area { id: string; name: string; kind: 'ok' | 'no'; shape: 'line' | 'area'; points: LL[]; show_parents: boolean }
/** 운행 구역 그리기: 갈 수 있음 = 연초록 반투명, 못 감 = 빨간 빗금 + 점선 */
export function drawArea(map: MapAdapter, a: Area): { remove(): void }[] {
  const made: { remove(): void }[] = []
  if (a.points.length < 2) return made
  if (a.shape === 'line') {
    if (a.kind === 'ok') made.push(map.polyline(a.points, { color: '#5fbf6a', weight: 9, opacity: 0.4 }))
    else {
      made.push(map.polyline(a.points, { color: '#e2553b', weight: 7, opacity: 0.25 }))
      made.push(map.polyline(a.points, { color: '#e2553b', weight: 3, opacity: 0.9, dashed: true }))
    }
  } else if (a.points.length >= 3) {
    if (a.kind === 'ok') made.push(map.polygon(a.points, { fill: '#8fd694', fillOpacity: 0.18, stroke: '#5fae64', weight: 2, strokeOpacity: 0.55 }))
    else {
      made.push(map.polygon(a.points, { fill: '#e2553b', fillOpacity: 0.05, stroke: '#e2553b', weight: 2, dashed: true, strokeOpacity: 0.85 }))
      for (const seg of hatchLines(a.points)) made.push(map.polyline(seg, { color: '#e2553b', weight: 1.5, opacity: 0.45 }))
    }
  }
  return made
}
