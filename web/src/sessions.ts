/* 요일별 부(시간대): 학생마다 기본 부(session_no) + 요일마다 다른 부(day_sessions) */

export const DOW = ['일', '월', '화', '수', '목', '금', '토']
export const SESSION_TIMES: Record<number, string> = {
  1: '14:00~15:00', 2: '15:30~16:30', 3: '17:00~18:00', 4: '18:00~19:00', 5: '19:00~21:00', 6: '21:00~22:00'
}

export interface SessionInfo {
  session_no: number | null
  session_label?: string
  attend_days?: string | null
  day_sessions?: Record<string, number> | null
}

const dowOf = (d: string): number => new Date(d + 'T00:00:00Z').getUTCDay()

/** 그날 이 학생이 오는 부 (요일별로 따로 정했으면 그 부, 아니면 기본 부) */
export function sessionOn(s: SessionInfo, date: string): number | null {
  const v = s.day_sessions?.[DOW[dowOf(date)]]
  return typeof v === 'number' && v > 0 ? v : s.session_no
}

/** 그날 오는 날인지 (출석 요일, 비어 있으면 평일) */
export function attendsOn(s: SessionInfo, date: string): boolean {
  const days = (s.attend_days ?? '').split(/[,\s]+/).filter(Boolean)
  return days.length ? days.includes(DOW[dowOf(date)]) : dowOf(date) > 0 && dowOf(date) < 6
}

/** "2부" 처럼 보여 줄 이름 (그날 기준) */
export function sessionNameOn(s: SessionInfo, date: string): string {
  const n = sessionOn(s, date)
  return n ? `${n}부` : s.session_label || ''
}

/** 요일마다 부가 다르면 "월1·수3" 처럼 짧게 (같으면 빈 문자열) */
export function daySessionSummary(s: SessionInfo): string {
  const m = s.day_sessions ?? {}
  const days = (s.attend_days ?? '').split(/[,\s]+/).filter(Boolean)
  const diff = days.filter((d) => typeof m[d] === 'number' && m[d] !== s.session_no)
  return diff.length ? days.map((d) => `${d}${m[d] ?? s.session_no ?? '-'}`).join('·') : ''
}

/** 지금 시각(한국)으로 진행 중이거나 곧 시작하는 부 */
export function currentSession(): number | null {
  const now = new Date(Date.now() + 9 * 3600_000)
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes()
  for (const [k, v] of Object.entries(SESSION_TIMES)) {
    const [a, b] = v.split('~').map((t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m })
    if (mins >= a - 20 && mins < b) return Number(k)
  }
  return null
}
