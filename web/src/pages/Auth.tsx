import { useState } from 'react'
import { supabase, loginEmail, errText, enterDemo } from '../supabase'
import { LANGS, useI18n, type Lang } from '../i18n'
import { InstallBanner, InstallLink } from '../install'
import { CodeInput } from '../codeInput'

export function LangPicker(): JSX.Element {
  const { lang, setLang } = useI18n()
  return (
    <select className="lang-pick" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label="language">
      {LANGS.map((l) => (
        <option key={l.id} value={l.id}>🌐 {l.label}</option>
      ))}
    </select>
  )
}

/** 서버 오류 문구를 각 언어 안내로 바꿈 */
function useErr(): (e: unknown) => string {
  const { t } = useI18n()
  return (e) => {
    const m = errText(e)
    for (const k of ['invalid_code', 'expired_code', 'used_code', 'other_org', 'no_match', 'locked', 'busy', 'bad_phone'] as const) if (m.includes(k)) return t[k]
    if (/invalid login/i.test(m)) return t.wrongLogin
    if (/already registered|already exists/i.test(m)) return t.idTaken
    return `${t.error} (${m})`
  }
}

export default function AuthScreen(): JSX.Element {
  const { t } = useI18n()
  const [mode, setMode] = useState<'parent' | 'login' | 'signup'>(() => {
    try {
      return (localStorage.getItem('loginMode') as 'parent' | 'login' | null) ?? 'parent'
    } catch {
      return 'parent'
    }
  })
  const pick = (m: 'parent' | 'login' | 'signup'): void => {
    setMode(m)
    try {
      if (m !== 'signup') localStorage.setItem('loginMode', m)
    } catch {
      // 무시
    }
  }
  return (
    <div className="auth">
      <div className="auth-top">
        <LangPicker />
      </div>
      <InstallBanner />
      <div className="auth-brand">
        <div className="logo big">강</div>
        <h1>{t.appName}</h1>
      </div>
      <div className="seg">
        <button className={mode === 'parent' ? 'on' : ''} onClick={() => pick('parent')}>{t.tabParent}</button>
        <button className={mode === 'login' ? 'on' : ''} onClick={() => pick('login')}>{t.tabId}</button>
      </div>
      {mode === 'parent' ? <PhoneLoginForm /> : mode === 'login' ? <LoginForm /> : <SignupForm />}
      {mode !== 'signup' ? (
        <button className="link-btn small" onClick={() => pick('signup')}>🔑 {t.signup}</button>
      ) : (
        <button className="link-btn small" onClick={() => pick('parent')}>← {t.back}</button>
      )}
      <InstallLink />
      <DemoEntry />
    </div>
  )
}

/** 로그인 없이 둘러보기 (결제 심사·체험용): 가짜 데이터만 있는 데모 도장으로 들어감 */
function DemoEntry(): JSX.Element {
  const [busy, setBusy] = useState<'admin' | 'parent' | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const go = async (who: 'admin' | 'parent'): Promise<void> => {
    setBusy(who); setErr(null)
    const e = await enterDemo(who)
    setBusy(null)
    if (e) setErr('데모 화면을 아직 준비 중이에요. 잠시 뒤 다시 눌러 주세요.')
  }
  return (
    <section className="card demo-entry">
      <b>🔍 로그인 없이 둘러보기</b>
      <span className="muted small">결제 심사·체험용 데모 도장이에요. 가짜 데이터라 실제 학생 정보는 보이지 않고, 결제는 테스트라 돈이 나가지 않아요. (Demo · no real data)</span>
      <div className="row">
        <button className="grow" disabled={!!busy} onClick={() => go('admin')}>{busy === 'admin' ? '…' : '🥋 관리자 화면'}</button>
        <button className="grow" disabled={!!busy} onClick={() => go('parent')}>{busy === 'parent' ? '…' : '👪 학부모 화면'}</button>
      </div>
      {err && <div className="error small">{err}</div>}
    </section>
  )
}

/** 학부모: 보호자 전화번호 + 자녀 출석번호 → 바로 로그인 (다음부터 자동 로그인) */
function PhoneLoginForm(): JSX.Element {
  const { t } = useI18n()
  const toErr = useErr()
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const fmt = (v: string): string => {
    const d = v.replace(/\D/g, '').slice(0, 11)
    return d.length < 4 ? d : d.length < 8 ? `${d.slice(0, 3)}-${d.slice(3)}` : `${d.slice(0, 3)}-${d.slice(3, d.length - 4)}-${d.slice(-4)}`
  }
  const submit = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      const { data, error } = await supabase.rpc('phone_login_prepare', { p_phone: phone })
      if (error) throw error
      const r = data as { email?: string; password?: string; error?: string }
      if (r.error || !r.email) throw new Error(r.error ?? 'no_match')
      const { error: e2 } = await supabase.auth.signInWithPassword({ email: r.email, password: r.password! })
      if (e2) throw e2
    } catch (e) {
      setErr(toErr(e))
      setBusy(false)
    }
  }
  return (
    <form className="card form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <label>{t.guardianPhone}
        <input inputMode="tel" autoComplete="tel" placeholder="010-0000-0000" value={phone} onChange={(e) => setPhone(fmt(e.target.value))} />
        <span className="hint">{t.guardianPhoneHint}</span>
      </label>
      {err && <div className="error">{err}</div>}
      <button className="primary big" disabled={busy || phone.replace(/\D/g, '').length < 10}>{busy ? t.loading : t.login}</button>
      <p className="muted small center-text">🔒 {t.autoLogin}</p>
    </form>
  )
}

/** 로그인 이메일 뒷부분 고르기 (마지막에 쓴 것을 이 기기에 기억) */
const DOMAINS = ['naver.com', 'gmail.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'icloud.com', 'hotmail.com']
const DOMAIN_KEY = 'kc-login-domain'
const readDomain = (): string => { try { return localStorage.getItem(DOMAIN_KEY) ?? '' } catch { return '' } }

/** 아이디 + @ + 이메일 뒷부분 (로그인·회원가입 같이 씀) */
function useIdDomain() {
  const [id, setId] = useState('')
  // '' = 아이디(학부모·데모), 'custom' = 직접 입력, 그 외 = 고른 도메인
  const [domain, setDomain] = useState<string>(() => { const d = readDomain(); return d === 'custom' || DOMAINS.includes(d) ? d : '' })
  const [custom, setCustomRaw] = useState<string>(() => { try { return localStorage.getItem(DOMAIN_KEY + '-custom') ?? '' } catch { return '' } })
  const setCustom = (v: string): void => { setCustomRaw(v); try { localStorage.setItem(DOMAIN_KEY + '-custom', v) } catch { /* 없음 */ } }
  const pickDomain = (d: string): void => { setDomain(d); try { localStorage.setItem(DOMAIN_KEY, d) } catch { /* 없음 */ } }
  // 아이디 칸에 @까지 쳐 넣으면 뒷부분을 알아서 골라 줌
  const onId = (v: string): void => {
    const at = v.indexOf('@')
    if (at < 0) return setId(v.trim())
    const front = v.slice(0, at).trim(), back = v.slice(at + 1).trim().toLowerCase()
    setId(front)
    if (DOMAINS.includes(back)) pickDomain(back)
    else { pickDomain('custom'); setCustom(back) }
  }
  const back = domain === 'custom' ? custom.trim().replace(/^@/, '').toLowerCase() : domain
  const fullId = (): string => (domain && back ? `${id.trim()}@${back}` : id.trim())
  return { id, onId, domain, pickDomain, custom, setCustom, back, fullId, ready: !!id && (domain !== 'custom' || !!custom) }
}
type IdDomain = ReturnType<typeof useIdDomain>

function IdDomainField({ f, label, hint }: { f: IdDomain; label: string; hint?: string; newUser?: boolean }): JSX.Element {
  const { t } = useI18n()
  return (
    <label>{label}
      <div className="login-id">
        <input autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" inputMode={f.domain ? 'email' : 'text'} value={f.id} onChange={(e) => f.onId(e.target.value)} />
        {f.domain && <span className="login-at">@</span>}
        <select aria-label={t.domainLabel} value={f.domain} onChange={(e) => f.pickDomain(e.target.value)} className={f.domain ? 'on' : ''}>
          <option value="">{t.domainNone}</option>
          {DOMAINS.map((d) => <option key={d} value={d}>{d}</option>)}
          <option value="custom">{t.domainCustom}</option>
        </select>
      </div>
      {f.domain === 'custom' && <input className="login-custom" aria-label={t.domainLabel} autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="example.com" value={f.custom} onChange={(e) => f.setCustom(e.target.value.trim())} />}
      {hint && <span className="hint">{hint}</span>}
    </label>
  )
}

function LoginForm(): JSX.Element {
  const { t } = useI18n()
  const toErr = useErr()
  const f = useIdDomain()
  const [pw, setPw] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const submit = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    const { error } = await supabase.auth.signInWithPassword({ email: loginEmail(f.fullId()), password: pw })
    if (error) setErr(toErr(error))
    setBusy(false)
  }
  return (
    <form className="card form" onSubmit={(e) => (e.preventDefault(), submit())}>
      <IdDomainField f={f} label={t.idOrEmail} />
      <label>{t.password}<input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} /></label>
      {err && <div className="error">{err}</div>}
      <button className="primary big" disabled={busy || !f.ready || !pw}>{busy ? t.loading : t.login}</button>
    </form>
  )
}

function SignupForm(): JSX.Element {
  const { t, lang } = useI18n()
  const toErr = useErr()
  const [step, setStep] = useState<1 | 2>(1)
  const [code, setCode] = useState('')
  const f = useIdDomain()
  const id = f.id
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const checkCode = async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    const { data, error } = await supabase.rpc('check_invite', { p_code: code })
    setBusy(false)
    if (error) return setErr(toErr(error))
    const r = (data as { valid: boolean; reason: string | null }[])[0]
    if (!r?.valid) return setErr(toErr(r?.reason ?? 'invalid_code'))
    setStep(2)
  }

  const signup = async (): Promise<void> => {
    if (!f.domain) { if (!/^[a-zA-Z0-9]{4,20}$/.test(id)) return setErr(t.idInvalid) }
    else if (!/^[a-zA-Z0-9._%+-]{1,64}$/.test(id) || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(f.back)) return setErr(t.emailInvalid)
    if (pw.length < 6) return setErr(t.pwShort)
    if (pw !== pw2) return setErr(t.pwMismatch)
    setBusy(true)
    setErr(null)
    try {
      const { data, error } = await supabase.auth.signUp({ email: loginEmail(f.fullId()), password: pw })
      if (error) throw error
      if (!data.session) {
        // 이메일 인증이 켜져 있는 경우: 바로 로그인 시도
        const r = await supabase.auth.signInWithPassword({ email: loginEmail(f.fullId()), password: pw })
        if (r.error) throw r.error
      }
      const { error: e2 } = await supabase.rpc('redeem_invite', { p_code: code, p_name: name, p_lang: lang })
      if (e2) throw e2
      location.reload()
    } catch (e) {
      setErr(toErr(e))
      setBusy(false)
    }
  }

  return step === 1 ? (
    <form className="card form" onSubmit={(e) => (e.preventDefault(), checkCode())}>
      <div className="code-box">
        <div className="code-box-title">{t.codeBox}</div>
        <CodeInput value={code} onChange={setCode} foreignHint={t.codeForeign} />
        <span className="hint">{t.inviteCodeHint}</span>
      </div>
      {err && <div className="error">{err}</div>}
      <button className="primary big" disabled={busy || code.length < 6}>{busy ? t.loading : t.next}</button>
    </form>
  ) : (
    <form className="card form" onSubmit={(e) => (e.preventDefault(), signup())}>
      <label>{t.name}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.nameHint} /></label>
      <IdDomainField f={f} label={t.idOrEmail} hint={f.domain ? t.emailHint : t.idHint} newUser />
      <label>{t.password}<input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /><span className="hint">{t.passwordHint}</span></label>
      <label>{t.passwordConfirm}<input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>
      <label>{t.language}<LangPicker /></label>
      {err && <div className="error">{err}</div>}
      <div className="row">
        <button type="button" onClick={() => setStep(1)}>{t.back}</button>
        <button className="primary big grow" disabled={busy || !f.ready || !pw || !name}>{busy ? t.loading : t.done}</button>
      </div>
    </form>
  )
}

/** 로그인은 됐는데 도장과 연결 안 된 경우 (예: 코드 입력 전에 창을 닫음) */
export function JoinScreen({ onJoined }: { onJoined(): void }): JSX.Element {
  const { t, lang } = useI18n()
  const toErr = useErr()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const submit = async (): Promise<void> => {
    setErr(null)
    const { error } = await supabase.rpc('redeem_invite', { p_code: code, p_name: name, p_lang: lang })
    if (error) setErr(toErr(error))
    else onJoined()
  }
  return (
    <div className="auth">
      <div className="auth-top"><LangPicker /></div>
      <form className="card form" onSubmit={(e) => (e.preventDefault(), submit())}>
        <h2>{t.needCodeTitle}</h2>
        <p className="muted">{t.needCodeBody}</p>
        <div className="code-box">
          <div className="code-box-title">{t.codeBox}</div>
          <CodeInput value={code} onChange={setCode} foreignHint={t.codeForeign} />
          <span className="hint">{t.inviteCodeHint}</span>
        </div>
        <label>{t.name}<input value={name} onChange={(e) => setName(e.target.value)} placeholder={t.nameHint} /></label>
        {err && <div className="error">{err}</div>}
        <button className="primary big" disabled={code.length < 6}>{t.connect}</button>
        <button type="button" className="ghost" onClick={() => supabase.auth.signOut()}>{t.logout}</button>
      </form>
    </div>
  )
}
