import { useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'

/* 형제자매·보호자 정보: 학생 관리·수납 검색에서 같이 씀 */

type Fam = { id: string; name: string; code?: string; siblings_note?: string | null }
type Contact = { name: string; phone: string; relation: string }
export interface Families { contacts: Map<string, Contact[]>; payers: Map<string, string[]>; sibs: Map<string, string[]> }

/** 형제자매 묶기: 보호자 전화번호가 같거나, 같은 학부모 계정에 연결됐거나, 같은 입금자명으로 기억된 학생끼리 */
export function useFamilies(all: Fam[]): Families {
  const [raw, setRaw] = useState<{ c: { student_id: string; name: string; phone: string; relation: string }[]; p: { student_id: string; name: string }[]; g: { student_id: string; user_id: string }[] }>({ c: [], p: [], g: [] })
  const ids = all.map((s) => s.id).join(',')
  useEffect(() => {
    Promise.all([
      supabase.from('student_contacts').select('student_id,name,phone,relation').order('sort'),
      supabase.from('payer_names').select('student_id,name'),
      supabase.from('guardians').select('student_id,user_id')
    ]).then(([c, p, g]) => setRaw({ c: (c.data as never[]) ?? [], p: (p.data as never[]) ?? [], g: (g.data as never[]) ?? [] }))
  }, [ids])
  return useMemo(() => {
    const contacts = new Map<string, { name: string; phone: string; relation: string }[]>()
    for (const c of raw.c) contacts.set(c.student_id, [...(contacts.get(c.student_id) ?? []), c])
    const payers = new Map<string, string[]>()
    for (const p of raw.p) payers.set(p.student_id, [...(payers.get(p.student_id) ?? []), p.name])
    // 같은 키를 가진 학생끼리 묶기 (union-find)
    const parent = new Map<string, string>()
    const find = (x: string): string => { while (parent.get(x) && parent.get(x) !== x) x = parent.get(x)!; return x }
    const join = (a: string, b: string): void => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(rb, ra) }
    const byKey = new Map<string, string>()
    const link = (key: string, sid: string): void => { const o = byKey.get(key); if (o) join(o, sid); else byKey.set(key, sid) }
    const known = new Set(all.map((s) => s.id))
    for (const c of raw.c) { const d = c.phone.replace(/\D/g, ''); if (d.length >= 10 && known.has(c.student_id)) link('p' + d, c.student_id) }
    for (const g of raw.g) if (known.has(g.student_id)) link('g' + g.user_id, g.student_id)
    // 학생 정보의 '형제자매' 메모에 다른 학생 이름(3글자 이상)이 적혀 있으면
    for (const s of all) if (s.siblings_note) for (const o of all) if (o.id !== s.id && o.name.length >= 3 && s.siblings_note.includes(o.name)) join(s.id, o.id)
    const groups = new Map<string, string[]>()
    for (const id of known) { const r = find(id); groups.set(r, [...(groups.get(r) ?? []), id]) }
    const sibs = new Map<string, string[]>()
    for (const g of groups.values()) if (g.length > 1) for (const id of g) sibs.set(id, g.filter((x) => x !== id))
    return { contacts, payers, sibs }
  }, [raw, all])
}


/** 검색어로 학생 찾기: 학생 이름·출석번호 + 보호자 이름·전화번호 + 입금자명 → 찾은 학생(direct)과 그 형제자매(sib) */
export function familySearch(q: string, all: Fam[], fam: Families): { direct: Set<string>; sib: Set<string> } {
  const ql = q.trim().toLowerCase(), qd = q.replace(/\D/g, '')
  const direct = new Set<string>(), sib = new Set<string>()
  if (!ql) return { direct, sib }
  for (const s of all) {
    const hit = s.name.toLowerCase().includes(ql) || (s.code ?? '') === q.trim()
      || (fam.contacts.get(s.id) ?? []).some((c) => (c.name && c.name.toLowerCase().includes(ql)) || (qd.length >= 4 && c.phone.replace(/\D/g, '').includes(qd)))
      || (fam.payers.get(s.id) ?? []).some((n) => n.toLowerCase().includes(ql))
    if (hit) direct.add(s.id)
  }
  for (const id of direct) for (const x of fam.sibs.get(id) ?? []) if (!direct.has(x)) sib.add(x)
  return { direct, sib }
}
