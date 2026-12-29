/* 방학 차량표 → 학부모 문자용 텍스트
 *   1부 등원
 *
 *   01:20 이세현,김동우 자택 승차
 *   01:25 최민호 자택 승차
 * 등원은 승차, 하원은 하차. 하원 길에 태우는 다음 부 아이들(4번째 칸)은 그 부 등원 문자에 시간순으로 넣음 */
import { useMemo, useState } from 'react'
import { useKeep } from '../keep'
import type { VacName, VacPage } from '../hwpx'

const DAYS = ['월', '화', '수', '목', '금']
/** 차량표 시간은 12시간제(12:40 → 01:40 순). 8~11시는 오전, 12시·1~7시는 오후로 보고 순서를 맞춤 */
const tkey = (t: string): number => { const m = /(\d{1,2}):(\d{2})/.exec(t); if (!m) return 9999; const h = Number(m[1]); return ((h >= 8 && h <= 11) ? h : (h % 12) + 12) * 60 + Number(m[2]) }
const onDay = (days: string, d: string): boolean => !d || !days || days.split(/[,\s]+/).includes(d)

export function vacTexts(pages: VacPage[], day: string, showDays: boolean): { title: string; text: string }[] {
  const nm = (ns: VacName[]): string => ns.filter((n) => n.name.trim() && onDay(n.days, day)).map((n) => (showDays && !day && n.days ? `${n.name.trim()}(${n.days.replace(/,/g, '')})` : n.name.trim())).join(',')
  type Line = { time: string; text: string }
  const blocks = pages.map((p) => ({ key: `${p.no}부 ${p.word}`, lines: [] as Line[] }))
  const find = (key: string | null): { lines: Line[] } | undefined => (key ? blocks.find((b) => b.key === key.replace(/\s+/g, ' ').trim()) : undefined)
  pages.forEach((p, i) => {
    for (const r of p.rows) {
      if (r.kind !== 'stop' || !onDay(r.days, day)) continue
      const place = r.place.trim()
      const line = (names: string, act: string): string => [r.time, names, place ? `${place} ${act}` : act].filter(Boolean).join(' ')
      const a = nm(r.names)
      if (a) blocks[i].lines.push({ time: r.time, text: line(a, p.word === '등원' ? '승차' : '하차') })
      const b = nm(r.next)
      if (b) {
        const to = find(p.next) ?? blocks[i]   // 다음 부 등원 문자에 넣음 (없으면 이 문자에)
        to.lines.push({ time: r.time, text: line(b, '승차') + (to === blocks[i] && p.next ? ` (${p.next})` : '') })
      }
    }
  })
  return blocks.filter((b) => b.lines.length).map((b) => ({ title: b.key, text: `${b.key}\n\n${[...b.lines].sort((x, y) => tkey(x.time) - tkey(y.time)).map((l) => l.text).join('\n')}` }))
}

export default function VacText({ pages }: { pages: VacPage[] }): JSX.Element {
  const [day, setDay] = useKeep<string>('vac-text-day', '')
  const [showDays, setShowDays] = useKeep<boolean>('vac-text-days', true)
  const [copied, setCopied] = useState<string | null>(null)
  const list = useMemo(() => vacTexts(pages, day, showDays), [pages, day, showDays])
  const copy = async (key: string, t: string): Promise<void> => {
    try { await navigator.clipboard.writeText(t); setCopied(key); setTimeout(() => setCopied(null), 1800) } catch { prompt('아래 내용을 복사하세요', t) }
  }
  const all = list.map((b) => b.text).join('\n\n\n')
  return (
    <div className="card vac-text">
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <b className="grow">💬 학부모 문자용 텍스트</b>
        <button className="primary" disabled={!list.length} onClick={() => copy('all', all)}>{copied === 'all' ? '✓ 전체 복사됨' : '📋 전체 복사'}</button>
      </div>
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: '6px 10px' }}>
        <span className="small">요일</span>
        <div className="pills">
          <button className={!day ? 'pill on' : 'pill'} onClick={() => setDay('')}>모든 요일</button>
          {DAYS.map((d) => <button key={d} className={day === d ? 'pill on' : 'pill'} onClick={() => setDay(d)}>{d}</button>)}
        </div>
        {!day && <label className="inline small"><input type="checkbox" checked={showDays} onChange={(e) => setShowDays(e.target.checked)} /> 특정 요일만 타는 아이는 (화) 처럼 표시</label>}
      </div>
      <p className="muted tiny" style={{ margin: 0 }}>요일을 고르면 그날 타는 아이만 나와요. 하원 길에 태우는 다음 부 아이들은 그 부 등원에 시간순으로 들어가요. 부마다 복사해서 문자로 보내세요.</p>
      {!list.length && <p className="muted small">보낼 내용이 없어요.</p>}
      <div className="vac-text-list">
        {list.map((b) => (
          <div key={b.title} className="vac-text-block">
            <div className="row" style={{ alignItems: 'center' }}>
              <b className="grow">{b.title}</b>
              <button className="small-btn" onClick={() => copy(b.title, b.text)}>{copied === b.title ? '✓ 복사됨' : '📋 복사'}</button>
            </div>
            <pre>{b.text}</pre>
          </div>
        ))}
      </div>
    </div>
  )
}
