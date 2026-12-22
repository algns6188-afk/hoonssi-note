/* 한글 파일(.hwp / .hwpx)에서 방학 차량표 읽어 오기 — 브라우저 안에서만 읽고, 파일은 어디로도 보내지 않아요.
 * 표 모양: 맨 윗줄 "1부(02:00~03:00) 등원", 다음 줄 "시간 | 장소 | 이름 (| 2부 등원)", 그 아래 정류장 줄·구분 줄 */
import type { VacName, VacPage, VacRow } from './hwpx'

const WEEK = ['월', '화', '수', '목', '금', '토', '일']
const rid = (): string => Math.random().toString(36).slice(2, 10)

/* ---------- 압축 풀기 (브라우저 기본 기능) ---------- */
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  // 한글 파일은 압축 끝 뒤에 남는 바이트가 있어서 브라우저가 오류를 냄 → 풀린 데까지 씀
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const parts: Uint8Array[] = []
  let total = 0
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); total += value.length }
  } catch (e) { if (!total) throw e }
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

/* ---------- .hwp (예전 한글 형식: OLE 복합 파일) ---------- */
function readCfb(buf: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const sig = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
  if (!sig.every((b, i) => buf[i] === b)) throw new Error('한글(.hwp) 파일이 아니에요.')
  const ss = 1 << dv.getUint16(0x1e, true)
  const mss = 1 << dv.getUint16(0x20, true)
  const cutoff = dv.getUint32(0x38, true)
  const sec = (n: number): number => (n + 1) * ss
  const END = 0xfffffffe
  // FAT 위치 목록 (DIFAT)
  const fatSecs: number[] = []
  for (let i = 0; i < 109; i++) { const v = dv.getUint32(0x4c + i * 4, true); if (v < 0xfffffffa) fatSecs.push(v) }
  let dif = dv.getUint32(0x44, true)
  for (let guard = 0; dif < 0xfffffffa && guard < 10000; guard++) {
    for (let i = 0; i < ss / 4 - 1; i++) { const v = dv.getUint32(sec(dif) + i * 4, true); if (v < 0xfffffffa) fatSecs.push(v) }
    dif = dv.getUint32(sec(dif) + ss - 4, true)
  }
  const fat: number[] = []
  for (const s of fatSecs) for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(sec(s) + i * 4, true))
  const chain = (start: number, next: number[]): number[] => {
    const out: number[] = []
    for (let s = start; s !== END && s < next.length && out.length <= next.length; s = next[s]) out.push(s)
    return out
  }
  const readBig = (start: number, size?: number): Uint8Array => {
    const ids = chain(start, fat)
    const out = new Uint8Array(ids.length * ss)
    ids.forEach((s, i) => out.set(buf.subarray(sec(s), Math.min(sec(s) + ss, buf.length)), i * ss))
    return size === undefined ? out : out.subarray(0, size)
  }
  const dir = readBig(dv.getUint32(0x30, true))
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength)
  interface Ent { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const ents: Ent[] = []
  for (let o = 0; o + 128 <= dir.length; o += 128) {
    const nl = ddv.getUint16(o + 64, true)
    let name = ''
    for (let k = 0; k + 2 < nl; k += 2) name += String.fromCharCode(ddv.getUint16(o + k, true))
    ents.push({ name, type: dir[o + 66], left: ddv.getUint32(o + 68, true), right: ddv.getUint32(o + 72, true), child: ddv.getUint32(o + 76, true), start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) })
  }
  const root = ents[0]
  const mini = readBig(root.start, root.size)
  const minifat: number[] = []
  const mf = readBig(dv.getUint32(0x3c, true))
  const mfv = new DataView(mf.buffer, mf.byteOffset, mf.byteLength)
  if (dv.getUint32(0x40, true) > 0) for (let i = 0; i + 4 <= mf.length; i += 4) minifat.push(mfv.getUint32(i, true))
  const readStream = (e: Ent): Uint8Array => {
    if (e.size >= cutoff) return readBig(e.start, e.size)
    const ids = chain(e.start, minifat)
    const out = new Uint8Array(ids.length * mss)
    ids.forEach((s, i) => out.set(mini.subarray(s * mss, s * mss + mss), i * mss))
    return out.subarray(0, e.size)
  }
  // 이름 → 내용 ("BodyText/Section0" 처럼)
  const files = new Map<string, Uint8Array>()
  const walk = (id: number, prefix: string, depth: number): void => {
    if (id >= ents.length || id === 0xffffffff || depth > 64) return
    const e = ents[id]
    walk(e.left, prefix, depth + 1); walk(e.right, prefix, depth + 1)
    if (e.type === 2) files.set(prefix + e.name, readStream(e))
    else if (e.type === 1) walk(e.child, `${prefix}${e.name}/`, depth + 1)
  }
  walk(root.child, '', 0)
  return files
}

interface Cell { row: number; col: number; colSpan: number; rowSpan: number; paras: string[] }
interface Tbl { rows: number; cols: number; cells: Cell[] }

function paraText(d: Uint8Array): string {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  let s = ''
  for (let i = 0; i + 1 < d.length;) {
    const c = v.getUint16(i, true)
    if (c >= 32) { s += String.fromCharCode(c); i += 2; continue }
    if (c === 0 || c === 10 || c === 13 || (c >= 24 && c <= 31)) { if (c === 10) s += '\n'; i += 2; continue }
    if (c === 9) s += ' '
    i += 16   // 표·그림 같은 조절 문자 (8글자 크기)
  }
  return s
}

async function tablesFromHwp(buf: Uint8Array): Promise<Tbl[]> {
  const files = readCfb(buf)
  const fh = files.get('FileHeader')
  if (!fh) throw new Error('한글 파일 머리 정보가 없어요.')
  const props = new DataView(fh.buffer, fh.byteOffset, fh.byteLength).getUint32(36, true)
  if (props & 2) throw new Error('암호가 걸린 한글 파일은 못 읽어요. 한글에서 암호를 풀고 다시 저장해 주세요.')
  if (props & 4) throw new Error('배포용 문서는 못 읽어요. 한글에서 일반 문서로 저장해 주세요.')
  const secs = [...files.keys()].filter((k) => /^BodyText\/Section\d+$/.test(k)).sort((a, b) => Number(a.slice(16)) - Number(b.slice(16)))
  const out: Tbl[] = []
  for (const k of secs) {
    let data = files.get(k)!
    if (props & 1) data = await inflateRaw(data)
    const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
    let cur: Tbl | null = null, tblLevel = -1, cell: Cell | null = null, cellLevel = -1
    for (let i = 0; i + 4 <= data.length;) {
      const h = v.getUint32(i, true); i += 4
      const tag = h & 0x3ff, lvl = (h >> 10) & 0x3ff
      let size = h >>> 20
      if (size === 0xfff) { size = v.getUint32(i, true); i += 4 }
      const d = data.subarray(i, i + size); i += size
      if (cur && lvl <= tblLevel) { out.push(cur); cur = null; cell = null }
      if (tag === 71 && d.length >= 4 && String.fromCharCode(d[3], d[2], d[1], d[0]) === 'tbl ') {
        if (!cur) { cur = { rows: 0, cols: 0, cells: [] }; tblLevel = lvl; cell = null }
      } else if (tag === 77 && cur && lvl === tblLevel + 1 && d.length >= 8) {
        cur.rows = d[4] | (d[5] << 8); cur.cols = d[6] | (d[7] << 8)
      } else if (tag === 72 && cur && lvl === tblLevel + 1 && d.length >= 24) {
        const dd = new DataView(d.buffer, d.byteOffset, d.byteLength)
        cell = { col: dd.getUint16(8, true), row: dd.getUint16(10, true), colSpan: dd.getUint16(12, true) || 1, rowSpan: dd.getUint16(14, true) || 1, paras: [] }
        cur.cells.push(cell); cellLevel = lvl
      } else if (tag === 66 && cell && lvl === cellLevel) {
        cell.paras.push('')
      } else if (tag === 67 && cell && lvl === cellLevel + 1 && cell.paras.length) {
        cell.paras[cell.paras.length - 1] += paraText(d)
      }
    }
    if (cur) out.push(cur)
  }
  return out
}

/* ---------- .hwpx (새 한글 형식: zip + XML) ---------- */
async function unzip(buf: Uint8Array): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let e = buf.length - 22
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--
  if (e < 0) throw new Error('한글(.hwpx) 파일이 아니에요.')
  const n = v.getUint16(e + 10, true)
  let p = v.getUint32(e + 16, true)
  const out = new Map<string, Uint8Array>()
  for (let k = 0; k < n && v.getUint32(p, true) === 0x02014b50; k++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true)
    const nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true)
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nl))
    p += 46 + nl + xl + cl
    if (!/^Contents\/section\d+\.xml$/i.test(name)) continue
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true)
    const raw = buf.subarray(start, start + csize)
    out.set(name, method === 8 ? await inflateRaw(raw) : raw)
  }
  return out
}

async function tablesFromHwpx(buf: Uint8Array): Promise<Tbl[]> {
  const files = await unzip(buf)
  const out: Tbl[] = []
  const names = [...files.keys()].sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]))
  for (const k of names) {
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(files.get(k)!), 'application/xml')
    const tbls = [...doc.getElementsByTagNameNS('*', 'tbl')].filter((t) => !t.parentElement?.closest('tbl'))
    for (const t of tbls) {
      const cells: Cell[] = []
      for (const tc of [...t.getElementsByTagNameNS('*', 'tc')]) {
        if (tc.closest('tbl') !== t) continue
        const addr = tc.getElementsByTagNameNS('*', 'cellAddr')[0], span = tc.getElementsByTagNameNS('*', 'cellSpan')[0]
        const paras = [...tc.getElementsByTagNameNS('*', 'p')].filter((p) => p.closest('tbl') === t).map((p) => [...p.getElementsByTagNameNS('*', 't')].map((x) => x.textContent ?? '').join(''))
        cells.push({ row: Number(addr?.getAttribute('rowAddr') ?? 0), col: Number(addr?.getAttribute('colAddr') ?? 0), colSpan: Number(span?.getAttribute('colSpan') ?? 1), rowSpan: Number(span?.getAttribute('rowSpan') ?? 1), paras })
      }
      out.push({ rows: Number(t.getAttribute('rowCnt') ?? 0), cols: Number(t.getAttribute('colCnt') ?? 0), cells })
    }
  }
  return out
}

/* ---------- 표 → 차량표 쪽 ---------- */
const clean = (s: string): string => s.replace(/\s+/g, ' ').trim()
function normDays(s: string): string {
  const t = s.replace(/\s/g, '')
  const r = /^([월화수목금토일])[~\-]([월화수목금토일])$/.exec(t)
  if (r) { const a = WEEK.indexOf(r[1]), b = WEEK.indexOf(r[2]); if (a <= b) return WEEK.slice(a, b + 1).join(',') }
  const ds = t.split(/[,·.\/]/).filter((d) => WEEK.includes(d))
  return WEEK.filter((d) => ds.includes(d)).join(',')
}
function nameOf(p: string): VacName | null {
  const t = clean(p)
  if (!t) return null
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t)
  if (m && normDays(m[2])) return { name: m[1].trim(), days: normDays(m[2]) }
  return { name: t, days: '' }
}

export function pagesFromTables(tbls: Tbl[]): VacPage[] {
  const pages: VacPage[] = []
  for (const t of tbls) {
    const rows = new Map<number, Cell[]>()
    for (const c of t.cells) rows.set(c.row, [...(rows.get(c.row) ?? []), c])
    const order = [...rows.keys()].sort((a, b) => a - b)
    const txt = (c: Cell | undefined): string => clean((c?.paras ?? []).join(' '))
    const titleRow = order.find((r) => /\d+\s*부.*(등원|하원)/.test(txt(rows.get(r)![0])))
    if (titleRow === undefined) continue
    const tm = /(\d+)\s*부\s*(?:\(([^)]*)\))?\s*(등원|하원)/.exec(txt(rows.get(titleRow)![0]))
    if (!tm) continue
    const headRow = order.find((r) => r > titleRow && rows.get(r)!.some((c) => /^시간$/.test(txt(c))))
    const head = headRow !== undefined ? rows.get(headRow)!.sort((a, b) => a.col - b.col) : []
    const cols = Math.max(t.cols, ...t.cells.map((c) => c.col + c.colSpan))
    const nextCell = head.find((c) => c.col === 3)
    const word = tm[3] as '등원' | '하원'
    const page: VacPage = { id: rid(), no: Number(tm[1]), label: clean(tm[2] ?? ''), word, next: nextCell ? txt(nextCell) || null : word === '하원' && cols >= 4 ? `${Number(tm[1]) + 1}부 등원` : null, rows: [] }
    // 여러 줄을 합친 칸: 아래 줄은 그 칸 내용을 이어받음
    const covered = new Map<string, Cell>()
    for (const c of t.cells) for (let k = 1; k < c.rowSpan; k++) for (let j = 0; j < c.colSpan; j++) covered.set(`${c.row + k}:${c.col + j}`, c)
    for (const r of order) {
      if (r <= (headRow ?? titleRow)) continue
      const cs = rows.get(r)!.sort((a, b) => a.col - b.col)
      const last = [...page.rows].reverse().find((x) => x.kind === 'stop')
      if (cs.length === 1 && cs[0].colSpan >= Math.min(cols, 3)) {
        const s = txt(cs[0]); if (s) page.rows.push({ kind: 'sep', id: rid(), text: s })
        continue
      }
      const own = (col: number): Cell | undefined => cs.find((c) => c.col === col)
      const at = (col: number): string[] => ((own(col) ?? covered.get(`${r}:${col}`))?.paras ?? []).map(clean).filter(Boolean)
      // 장소 칸이 위 줄과 합쳐져 있으면 같은 정류장: 이름만 위 줄에 더함
      const blank = (col: number): boolean => at(col).length === 0
      if (last && last.kind === 'stop' && ((!own(1) && covered.has(`${r}:1`)) || (blank(0) && blank(1)))) {
        last.names.push(...at(2).map(nameOf).filter((x): x is VacName => !!x))
        last.next.push(...at(3).map(nameOf).filter((x): x is VacName => !!x))
        continue
      }
      const tp = at(0), pp = at(1)
      const tmm = tp.map((x) => /(\d{1,2})\s*:\s*(\d{2})/.exec(x)).find(Boolean)
      const time = tmm ? `${tmm[1].padStart(2, '0')}:${tmm[2]}` : ''
      const dayP = [...tp, ...pp].find((x) => /^\(([^)]*)\)$/.test(x) && normDays(x.slice(1, -1)))
      const addrP = pp.find((x) => /^\[.*\]$/.test(x))
      const row: VacRow = {
        kind: 'stop', id: rid(), time, days: dayP ? normDays(dayP.slice(1, -1)) : '',
        place: pp.filter((x) => x !== addrP && x !== dayP).join(' '), address: addrP ? addrP.slice(1, -1).trim() : '',
        names: at(2).map(nameOf).filter((x): x is VacName => !!x), next: at(3).map(nameOf).filter((x): x is VacName => !!x)
      }
      if (row.time || row.place || row.names.length || row.next.length) page.rows.push(row)
    }
    pages.push(page)
  }
  return pages
}

/** 파일 → 차량표 쪽들 */
export async function importVacFile(file: File): Promise<VacPage[]> {
  if (typeof DecompressionStream === 'undefined') throw new Error('이 브라우저는 한글 파일을 못 읽어요. 크롬이나 최신 사파리에서 해 주세요.')
  const buf = new Uint8Array(await file.arrayBuffer())
  const isZip = buf[0] === 0x50 && buf[1] === 0x4b
  const tbls = isZip ? await tablesFromHwpx(buf) : await tablesFromHwp(buf)
  const pages = pagesFromTables(tbls)
  if (!pages.length) throw new Error('차량표 모양의 표를 못 찾았어요. 표 맨 윗줄이 "1부(…) 등원"처럼 돼 있는지 봐 주세요.')
  return pages
}
