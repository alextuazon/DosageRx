// First-run setup, the lock screen, and the "add to Home Screen first" gate.
import { Check, KeyRound, Share } from 'lucide-react'
import { BottleArt } from './BottleArt'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { enrollPasskey, passkeyPrf, passkeysAvailable } from '../store/passkey'
import { MIN_PASSCODE_LENGTH, type Vault } from '../store/vault'
import { ENTER, fmtWait, passcodeHint, PRESS, TypeToConfirm } from './common'
import { Logo } from './visuals'

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true

function Brand({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="lock-brand">
      <motion.div className="lock-logo" initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }}>
        <Logo />
      </motion.div>
      <h1>{title}</h1>
      {sub && <p className="hint">{sub}</p>}
    </div>
  )
}

/** iPhone Safari keeps a Home Screen app's data separate from the browser's, so set up there. */
export function InstallGate({ onContinueAnyway }: { onContinueAnyway: () => void }) {
  return (
    <div className="lock-page">
      <motion.section className="card lock-card install-card" {...ENTER}>
        <Brand title="Add DosageRx to your Home Screen" sub="Patient records are kept only inside the installed app on this iPhone." />
        <ol className="steps-list">
          <li>Tap <strong><Share size={16} aria-hidden /> Share</strong> in Safari.</li>
          <li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
          <li>Open <strong>DosageRx</strong> from the Home Screen and set your passcode there.</li>
        </ol>
        <p className="fine">Safari can clear a website's data after weeks without use. The Home Screen app is kept.</p>
        {(import.meta.env.DEV || new URLSearchParams(location.search).has('dev')) && (
          <button type="button" className="text-btn" onClick={onContinueAnyway}>Continue in Safari anyway (testing only)</button>
        )}
      </motion.section>
    </div>
  )
}

export function Setup({ vault, onDone }: { vault: Vault; onDone: () => void }) {
  const [step, setStep] = useState<'passcode' | 'faceid'>('passcode')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [canFaceId, setCanFaceId] = useState(false)
  const hint = passcodeHint(p1)
  const repeatInput = useRef<HTMLInputElement>(null)
  const match = p1 === p2

  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      await vault.create(p1)
      void navigator.storage?.persist?.()
      const avail = await passkeysAvailable()
      setCanFaceId(avail)
      if (avail) setStep('faceid')
      else onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const turnOnFaceId = async () => {
    setBusy(true)
    setError(null)
    try {
      const { credentialId, prfSalt, prfOutput } = await enrollPasskey()
      await vault.addPasskey(p1, credentialId, prfSalt, prfOutput)
      prfOutput.fill(0)
      setP1('')
      setP2('')
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="lock-page">
      <AnimatePresence mode="wait">
        {step === 'passcode' ? (
          <motion.section key="pass" className="card lock-card setup-card" {...ENTER}>
            <header className="setup-intro">
              <div className="setup-wordmark"><Logo />DosageRx</div>
              <BottleArt />
              <div>
                <h1>Create your passcode</h1>
                <p>It encrypts every patient record on this device.</p>
              </div>
            </header>
            <form className="setup-form" onSubmit={(e) => { e.preventDefault(); if (!busy && hint.ok && match) void create() }}>
              <label htmlFor="setup-pass">New passcode</label>
              <div className="input-wrap"><input id="setup-pass" type="password" aria-describedby="setup-hint" enterKeyHint="next"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    repeatInput.current?.focus()
                  }
                }} autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} /></div>
              <p id="setup-hint" className="fine">{hint.text}</p>
              <label htmlFor="setup-repeat">Repeat passcode</label>
              <div className="input-wrap">
                <input ref={repeatInput} id="setup-repeat" type="password" enterKeyHint="done" autoComplete="new-password" aria-invalid={!!p2 && !match} aria-describedby={p2 ? 'setup-match' : undefined} value={p2} onChange={(e) => setP2(e.target.value)} />
                {hint.ok && match && <Check className="setup-check" size={18} aria-hidden />}
              </div>
              <p id="setup-match" role="status" className={match ? 'fine ok-text' : 'fine warn-text'}>{p2 && (match ? 'Passcodes match.' : 'The two passcodes differ.')}</p>
              <aside className="notice setup-notice">
                <KeyRound size={18} aria-hidden />
                <div><strong>Keep your passcode safe</strong>
                Lost passcodes cannot be reset. Keep a backup of your records in Settings.</div>
              </aside>
              {error && <p className="error-text" role="alert">{error}</p>}
              <motion.button type="submit" className="primary-btn" disabled={!hint.ok || !match || p1.length < MIN_PASSCODE_LENGTH || busy} {...PRESS}>
                {busy ? 'Encrypting…' : 'Create passcode'}
              </motion.button>
            </form>
          </motion.section>
        ) : (
          <motion.section key="face" className="card lock-card" {...ENTER}>
            <Brand title="Unlock with Face ID?" sub="Face ID opens DosageRx without typing. The passcode still works." />
            {error && <p className="error-text" role="alert">{error}</p>}
            <motion.button type="button" className="primary-btn" disabled={busy || !canFaceId} onClick={() => void turnOnFaceId()} {...PRESS}>
              {busy ? 'Waiting for Face ID…' : 'Turn on Face ID'}
            </motion.button>
            <button type="button" className="text-btn" style={{ width: '100%', marginTop: 8 }} onClick={() => { setP1(''); setP2(''); onDone() }}>Not now</button>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  )
}

export function Unlock({ vault, onUnlocked, onWiped }: { vault: Vault; onUnlocked: () => void; onWiped: () => void }) {
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [wait, setWait] = useState(vault.waitMs)
  const [shake, setShake] = useState(0)
  const [forgot, setForgot] = useState(false)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (wait <= 0) return
    const t = setInterval(() => setWait(vault.waitMs), 500)
    return () => clearInterval(t)
  }, [wait, vault])

  const submit = async () => {
    setBusy(true)
    setError(null)
    const r = await vault.unlock(pass)
    setBusy(false)
    setPass('')
    if (r.ok) return onUnlocked()
    setShake((n) => n + 1)
    setWait(r.waitMs)
    setError(r.reason === 'lockedOut' ? 'Too many tries.' : r.waitMs ? 'Wrong passcode. Too many tries.' : 'Wrong passcode.')
    ref.current?.focus()
  }

  const faceId = async () => {
    setError(null)
    try {
      const prf = await passkeyPrf(vault.passkeyCredentialId!, vault.passkeyPrfSalt!)
      await vault.unlockWithPrf(prf)
      prf.fill(0)
      onUnlocked()
    } catch (e) {
      setError(e instanceof Error && e.name !== 'NotAllowedError' ? e.message : 'Face ID was cancelled. Use the passcode.')
    }
  }

  const wipe = async () => {
    try {
      await vault.wipe()
      onWiped()
    } catch (e) {
      setError(`Could not erase: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return (
    <div className="lock-page">
      <motion.section className="card lock-card" {...ENTER}>
        <Brand title="DosageRx is locked" />
        <form onSubmit={(e) => { e.preventDefault(); if (pass && wait <= 0) void submit() }}>
          <motion.div className="input-wrap" key={shake} animate={shake ? { x: [0, -8, 8, -5, 5, 0] } : {}} transition={{ duration: 0.35 }}>
            <input ref={ref} type="password" aria-label="Passcode" autoComplete="current-password" placeholder="Passcode" value={pass}
              onChange={(e) => setPass(e.target.value)} autoFocus={!vault.hasPasskey} />
          </motion.div>
          <AnimatePresence initial={false}>
            {(error || wait > 0) && (
              <motion.p className="error-text" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {error} {wait > 0 && `Try again in ${fmtWait(wait)}.`}
              </motion.p>
            )}
          </AnimatePresence>
          <motion.button type="submit" className="primary-btn" disabled={!pass || busy || wait > 0} {...PRESS}>{busy ? 'Unlocking…' : 'Unlock'}</motion.button>
        </form>
        {vault.hasPasskey && (
          <motion.button type="button" className="secondary-btn" onClick={() => void faceId()} {...PRESS}>Unlock with Face ID</motion.button>
        )}
        <button type="button" className="text-btn" style={{ width: '100%', marginTop: 8 }} onClick={() => setForgot(!forgot)}>Forgot passcode?</button>
        <AnimatePresence initial={false}>
          {forgot && (
            <motion.div className="notice danger" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
              <p style={{ margin: 0 }}>
                The records cannot be opened without the passcode. You can erase everything on this phone and start again,
                then restore a backup if you have one. <strong>Erasing cannot be undone.</strong>
              </p>
              <TypeToConfirm word="ERASE" action="Erase all DosageRx data" onConfirm={() => void wipe()} />
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </div>
  )
}
