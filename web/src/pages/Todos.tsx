import { useCallback, useEffect, useState } from 'react'
import { supabase, errText, type Member, deleteRows } from '../supabase'
import { useKeep } from '../keep'

/* 할 일 · 메모 — 도장 공통(관장·사범 모두) / 개인(본인만). 바로 등록 또는 AI로 분석·요약해서 등록 */

export interface Todo {
  id: string; org_id: string; owner: string | null; kind: 'todo' | 'memo'; title: string; body: string
  due: string | null; done: boolean; done_at: string | null; done_by: string | null; pinned: boolean; source: string
  created_by: string | null; created_at: string
}
type Scope = 'shared' | 'mine'
interface AiMemo { title: string; summary: string; todos: { title: string; due: string | null }[] }

const kstToday = (): string => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
const dday = (due: string): { t: string; cls: string } => {
  const d = Math.round((Date.parse(due) - Date.parse(kstToday())) / 86400_000)
  return d < 0 ? { t: `${-d}일 지남`, cls: 'late' } : d === 0 ? { t: '오늘까지', cls: 'today' } : d <= 3 ? { t: `D-${d}`, cls: 'soon' } : { t: `${Number(due.slice(5, 7))}/${Number(due.slice(8))}까지`, cls: '' }
}
const when = (iso: string): string => new Date(iso).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric' })

/** 사이드 메뉴 배지용: 내가 볼 수 있는 안 끝난 할 일 수 */
export function useOpenTodoCount(): number {
  const [n, setN] = useState(0)
  const load = useCallback(async () => {
    const { count, error } = await supabase.from('dojang_todos').select('id', { count: 'exact', head: true }).eq('kind', 'todo').eq('done', false)
    setN(error ? 0 : count ?? 0)
  }, [])
  useEffect(() => {
    load()
    const ch = supabase.channel('todo-count-' + Math.random().toString(36).slice(2)).on('postgres_changes', { event: '*', schema: 'public', table: 'dojang_todos' }, () => load()).subscribe()
    return () => void supabase.removeChannel(ch)
  }, [load])
  return n
}

export default function TodosTab({ member }: { member: Member }): JSX.Element {
  const [items, setItems] = useState<Todo[] | null>(null)
  const [names, setNames] = useState<Record<string, string>>({})
  const [filter, setFilter] = useKeep<'all' | Scope>('todo-filter', 'all')
  const [showDone, setShowDone] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)   // 지금 고치는 할 일 id
  const [ticked, setTicked] = useState<Set<string>>(new Set())   // 체크만 해 둔 것 → [완료] 눌러야 완료로 넘어감
  const [err, setErr] = useState<string | null>(null)

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('dojang_todos').select('*').order('created_at', { ascending: false }).limit(500)
    if (error) { setErr(/dojang_todos/.test(error.message) ? 'v29' : errText(error)); return }
    setItems((data as Todo[]) ?? [])
  }, [])
  useEffect(() => {
    load()
    supabase.from('members').select('user_id,display_name').then(({ data }) =>
      setNames(Object.fromEntries(((data as { user_id: string; display_name: string }[]) ?? []).map((m) => [m.user_id, m.display_name]))))
    const ch = supabase.channel('todos-' + Math.random().toString(36).slice(2)).on('postgres_changes', { event: '*', schema: 'public', table: 'dojang_todos' }, () => load()).subscribe()
    return () => void supabase.removeChannel(ch)
  }, [load])

  if (err === 'v29') return <p className="notice">할 일은 Supabase에서 <b>schema-v29-todos.sql</b> 을 실행한 뒤 쓸 수 있어요.</p>
  if (!items) return <p className="center muted">불러오는 중…</p>

  const inScope = (t: Todo): boolean => filter === 'all' || (filter === 'shared' ? !t.owner : t.owner === member.user_id)
  const todos = items.filter((t) => t.kind === 'todo' && inScope(t))
  // ⭐ 중요 표시가 맨 위, 나머지는 오래된 것부터 (최근 것이 아래)
  const open = todos.filter((t) => !t.done).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.created_at.localeCompare(b.created_at))
  const done = todos.filter((t) => t.done).sort((a, b) => (b.done_at ?? '').localeCompare(a.done_at ?? ''))
  const memos = items.filter((t) => t.kind === 'memo' && inScope(t)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.created_at.localeCompare(b.created_at))
  const count = (s: 'all' | Scope): number => items.filter((t) => t.kind === 'todo' && !t.done && (s === 'all' || (s === 'shared' ? !t.owner : t.owner === member.user_id))).length

  const upd = async (t: Todo, patch: Partial<Todo>): Promise<void> => {
    setItems((xs) => xs?.map((x) => (x.id === t.id ? { ...x, ...patch } : x)) ?? null)
    const { error } = await supabase.from('dojang_todos').update(patch).eq('id', t.id)
    if (error) { alert('실패: ' + errText(error)); load() }
  }
  const del = async (t: Todo): Promise<void> => {
    if (!window.confirm(`"${t.title}" 을(를) 지울까요?`)) return
    setItems((xs) => xs?.filter((x) => x.id !== t.id) ?? null)
    const fail = await deleteRows(supabase.from('dojang_todos').delete().eq('id', t.id).select('id'))
    if (fail) { alert('지우지 못했어요: ' + fail); load() }
  }
  const scopeChip = (t: Todo): JSX.Element => t.owner
    ? <span className="chip todo-mine">🙋 {t.owner === member.user_id ? '나' : names[t.owner] ?? '개인'}</span>
    : <span className="chip todo-shared">🏫 공통</span>

  return (
    <div className="page todos">

      <div className="pills">
        {([['all', '전체'], ['shared', '🏫 도장 공통'], ['mine', `🙋 내 할 일 (${member.role === 'admin' ? '관장' : '사범'})`]] as const).map(([k, l]) => (
          <button key={k} className={filter === k ? 'pill on' : 'pill'} onClick={() => setFilter(k)}>{l}<span className="pill-count">{count(k)}</span></button>
        ))}
      </div>

      <div className="todo-cols">
        <div className="todo-left">
        <section className="card todo-card">
          <h3>✅ 할 일 <span className="muted small">{open.length}개</span> <span className="muted tiny todo-hint">☆ 누르면 맨 위로</span></h3>
          {open.length === 0 && <p className="muted small">남은 할 일이 없어요 🎉</p>}
          {ticked.size > 0 && (
            <div className="todo-donebar">
              <span>✓ {ticked.size}개</span>
              <button className="primary" onClick={async () => {
                const ids = [...ticked]
                setTicked(new Set())
                setItems((xs) => xs?.map((x) => (ids.includes(x.id) ? { ...x, done: true, done_at: new Date().toISOString(), done_by: member.user_id } : x)) ?? null)
                const { error } = await supabase.from('dojang_todos').update({ done: true }).in('id', ids)
                if (error) { alert('실패: ' + errText(error)); load() }
              }}>완료로 옮기기</button>
              <button className="ghost small-btn" onClick={() => setTicked(new Set())}>체크 풀기</button>
            </div>
          )}
          <ul className="todo-list">
            {open.map((t) => (
              editing === t.id ? (
                <li key={t.id} className="editing">
                  <EditForm t={t} me={member.user_id} onCancel={() => setEditing(null)} onSave={async (patch) => { await upd(t, patch); setEditing(null) }} />
                </li>
              ) : (
              <li key={t.id} className={`${t.pinned ? 'pinned' : ''} ${ticked.has(t.id) ? 'ticked' : ''}`}>
                <input type="checkbox" checked={ticked.has(t.id)} aria-label="체크"
                  onChange={() => { const n = new Set(ticked); n.has(t.id) ? n.delete(t.id) : n.add(t.id); setTicked(n) }} />
                <button className={`star ${t.pinned ? 'on' : ''}`} title={t.pinned ? '중요 표시 끄기' : '중요 (맨 위로)'} onClick={() => upd(t, { pinned: !t.pinned })}>{t.pinned ? '★' : '☆'}</button>
                <div className="grow">
                  <span className="todo-title" onClick={() => setEditing(t.id)}>{t.title}</span>
                  <div className="todo-meta">
                    {scopeChip(t)}
                    {t.due && <span className={`chip due ${dday(t.due).cls}`}>{dday(t.due).t}</span>}
                    {t.source === 'ai' && <span className="chip">✨ AI</span>}
                    <span className="muted tiny">{when(t.created_at)}{t.created_by && t.created_by !== member.user_id && names[t.created_by] ? ` · ${names[t.created_by]}` : ''}</span>
                  </div>
                </div>
                <div className="todo-actions">
                  <button className="act-btn" onClick={() => setEditing(t.id)}>✏️ 수정</button>
                  <button className="act-btn danger" onClick={() => del(t)}>🗑 삭제</button>
                </div>
              </li>
              )
            ))}
          </ul>
          {done.length > 0 && (
            <>
              <button className="ghost small-btn" onClick={() => setShowDone(!showDone)}>{showDone ? '▲' : '▼'} 완료한 일 {done.length}개</button>
              {showDone && (
                <ul className="todo-list done">
                  {done.slice(0, 50).map((t) => (
                    <li key={t.id}>
                      <input type="checkbox" checked onChange={() => upd(t, { done: false })} aria-label="되돌리기" />
                      <div className="grow">
                        <span className="todo-title">{t.title}</span>
                        <div className="todo-meta">{scopeChip(t)}<span className="muted tiny">{t.done_at ? when(t.done_at) : ''} 완료{t.done_by && names[t.done_by] ? ` · ${names[t.done_by]}` : ''}</span></div>
                      </div>
                      <button aria-label="닫기" className="ghost small-btn danger" onClick={() => del(t)}>✕</button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        <Composer member={member} onAdded={load} />
        </div>

        <section className="card todo-card">
          <h3>📝 메모 <span className="muted small">{memos.length}개</span></h3>
          {memos.length === 0 && <p className="muted small">메모가 없어요.</p>}
          <div className="memo-list">
            {memos.map((m) => <MemoCard key={m.id} m={m} me={member.user_id} chip={scopeChip(m)} onPin={() => upd(m, { pinned: !m.pinned })} onDel={() => del(m)} onSave={(patch) => upd(m, patch)} />)}
          </div>
        </section>
      </div>
    </div>
  )
}

function MemoCard({ m, me, chip, onPin, onDel, onSave }: { m: Todo; me: string; chip: JSX.Element; onPin(): void; onDel(): void; onSave(patch: Partial<Todo>): Promise<void> }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [edit, setEdit] = useState(false)
  const long = m.body.length > 160 || m.body.split('\n').length > 5
  if (edit) return <div className="memo-item editing"><EditForm t={m} me={me} onCancel={() => setEdit(false)} onSave={async (p) => { await onSave(p); setEdit(false) }} /></div>
  return (
    <div className={`memo-item ${m.pinned ? 'pinned' : ''}`}>
      <div className="row">
        <button className={`star ${m.pinned ? 'on' : ''}`} title={m.pinned ? '중요 표시 끄기' : '중요 (맨 위로)'} onClick={onPin}>{m.pinned ? '★' : '☆'}</button>
        <b className="grow" onClick={() => setEdit(true)}>{m.title}</b>
        <button className="act-btn" onClick={() => setEdit(true)}>✏️ 수정</button>
        <button className="act-btn danger" onClick={onDel}>🗑 삭제</button>
      </div>
      {m.body && <div className={`memo-body ${long && !open ? 'clip' : ''}`}>{m.body}</div>}
      {long && <button className="ghost small-btn" onClick={() => setOpen(!open)}>{open ? '접기' : '더 보기'}</button>}
      <div className="todo-meta">{chip}{m.source === 'ai' && <span className="chip">✨ AI 요약</span>}<span className="muted tiny">{when(m.created_at)}</span></div>
    </div>
  )
}

/* ---------------- 고치기 (할 일·메모 공통) ---------------- */

function EditForm({ t, me, onSave, onCancel }: { t: Todo; me: string; onSave(patch: Partial<Todo>): Promise<void>; onCancel(): void }): JSX.Element {
  const [title, setTitle] = useState(t.title)
  const [body, setBody] = useState(t.body)
  const [due, setDue] = useState(t.due ?? '')
  const [mine, setMine] = useState(!!t.owner)
  const [busy, setBusy] = useState(false)
  const canScope = !t.owner || t.owner === me   // 남의 개인 할 일은 범위를 못 바꿈
  const save = async (): Promise<void> => {
    if (!title.trim()) return
    setBusy(true)
    await onSave({
      title: title.trim(), ...(t.kind === 'memo' ? { body } : { due: due || null }),
      ...(canScope ? { owner: mine ? me : null } : {})
    })
    setBusy(false)
  }
  return (
    <div className="edit-form" onKeyDown={(e) => { if (e.key === 'Escape') onCancel() }}>
      <label>{t.kind === 'memo' ? '제목' : '할 일'}
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && t.kind === 'todo') void save() }} />
      </label>
      {t.kind === 'memo'
        ? <label>내용<textarea rows={Math.min(10, Math.max(3, body.split('\n').length + 1))} value={body} onChange={(e) => setBody(e.target.value)} /></label>
        : (
          <label>기한 <span className="muted tiny">(없으면 비워 두세요)</span>
            <div className="row"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} />{due && <button className="ghost small-btn" onClick={() => setDue('')}>기한 지우기</button>}</div>
          </label>
        )}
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

/* ---------------- 적는 곳: 바로 등록 / AI로 정리해서 등록 ---------------- */

function Composer({ member, onAdded }: { member: Member; onAdded(): Promise<void> }): JSX.Element {
  const [text, setText] = useState('')
  const [scope, setScope] = useKeep<Scope>('todo-scope', 'shared')
  const [due, setDue] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [ai, setAi] = useState<(AiMemo & { pick: boolean[]; keepMemo: boolean }) | null>(null)
  const owner = scope === 'mine' ? member.user_id : null
  const base = { org_id: member.org_id, owner }

  const insert = async (rows: object[], done: string): Promise<void> => {
    setBusy(true)
    const { error } = await supabase.from('dojang_todos').insert(rows)
    setBusy(false)
    if (error) return setMsg({ ok: false, t: /dojang_todos/.test(error.message) ? 'Supabase에서 schema-v29-todos.sql 을 먼저 실행해 주세요.' : '등록 실패: ' + errText(error) })
    setText(''); setDue(''); setAi(null)
    setMsg({ ok: true, t: done })
    window.setTimeout(() => setMsg(null), 2500)
    await onAdded()
  }
  const lines = text.split('\n').map((l) => l.replace(/^\s*([-•*·]|\d+[.)]|\[ ?\])\s*/, '').trim()).filter(Boolean)
  const addTodos = (): Promise<void> => insert(lines.map((title) => ({ ...base, kind: 'todo', title: title.slice(0, 200), due: due || null })), `✅ 할 일 ${lines.length}개를 등록했어요.`)
  const addMemo = (): Promise<void> => {
    const first = lines[0] ?? ''
    return insert([{ ...base, kind: 'memo', title: first.slice(0, 40) + (first.length > 40 ? '…' : ''), body: lines.length > 1 || first.length > 40 ? text.trim() : '' }], '📝 메모를 등록했어요.')
  }
  const analyze = async (): Promise<void> => {
    setBusy(true); setMsg({ ok: true, t: '✨ AI가 정리하는 중…' })
    const { data, error } = await supabase.functions.invoke('assistant', { body: { action: 'memo_ai', text } })
    let e = (data as { error?: string } | null)?.error
    if (error) {
      const ctx = (error as { context?: Response }).context
      const j = ctx ? await ctx.json().catch(() => null) : null
      e = j?.error ?? errText(error)
    }
    setBusy(false)
    if (e) return setMsg({ ok: false, t: e === 'no_api_key' || /401|expired|invalid.*key/i.test(e) ? 'AI 키가 없거나 만료됐어요. "바로 등록"은 그대로 쓸 수 있어요. (Supabase 비밀값 ANTHROPIC_API_KEY 또는 OPENAI_API_KEY)' : 'AI 정리 실패: ' + e })
    const r = (data as { result: AiMemo }).result
    setMsg(null)
    setAi({ ...r, pick: r.todos.map(() => true), keepMemo: true })
  }
  const saveAi = (): Promise<void> => {
    if (!ai) return Promise.resolve()
    const rows: object[] = []
    if (ai.keepMemo) rows.push({ ...base, kind: 'memo', title: ai.title.slice(0, 80), body: `${ai.summary.trim()}\n\n── 원문 ──\n${text.trim()}`, source: 'ai' })
    ai.todos.forEach((t, i) => { if (ai.pick[i] && t.title.trim()) rows.push({ ...base, kind: 'todo', title: t.title.trim().slice(0, 200), due: t.due && /^\d{4}-\d{2}-\d{2}$/.test(t.due) ? t.due : null, source: 'ai' }) })
    if (!rows.length) return Promise.resolve(setMsg({ ok: false, t: '등록할 것을 하나 이상 골라 주세요.' }))
    return insert(rows, `✨ ${ai.keepMemo ? '요약 메모 1개' : ''}${ai.keepMemo && rows.length > 1 ? ' + ' : ''}${rows.length - (ai.keepMemo ? 1 : 0) ? `할 일 ${rows.length - (ai.keepMemo ? 1 : 0)}개` : ''}를 등록했어요.`)
  }

  return (
    <section className="card composer">
      <div className="seg">
        <button className={scope === 'shared' ? 'on' : ''} onClick={() => setScope('shared')}>🏫 도장 공통</button>
        <button className={scope === 'mine' ? 'on' : ''} onClick={() => setScope('mine')}>🙋 나만 보기</button>
      </div>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)}
        placeholder={'할 일이나 메모를 적으세요.\n· 할 일로 등록: 한 줄에 하나씩 (여러 줄이면 여러 개)\n· AI로 정리: 회의 내용·통화 메모처럼 길게 적어도 요약 + 할 일로 나눠 줘요'} />
      <div className="row wrap composer-actions">
        <label className="due-pick">📅 <input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        <button className="primary" disabled={busy || !lines.length} onClick={addTodos}>+ 할 일로 등록{lines.length > 1 ? ` (${lines.length}개)` : ''}</button>
        <button disabled={busy || !lines.length} onClick={addMemo}>📝 메모로 바로 등록</button>
        <button className="ai-btn" disabled={busy || text.trim().length < 5} onClick={analyze}>✨ AI로 분석·요약해서 등록</button>
      </div>
      <p className="muted tiny">{scope === 'shared' ? '도장 공통: 관장·사범 모두 보고 체크할 수 있어요.' : '나만 보기: 다른 사람(관장 포함)에게는 보이지 않아요.'}</p>
      {msg && <div className={msg.ok ? 'notice-ok small' : 'error'}>{msg.t}</div>}

      {ai && (
        <div className="ai-preview">
          <b>✨ AI 정리 결과 — 확인하고 등록하세요</b>
          <label className="check"><input type="checkbox" checked={ai.keepMemo} onChange={(e) => setAi({ ...ai, keepMemo: e.target.checked })} /> 요약 메모로 저장 (원문도 같이 보관)</label>
          {ai.keepMemo && (
            <>
              <input value={ai.title} onChange={(e) => setAi({ ...ai, title: e.target.value })} />
              <textarea rows={Math.min(8, ai.summary.split('\n').length + 1)} value={ai.summary} onChange={(e) => setAi({ ...ai, summary: e.target.value })} />
            </>
          )}
          <div className="small"><b>할 일 {ai.todos.length}개</b>{ai.todos.length === 0 && <span className="muted"> — 메모 안에 할 일이 없어요</span>}</div>
          <ul className="todo-list">
            {ai.todos.map((t, i) => (
              <li key={i}>
                <input type="checkbox" checked={ai.pick[i]} onChange={(e) => { const p = [...ai.pick]; p[i] = e.target.checked; setAi({ ...ai, pick: p }) }} />
                <input className="grow" value={t.title} onChange={(e) => { const ts = [...ai.todos]; ts[i] = { ...t, title: e.target.value }; setAi({ ...ai, todos: ts }) }} />
                <input type="date" value={t.due ?? ''} onChange={(e) => { const ts = [...ai.todos]; ts[i] = { ...t, due: e.target.value || null }; setAi({ ...ai, todos: ts }) }} />
              </li>
            ))}
          </ul>
          <div className="row">
            <button className="primary grow" disabled={busy} onClick={saveAi}>{scope === 'shared' ? '🏫 도장 공통으로' : '🙋 나만 보기로'} 등록</button>
            <button className="ghost" onClick={() => setAi(null)}>취소</button>
          </div>
        </div>
      )}
    </section>
  )
}
