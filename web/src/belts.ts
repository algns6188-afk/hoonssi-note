/* 띠·급수: 유급자(색띠) / 유품(단)자(품·단) */

export const KUP = ['흰띠', '노란띠', '초록띠', '파란띠', '보라띠', '밤띠', '빨간띠', '국기원'] as const
/** 예전 이름 → 지금 이름 ('검빨띠'는 '국기원'으로 바뀜) */
export const normBelt = (b: string | null | undefined): string | null => (!b ? null : b === '검빨띠' ? '국기원' : b)
/** 띠 관리에서 유급자 쪽에도 같이 보여 줄 품 (국기원 다음 단계라 같이 정리) */
export const KUP_PLUS = '1품'
export const POOM = ['1품', '2품', '3품', '4품'] as const
export const DAN = ['1단', '2단', '3단', '4단'] as const
export const ALL_BELTS: string[] = [...KUP, ...POOM, ...DAN]
export type BeltKind = 'kup' | 'poom'

export const beltKind = (b0: string | null | undefined): BeltKind | null => {
  const b = normBelt(b0)
  return !b ? null : (KUP as readonly string[]).includes(b) ? 'kup' : /^\d+[품단]$/.test(b) ? 'poom' : null
}

/** 다음 띠 (심사 합격 후 한 단계 올리기). 국기원 → 1품, 4품 → 없음(단 전환은 직접), n단 → n+1단 */
export function nextBelt(b0: string | null | undefined): string | null {
  const b = normBelt(b0)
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
export function beltStyle(b0: string | null | undefined): { background: string; color: string; borderColor: string } {
  const b = normBelt(b0)
  const S: Record<string, [string, string, string?]> = {
    흰띠: ['#ffffff', '#111827', '#cbd5e1'], 노란띠: ['#facc15', '#422006'], 초록띠: ['#16a34a', '#fff'], 파란띠: ['#2563eb', '#fff'],
    보라띠: ['#7c3aed', '#fff'], 밤띠: ['#78350f', '#fff'], 빨간띠: ['#dc2626', '#fff'],
    // 국기원: 검·빨·검 / 1품: 검빨띠(반반) / 2품부터·단: 검은띠
    국기원: ['linear-gradient(180deg,#111827 0 33%,#dc2626 33% 67%,#111827 67%)', '#fff', '#111827'],
    '1품': ['linear-gradient(180deg,#dc2626 50%,#111827 50%)', '#fff', '#111827']
  }
  if (b && S[b]) { const [bg, c, bd] = S[b]; return { background: bg, color: c, borderColor: bd ?? 'transparent' } }
  if (b && (b.endsWith('품') || b.endsWith('단'))) return { background: '#111827', color: '#fff', borderColor: '#111827' }
  return { background: '#f1f5f9', color: '#64748b', borderColor: '#e2e8f0' }
}

/** 예전 칸(품·단 숫자, 급 숫자)만 있는 학생: 참고로 보여 줄 글 */
export function legacyBelt(s: { belt_poom?: number | null; belt_level?: number | null }): string {
  return [s.belt_poom ? `품·단 ${s.belt_poom}` : '', s.belt_level ? `${s.belt_level}급` : ''].filter(Boolean).join(' · ')
}
