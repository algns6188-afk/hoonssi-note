import { createClient } from '@supabase/supabase-js'

// 공개용 주소·키 (로그인한 사람만 자기 권한만큼 데이터를 볼 수 있음)
export const SUPABASE_URL = 'https://gqgeduyjicntceotatku.supabase.co'
export const SUPABASE_KEY = 'sb_publishable_2kbeU_c-SYoC8Bz5Jrxucw_qJwEAq8Y'

export const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true }
})

/** 학부모는 이메일 대신 아이디로 가입 → 내부적으로 이메일 모양으로 바꿔 저장 */
export const PARENT_DOMAIN = 'parent.kangcheol.invalid'
export const loginEmail = (id: string): string => {
  const v = id.trim().toLowerCase()
  return v.includes('@') ? v : `${v}@${PARENT_DOMAIN}`
}

export type Role = 'admin' | 'staff' | 'parent' | 'kiosk'
export interface Member {
  user_id: string
  org_id: string
  role: Role
  display_name: string
  lang: string
}
export interface Student {
  id: string
  org_id: string
  name: string
  code: string
  group_name: string
  active: boolean
  created_at: string
}
export interface Attendance {
  id: string
  student_id: string
  kind: 'in' | 'out'
  at: string
  source: 'kiosk' | 'staff'
}
export interface TimelineItem {
  id: string
  kind: string
  summary: string
  student_id: string | null
  at: string
}
export interface Invite {
  code: string
  role: 'staff' | 'parent' | 'kiosk'
  student_ids: string[]
  label: string
  max_uses: number
  use_count: number
  expires_at: string
  created_at: string
}

/** 한국 시간 기준 오늘 0시 */
export function todayStartIso(): string {
  const now = new Date()
  const kst = new Date(now.getTime() + 9 * 3600_000)
  const d = Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600_000
  return new Date(d).toISOString()
}

export const hhmm = (iso: string): string =>
  new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })

/** 헷갈리는 글자(0,O,1,I) 뺀 초대 코드 */
export function makeCode(len = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const buf = new Uint32Array(len)
  crypto.getRandomValues(buf)
  return Array.from(buf, (n) => chars[n % chars.length]).join('')
}

/** 서버·네트워크 오류를 사용자가 알아들을 수 있는 말로 바꿔요. 모르는 오류는 원문을 그대로 보여 줘요. */
export function errText(e: unknown): string {
  const raw = e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : String(e ?? '')
  const code = e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code ?? '') : ''
  const m = raw.toLowerCase()
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|networkerror|network request failed|load failed|fetch failed|err_internet/.test(m))
    return '인터넷 연결이 끊겼어요. 연결을 확인하고 다시 해 주세요.'
  if (/jwt expired|invalid jwt|refresh token|auth session missing|not authenticated/.test(m) || code === 'PGRST301' || code === 'PGRST303')
    return '로그인이 만료됐어요. 화면을 새로고침하거나 다시 로그인해 주세요.'
  if (/row-level security|permission denied/.test(m) || code === '42501') return '이 작업을 할 권한이 없어요.'
  if (/duplicate key|unique constraint/.test(m) || code === '23505') return '이미 같은 내용이 있어요.'
  if (/foreign key/.test(m) || code === '23503') return '다른 기록과 연결돼 있어서 바꿀 수 없어요.'
  if (/not-null|null value in column/.test(m) || code === '23502') return '꼭 적어야 하는 칸이 비어 있어요.'
  if (/statement timeout|timed out|timeout/.test(m) || code === '57014') return '서버 응답이 늦어요. 잠시 뒤 다시 해 주세요.'
  if (/could not find the|schema cache|does not exist/.test(m) || ['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205'].includes(code))
    return `서버 설정이 아직 덜 끝났어요. 관리자에게 이 문구를 알려 주세요: ${raw.slice(0, 80)}`
  if (/non-2xx|internal server error|bad gateway|service unavailable|gateway timeout/.test(m)) return '서버에 잠깐 문제가 있어요. 잠시 뒤 다시 해 주세요.'
  return raw || '알 수 없는 문제가 생겼어요. 잠시 뒤 다시 해 주세요.'
}

/** 지우기: RLS로 막혀 0건이 지워져도 오류로 알려 줘요. 실패하면 사용자 말로 된 문구를, 성공하면 null. */
export async function deleteRows(q: PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<string | null> {
  const { data, error } = await q
  if (error) return errText(error)
  if (!data || !data.length) return '이미 지워졌거나 권한이 없어요. 새로고침해 보세요.'
  return null
}

/** 심사·체험용 데모 도장 계정 (가짜 데이터만 있는 별도 도장 — 실제 도장 데이터와 완전히 분리) */
export const DEMO = { admin: 'demo-admin', parent: 'demo-parent', pw: 'Kangcheol-Demo-2026!' }
export const isDemoEmail = (email: string | undefined | null): boolean =>
  !!email && [loginEmail(DEMO.admin), loginEmail(DEMO.parent)].includes(email.toLowerCase())
export async function enterDemo(who: 'admin' | 'parent'): Promise<string | null> {
  await supabase.auth.signOut().catch(() => {})
  const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(who === 'admin' ? DEMO.admin : DEMO.parent), password: DEMO.pw })
  return error ? error.message : null
}
