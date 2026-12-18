import { useCallback, useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, enterDemo, isDemoEmail, DEMO, loginEmail, type Member } from './supabase'
import { DICTS, LangContext, detectLang, type Lang } from './i18n'
import AuthScreen, { JoinScreen } from './pages/Auth'
import AdminApp from './pages/Admin'
import ParentApp from './pages/Parent'
import KioskScreen from './pages/Kiosk'

export default function App(): JSX.Element {
  const [lang, setLangState] = useState<Lang>(detectLang())
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [member, setMember] = useState<Member | null | undefined>(undefined)

  const setLang = useCallback(
    (l: Lang) => {
      setLangState(l)
      try {
        localStorage.setItem('lang', l)
      } catch {
        // 무시
      }
      document.documentElement.lang = l
      // 로그인한 사람의 언어도 서버에 저장 (나중에 알림을 그 언어로 보내기 위해)
      if (member) supabase.from('members').update({ lang: l }).eq('user_id', member.user_id).then(() => {})
    },
    [member]
  )

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  const loadMember = useCallback(async () => {
    if (!session) {
      setMember(null)
      return
    }
    const { data } = await supabase.from('members').select('*').eq('user_id', session.user.id).maybeSingle()
    setMember((data as Member) ?? null)
    if (data?.lang && data.lang in DICTS) setLangState(data.lang as Lang)
  }, [session])

  useEffect(() => {
    setMember(undefined)
    loadMember()
  }, [loadMember])

  const t = DICTS[lang]
  let screen: JSX.Element
  if (session === undefined || (session && member === undefined)) screen = <div className="center muted">{t.loading}</div>
  else if (!session) screen = <AuthScreen />
  else if (!member) screen = <JoinScreen onJoined={loadMember} />
  else if (member.role === 'kiosk') screen = <KioskScreen />
  else if (member.role === 'parent') screen = <ParentApp member={member} />
  else screen = <AdminApp member={member} />

  const demo = isDemoEmail(session?.user?.email)
  const asAdmin = session?.user?.email === loginEmail(DEMO.admin)
  return (
    <LangContext.Provider value={{ lang, t, setLang }}>
      <OfflineBar />
      <KeyboardHelp />
      {demo && member && (
        <div className="demo-bar">
          <span><span className="demo-short">🔍 데모 · 가짜 데이터</span><span className="demo-long">🔍 데모 화면 · 가짜 데이터 · 결제는 테스트</span></span>
          <button onClick={() => { void enterDemo(asAdmin ? 'parent' : 'admin') }}>{asAdmin ? '👪 학부모' : '🥋 관리자'}<span className="demo-long"> 화면으로</span></button>
          <button onClick={() => { void supabase.auth.signOut() }}>나가기</button>
        </div>
      )}
      {screen}
    </LangContext.Provider>
  )
}

/** 인터넷이 끊기면 맨 위에 알려 주고, 다시 연결되면 잠깐 '다시 연결됐어요'를 보여 줘요. */
function OfflineBar(): JSX.Element | null {
  const [off, setOff] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false)
  const [back, setBack] = useState(false)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined
    const down = (): void => { setOff(true); setBack(false) }
    const up = (): void => { setOff(false); setBack(true); clearTimeout(t); t = setTimeout(() => setBack(false), 3000) }
    window.addEventListener('offline', down); window.addEventListener('online', up)
    return () => { window.removeEventListener('offline', down); window.removeEventListener('online', up); clearTimeout(t) }
  }, [])
  if (off) return <div className="net-bar off" role="alert">📡 인터넷 연결이 끊겼어요. 지금 바꾼 내용은 저장되지 않을 수 있어요.</div>
  if (back) return <div className="net-bar on" role="status">✅ 다시 연결됐어요</div>
  return null
}

/** 키보드로도 쓸 수 있게: Esc로 맨 위 창 닫기, 창이 열리면 창 안으로 포커스, 닫히면 원래 자리로,
 *  data-kbd 줄은 Enter/Space로 누르기. */
function KeyboardHelp(): null {
  useEffect(() => {
    const opener: Element[] = []
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        // 입력칸 안에서 누르면 먼저 칸에서만 빠져나와요 (실수로 쓰던 내용을 잃지 않게). 한 번 더 누르면 창이 닫혀요.
        const a = document.activeElement as HTMLElement | null
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { a.blur(); return }
        const bgs = document.querySelectorAll<HTMLElement>('.sheet-bg')
        const top = bgs[bgs.length - 1]
        if (top) { e.preventDefault(); top.click() }
        return
      }
      const el = e.target as HTMLElement | null
      if ((e.key === 'Enter' || e.key === ' ') && el?.hasAttribute?.('data-kbd')) { e.preventDefault(); el.click() }
    }
    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return
          const sh = n.matches('.sheet') ? n : n.querySelector<HTMLElement>('.sheet')
          if (!sh || sh.hasAttribute('role')) return
          sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.tabIndex = -1
          const h = sh.querySelector('h2, h3'); if (h) { if (!h.id) h.id = 'dlg-' + Math.random().toString(36).slice(2, 8); sh.setAttribute('aria-labelledby', h.id) }
          if (document.activeElement && document.activeElement !== document.body) opener.push(document.activeElement)
          sh.focus({ preventScroll: true })
        })
        m.removedNodes.forEach((n) => {
          if (n instanceof HTMLElement && (n.matches('.sheet-bg, .sheet') || n.querySelector('.sheet')) && opener.length) {
            const o = opener.pop() as HTMLElement
            if (o?.isConnected) o.focus({ preventScroll: true })
          }
        })
      }
    })
    mo.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); mo.disconnect() }
  }, [])
  return null
}
