/* 띠·급수: 유급자(색띠) / 유품(단)자(품·단) */

export const KUP = ['흰띠', '노란띠', '초록띠', '파란띠', '보라띠', '밤띠', '빨간띠', '검빨띠'] as const
export const POOM = ['1품', '2품', '3품', '4품'] as const
export const DAN = ['1단', '2단', '3단', '4단'] as const
export const ALL_BELTS: string[] = [...KUP, ...POOM, ...DAN]
export type BeltKind = 'kup' | 'poom'

export const beltKind = (b: string | null | undefined): BeltKind | null =>
  !b ? null : (KUP as readonly string[]).includes(b) ? 'kup' : /^\d+[품단]$/.test(b) ? 'poom' : null

/** 다음 띠 (심사 합격 후 한 단계 올리기). 검빨띠 → 1품, 4품 → 없음(단 전환은 직접), n단 → n+1단 */
export function nextBelt(b: string | null | undefined): string | null {
  if (!b) return '흰띠'
  const k = (KUP as readonly string[]).indexOf(b)
  if (k >= 0) return k < KUP.length - 1 ? KUP[k + 1] : '1품'
  const m = /^(\d+)([품단])$/.exec(b)
  if (!m) return null
  const n = Number(m[1]) + 1
  if (m[2] === '품') return n <= 4 ? `${n}품` : null
  return n <= 9 ? `${n}단` : null
}

/** 띠 색 (칩·점에 씀). [배경, 글자, 테두리] */
export function beltStyle(b: string | null | undefined): { background: string; color: string; borderColor: string } {
  const S: Record<string, [string, string, string?]> = {
    흰띠: ['#ffffff', '#111827', '#cbd5e1'], 노란띠: ['#facc15', '#422006'], 초록띠: ['#16a34a', '#fff'], 파란띠: ['#2563eb', '#fff'],
    보라띠: ['#7c3aed', '#fff'], 밤띠: ['#78350f', '#fff'], 빨간띠: ['#dc2626', '#fff'],
    검빨띠: ['linear-gradient(90deg,#111827 50%,#dc2626 50%)', '#fff', '#111827']
  }
  if (b && S[b]) { const [bg, c, bd] = S[b]; return { background: bg, color: c, borderColor: bd ?? 'transparent' } }
  if (b && b.endsWith('품')) return { background: 'linear-gradient(180deg,#dc2626 50%,#111827 50%)', color: '#fff', borderColor: '#111827' }
  if (b && b.endsWith('단')) return { background: '#111827', color: '#fff', borderColor: '#111827' }
  return { background: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' }
}

/** 예전 칸(품·단 숫자, 급 숫자)만 있는 학생: 참고로 보여 줄 글 */
export function legacyBelt(s: { belt_poom?: number | null; belt_level?: number | null }): string {
  return [s.belt_poom ? `품·단 ${s.belt_poom}` : '', s.belt_level ? `${s.belt_level}급` : ''].filter(Boolean).join(' · ')
}
