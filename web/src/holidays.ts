import { supabase } from './supabase'

/* 대한민국 공휴일
   - 날짜가 정해진 공휴일 + 음력 공휴일(설날·부처님오신날·추석, 한국천문연구원 음력 기준 표)
   - 대체공휴일은 법(관공서의 공휴일에 관한 규정) 규칙대로 자동 계산
   - 임시공휴일·선거일·새로 생긴 공휴일은 서버 표(kr_holidays)에서 받아 합침 — 서버가 매일 공개 공휴일 달력을 읽어 자동으로 채워요 */

// [설날, 부처님오신날, 추석] (양력)
const LUNAR: Record<number, [string, string, string]> = {
  2020: ['01-25', '04-30', '10-01'], 2021: ['02-12', '05-19', '09-21'], 2022: ['02-01', '05-08', '09-10'], 2023: ['01-22', '05-27', '09-29'],
  2024: ['02-10', '05-15', '09-17'], 2025: ['01-29', '05-05', '10-06'], 2026: ['02-17', '05-24', '09-25'], 2027: ['02-07', '05-13', '09-15'],
  2028: ['01-27', '05-02', '10-03'], 2029: ['02-13', '05-20', '09-22'], 2030: ['02-03', '05-09', '09-12'], 2031: ['01-23', '05-28', '10-01'],
  2032: ['02-11', '05-16', '09-19'], 2033: ['01-31', '05-06', '09-08'], 2034: ['02-19', '05-25', '09-27'], 2035: ['02-08', '05-15', '09-16'],
  2036: ['01-28', '05-03', '10-04'], 2037: ['02-15', '05-22', '09-24'], 2038: ['02-04', '05-11', '09-13'], 2039: ['01-24', '04-30', '10-02'],
  2040: ['02-12', '05-18', '09-21'], 2041: ['02-01', '05-07', '09-10'], 2042: ['01-22', '05-26', '09-28'], 2043: ['02-10', '05-16', '09-17'],
  2044: ['01-30', '05-05', '10-05'], 2045: ['02-17', '05-24', '09-25']
}

const addDays = (s: string, n: number): string => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
const dow = (s: string): number => new Date(s + 'T00:00:00Z').getUTCDay()

export type Holidays = Map<string, string[]>   // 날짜 → 이름들

/** 한 해의 법정 공휴일 + 대체공휴일 (규칙으로 계산) */
export function yearHolidays(y: number): Holidays {
  const map: Holidays = new Map()
  const add = (d: string, n: string): void => { map.set(d, [...(map.get(d) ?? []), n]) }
  const fixed: [string, string][] = [['01-01', '신정'], ['03-01', '삼일절'], ['05-05', '어린이날'], ['06-06', '현충일'], ['08-15', '광복절'], ['10-03', '개천절'], ['10-09', '한글날'], ['12-25', '성탄절']]
  if (y >= 2026) fixed.push(['05-01', '노동절'], ['07-17', '제헌절'])   // 2026년부터 공휴일
  for (const [md, n] of fixed) add(`${y}-${md}`, n)
  const lunar = LUNAR[y]
  let seol: string[] = [], chuseok: string[] = []
  if (lunar) {
    const s = `${y}-${lunar[0]}`, b = `${y}-${lunar[1]}`, c = `${y}-${lunar[2]}`
    seol = [addDays(s, -1), s, addDays(s, 1)]; chuseok = [addDays(c, -1), c, addDays(c, 1)]
    seol.forEach((d, i) => add(d, i === 1 ? '설날' : '설날 연휴'))
    add(b, '부처님오신날')
    chuseok.forEach((d, i) => add(d, i === 1 ? '추석' : '추석 연휴'))
  }
  // 대체공휴일 (2023년 개정 기준)
  const taken = new Set(map.keys())
  const next = (from: string): string => { let d = addDays(from, 1); while (dow(d) === 0 || dow(d) === 6 || taken.has(d)) d = addDays(d, 1); return d }
  const subs: [string, string][] = []
  const others = (d: string, self: string): boolean => (map.get(d) ?? []).some((n) => !n.startsWith(self))
  // 설·추석 연휴: 일요일 또는 다른 공휴일과 겹치면 연휴 다음 첫 평일
  for (const [days, n] of [[seol, '설날'], [chuseok, '추석']] as const) {
    if (!days.length) continue
    const cnt = days.filter((d) => dow(d) === 0 || others(d, n)).length
    let last = days[2]
    for (let i = 0; i < cnt; i++) { const d = next(last); subs.push([d, `대체공휴일(${n})`]); taken.add(d); last = d }
  }
  // 어린이날: 토·일 또는 다른 공휴일과 겹치면
  const kid = `${y}-05-05`
  if (dow(kid) === 0 || dow(kid) === 6 || (map.get(kid)?.length ?? 0) > 1) { const d = next(kid); subs.push([d, '대체공휴일(어린이날)']); taken.add(d) }
  // 삼일절·광복절·개천절·한글날(2021~), 부처님오신날·성탄절(2023~): 토·일과 겹치면
  const wk: [string, string, number][] = [[`${y}-03-01`, '삼일절', 2022], [`${y}-08-15`, '광복절', 2021], [`${y}-10-03`, '개천절', 2021], [`${y}-10-09`, '한글날', 2021], [`${y}-12-25`, '성탄절', 2023]]
  if (lunar) wk.push([`${y}-${lunar[1]}`, '부처님오신날', 2023])
  wk.push([`${y}-05-01`, '노동절', 2026], [`${y}-07-17`, '제헌절', 2026])
  for (const [d, n, since] of wk) {
    if (y < since || (n === '부처님오신날' && d === kid)) continue   // 어린이날과 같은 날이면 위에서 처리
    if (dow(d) === 0 || dow(d) === 6) { const s = next(d); subs.push([s, `대체공휴일(${n})`]); taken.add(s) }
  }
  for (const [d, n] of subs) add(d, n)
  return map
}

const COMPUTED = /설날|추석|부처님|석가|새해|신정|삼일절|어린이날|현충일|광복절|개천절|한글날|크리스마스|성탄|노동절|제헌절/

let extra: { day: string; name: string }[] | null = null
let extraLoading: Promise<void> | null = null
/** 서버 표(임시공휴일·선거일 등)를 한 번만 불러와요. 표가 없어도(아직 SQL 전) 그냥 계산값만 써요. */
export function loadExtraHolidays(): Promise<void> {
  if (extra) return Promise.resolve()
  extraLoading ??= (async () => {
    const { data, error } = await supabase.from('kr_holidays').select('day,name')
    extra = error ? [] : (data as { day: string; name: string }[]) ?? []
  })()
  return extraLoading
}

/** from~to 사이 공휴일 (계산값 + 서버 표, 같은 날 겹치면 계산값 이름 우선) */
export function holidaysBetween(from: string, to: string): Holidays {
  const out: Holidays = new Map()
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) {
    for (const [d, ns] of yearHolidays(y)) if (d >= from && d <= to) out.set(d, ns)
  }
  for (const h of extra ?? []) {
    // 앱이 계산하는 공휴일(설·추석 등)은 계산값을 믿고, 서버 표에서는 그 밖의 날(임시공휴일·선거일·새 공휴일)만 받아요
    if (h.day < from || h.day > to || out.has(h.day) || COMPUTED.test(h.name)) continue
    out.set(h.day, [h.name])
  }
  return out
}
