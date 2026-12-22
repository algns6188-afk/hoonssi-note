/* 방학 차량표 ↔ 기존 차량표 비교: 같은 쪽(예: 1부 등원)끼리 놓고 새로 탄 아이·빠진 아이·장소/시간 바뀐 아이를 보여 줌 */
import { useMemo } from 'react'
import { pageTitle, type VacData, type VacName, type VacPage, type VacRow } from '../hwpx'

interface PlanLite { id: string; title: string; data: VacData }
type Stop = Extract<VacRow, { kind: 'stop' }>
const key = (n: string): string => n.replace(/\s/g, '')
const pname = (p: VacPage): string => `${p.no}부 ${p.word}`

/** 쪽에서 이름 → 정류장 줄 (다음 부 등원 칸은 따로) */
/** 같은 아이가 요일마다 다른 정류장·시간에 탈 수 있어서 줄 여러 개 */
function index(pg: VacPage | undefined): Map<string, { rows: Stop[]; n: VacName }> {
  const m = new Map<string, { rows: Stop[]; n: VacName }>()
  const add = (k: string, n: VacName, r: Stop): void => { const v = m.get(k); if (v) v.rows.push(r); else m.set(k, { rows: [r], n }) }
  for (const r of pg?.rows ?? []) {
    if (r.kind !== 'stop') continue
    for (const n of r.names) if (n.name.trim()) add(key(n.name), n, r)
    for (const n of r.next) if (n.name.trim()) add(key(n.name) + '#next', n, r)
  }
  return m
}
const uniq = (a: string[]): string[] => [...new Set(a.filter(Boolean))]
const where = (d: VacData, name: string, skip: VacPage): string[] =>
  d.pages.filter((p) => p !== skip && p.rows.some((r) => r.kind === 'stop' && [...r.names, ...r.next].some((n) => key(n.name) === key(name)))).map(pname)

export default function VacCompare({ plan, page, plans, compareId, onSelect, onImport, importing, onTake }: {
  plan: VacData; page: VacPage; plans: PlanLite[]; compareId: string | null
  onSelect: (id: string | null) => void; onImport: () => void; importing: boolean; onTake: (r: VacRow) => void
}): JSX.Element {
  const ref = plans.find((p) => p.id === compareId) ?? null
  const refPage = ref?.data.pages.find((p) => p.no === page.no && p.word === page.word)
  const sorted = [...plans].sort((a, b) => (a.data.kind === 'base' ? 0 : 1) - (b.data.kind === 'base' ? 0 : 1))

  const diff = useMemo(() => {
    if (!ref || !refPage) return null
    const a = index(page), b = index(refPage)
    const added: { n: VacName; from: string[] }[] = []
    const gone: { n: VacName; to: string[] }[] = []
    const moved: { n: VacName; from: string; to: string }[] = []
    const retimed: { n: VacName; from: string; to: string }[] = []
    for (const [k, v] of a) {
      const o = b.get(k)
      if (!o) { added.push({ n: v.n, from: where(ref.data, v.n.name, refPage) }); continue }
      const pa = uniq(v.rows.map((r) => r.place)), pb = uniq(o.rows.map((r) => r.place))
      const ta = uniq(v.rows.map((r) => r.time)).sort(), tb = uniq(o.rows.map((r) => r.time)).sort()
      if (!pa.some((x) => pb.some((y) => key(x) === key(y)))) moved.push({ n: v.n, from: pb.join('·') || '?', to: pa.join('·') || '?' })
      else if (ta.join() !== tb.join()) retimed.push({ n: v.n, from: tb.join('·'), to: ta.join('·') })
    }
    for (const [k, v] of b) if (!a.has(k)) gone.push({ n: v.n, to: where(plan, v.n.name, page) })
    return { added, gone, moved, retimed, goneKeys: new Set(gone.map((g) => key(g.n.name))), movedKeys: new Set([...moved, ...retimed].map((g) => key(g.n.name))) }
  }, [ref, refPage, page, plan])

  const nm = (n: VacName, cls = ''): JSX.Element => <>{<span className={cls}>{n.name}</span>}{n.days && <span className="r">({n.days})</span>}</>
  const tag = (n: VacName): string => (diff?.goneKeys.has(key(n.name)) ? 'gone' : diff?.movedKeys.has(key(n.name)) ? 'moved' : '')

  return (
    <div className="vac-cmp">
      <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
        <select className="grow" value={compareId ?? ''} onChange={(e) => onSelect(e.target.value || null)} aria-label="비교할 차량표">
          <option value="">비교할 차량표 고르기</option>
          {sorted.map((p) => <option key={p.id} value={p.id}>{p.data.kind === 'base' ? '📄 ' : ''}{p.title}</option>)}
        </select>
        <button className="small-btn" onClick={onImport} disabled={importing}>{importing ? '읽는 중…' : '📥 한글 파일'}</button>
      </div>
      {!ref ? (
        <p className="muted small">지금 쓰는 차량표 한글 파일을 불러오거나, 저장된 차량표를 골라 주세요.</p>
      ) : !refPage ? (
        <p className="muted small">'{ref.title}'에는 {pname(page)} 쪽이 없어요. (있는 쪽: {ref.data.pages.map(pname).join(', ')})</p>
      ) : diff && (
        <>
          <div className="vac-diff">
            {!diff.added.length && !diff.gone.length && !diff.moved.length && !diff.retimed.length && <p className="small" style={{ margin: 0 }}>✓ 기존과 같아요.</p>}
            {diff.added.length > 0 && <p><b className="d-add">새로 탐 {diff.added.length}</b> {diff.added.map((x, i) => <span key={i} className="d-item">{x.n.name}{x.from.length ? <em> (전: {x.from.join(', ')})</em> : <em> (처음)</em>}</span>)}</p>}
            {diff.gone.length > 0 && <p><b className="d-gone">빠짐 {diff.gone.length}</b> {diff.gone.map((x, i) => <span key={i} className="d-item">{x.n.name}<em>{x.to.length ? ` (→ ${x.to.join(', ')})` : ' (지금 표 어디에도 없음)'}</em></span>)}</p>}
            {diff.moved.length > 0 && <p><b className="d-move">장소 바뀜 {diff.moved.length}</b> {diff.moved.map((x, i) => <span key={i} className="d-item">{x.n.name}<em> ({x.from} → {x.to})</em></span>)}</p>}
            {diff.retimed.length > 0 && <p><b className="d-move">시간 바뀜 {diff.retimed.length}</b> {diff.retimed.map((x, i) => <span key={i} className="d-item">{x.n.name}<em> ({x.from} → {x.to})</em></span>)}</p>}
          </div>
          <div className="vac-prev vac-ref">
            <table>
              <thead>
                <tr><th colSpan={refPage.next !== null && refPage.word === '하원' ? 5 : 4} className="t">기존 · {pageTitle(refPage)} <span className={refPage.word === '등원' ? 'r' : 'b'}>{refPage.word}</span></th></tr>
                <tr><th>시간</th><th>장소</th><th>이름</th>{refPage.word === '하원' && refPage.next !== null && <th>{refPage.next}</th>}<th className="take" /></tr>
              </thead>
              <tbody>
                {refPage.rows.map((r) => r.kind === 'sep'
                  ? <tr key={r.id}><td colSpan={refPage.word === '하원' && refPage.next !== null ? 4 : 3} className="s">{r.text}</td><td className="take"><button className="small-btn" title="이 줄을 내 차량표에 넣기" onClick={() => onTake(r)}>＋</button></td></tr>
                  : (
                    <tr key={r.id}>
                      <td><b>{r.time}</b>{r.days && <div className="r">({r.days})</div>}</td>
                      <td><b>{r.place}</b>{r.address && <div className="a">[{r.address}]</div>}</td>
                      <td>{r.names.map((n, k) => <div key={k}>{nm(n, tag(n))}</div>)}</td>
                      {refPage.word === '하원' && refPage.next !== null && <td>{r.next.map((n, k) => <div key={k}>{nm(n)}</div>)}</td>}
                      <td className="take"><button className="small-btn" title="이 줄을 내 차량표에 넣기" onClick={() => onTake(r)}>＋</button></td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <p className="muted tiny" style={{ margin: '4px 0 0' }}><span className="gone">빨간 줄</span> = 지금 표에서 빠진 아이, <span className="moved">주황</span> = 장소·시간 바뀐 아이. ＋ 를 누르면 그 줄을 지금 쪽에 넣어요.</p>
          </div>
        </>
      )}
    </div>
  )
}
