// The app around the calculator: vault lock state, the three screens, auto-lock.
//
// Auto-lock: 5 minutes without a tap or key, or 1 minute in the background. iOS pauses
// timers in the background, so the background rule compares timestamps on return.
// Locking drops the key and every decrypted object, and resets the calculator, because the
// selected patient's name and weight are personal data too.

import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { isVerified, type ConfirmedDose, type DrugDataFile } from '../engine'
import { buildRx, canAddToDraft, finalizeCheck, makeItem, patientMatch, verificationCode } from '../rx/rules'
import type { Draft, Rx } from '../rx/types'
import { emptyState, withPatient, type ScreenState } from '../screen/state'
import { todayISO } from '../store/age'
import type { Doctor, Patient } from '../store/types'
import { applyOverlay, type Overlay } from '../store/overlay'
import { Vault, type RxBook } from '../store/vault'
import { Calculator, type AddToRxResult } from './Calculator'
import { PRESS, SPRING } from './common'
import { InstallGate, isIOS, isStandalone, Setup, Unlock } from './Lock'
import { PatientsScreen } from './Patients'
import { ProfileScreen } from './Profile'
import { RefDataCard } from './RefData'
import { RxScreen } from './RxScreen'
import { Logo } from './visuals'

const IDLE_MS = 5 * 60_000
const BACKGROUND_MS = 60_000
const SCREENS = [
  { id: 'dose', label: 'Dose' },
  { id: 'rx', label: 'Rx' },
  { id: 'patients', label: 'Patients' },
  { id: 'profile', label: 'Profile' },
] as const
type ScreenId = (typeof SCREENS)[number]['id']

const fullyVerified = (f: DrugDataFile) =>
  f.drugs.every(isVerified.drug) && f.rules.every(isVerified.rule) && f.products.every(isVerified.product) &&
  f.roundingProfiles.every(isVerified.profile) && isVerified.config(f.weightCheck)

export function Shell({ data: base }: { data: DrugDataFile }) {
  const [vault, setVault] = useState<Vault | null>(null)
  const [status, setStatus] = useState<'loading' | 'empty' | 'locked' | 'unlocked' | 'error'>('loading')
  const [openError, setOpenError] = useState<string | null>(null)
  const [skipGate, setSkipGate] = useState(false)
  const [screen, setScreen] = useState<ScreenId>('dose')
  const [dir, setDir] = useState(1)
  const [calc, setCalc] = useState<ScreenState>(emptyState)
  const [doctor, setDoctor] = useState<Doctor | null>(null)
  const [patients, setPatients] = useState<Patient[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [book, setBook] = useState<RxBook | null>(null)
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const reduce = useReducedMotion()
  // Bundled data with the doctor's verifications and overrides (M7). Falls back to the
  // bundled data if the merge does not validate.
  const merged = useMemo(() => applyOverlay(base, overlay), [base, overlay])
  const data = merged.data
  const verified = useMemo(() => fullyVerified(data), [data])

  const openVault = useCallback(async () => {
    try {
      const v = await Vault.open()
      setVault(v)
      setStatus(v.status === 'empty' ? 'empty' : 'locked')
    } catch (e) {
      setOpenError(e instanceof Error ? e.message : String(e))
      setStatus('error')
    }
  }, [])
  useEffect(() => { void openVault() }, [openVault])
  useEffect(() => () => vault?.close(), [vault])

  const loadRecords = useCallback(async (v: Vault) => {
    setDoctor(await v.getDoctor())
    setPatients(await v.listPatients())
    setDrafts(await v.listDrafts())
    setBook(await v.loadRxBook())
    setOverlay(await v.getOverlay())
  }, [])

  const lock = useCallback(() => {
    vault?.lock()
    setDoctor(null)
    setPatients([])
    setDrafts([])
    setBook(null)
    setOverlay(null)
    setCalc(emptyState)
    setScreen('dose')
    setStatus((s) => (s === 'unlocked' ? 'locked' : s))
  }, [vault])

  // Auto-lock.
  useEffect(() => {
    if (status !== 'unlocked') return
    let last = Date.now()
    let hiddenAt: number | null = null
    const touch = () => { last = Date.now() }
    const onVis = () => {
      if (document.hidden) hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt >= BACKGROUND_MS) lock()
      else hiddenAt = null
    }
    const t = setInterval(() => { if (Date.now() - last >= IDLE_MS) lock() }, 10_000)
    const events = ['pointerdown', 'keydown', 'scroll'] as const
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(t)
      events.forEach((e) => window.removeEventListener(e, touch))
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [status, lock])

  const go = (id: ScreenId) => {
    const from = SCREENS.findIndex((s) => s.id === screen)
    const to = SCREENS.findIndex((s) => s.id === id)
    setDir(to >= from ? 1 : -1)
    setScreen(id)
    window.scrollTo({ top: 0, behavior: 'auto' })
  }

  const onUnlocked = async () => {
    if (!vault) return
    await loadRecords(vault)
    setStatus('unlocked')
  }
  const onWiped = async () => {
    setVault(null)
    setDoctor(null)
    setPatients([])
    setDrafts([])
    setBook(null)
    setOverlay(null)
    setCalc(emptyState)
    setScreen('dose')
    setStatus('loading')
    await openVault()
  }

  if (status === 'loading') return <div className="lock-page" aria-busy="true" />
  if (status === 'error')
    return (
      <div className="app">
        <section className="card failure" role="alert">
          <h1>Storage is not available</h1>
          <p>DosageRx could not open its encrypted storage on this device, so patient records are off.</p>
          <p className="fine">{openError} (Lockdown Mode and private browsing block it.)</p>
        </section>
      </div>
    )
  if (!vault) return null
  if (status === 'empty') {
    if (isIOS() && !isStandalone() && !skipGate) return <InstallGate onContinueAnyway={() => setSkipGate(true)} />
    return <Setup vault={vault} onDone={() => void onUnlocked().then(() => go('profile'))} />
  }
  if (status === 'locked') return <Unlock vault={vault} onUnlocked={() => void onUnlocked()} onWiped={() => void onWiped()} />

  const addToRx = async (c: ConfirmedDose, reason: string | null, separate: boolean): Promise<AddToRxResult> => {
    const today = todayISO()
    const p = patients.find((x) => x.id === calc.inputs.patientId) ?? null
    const match = patientMatch(calc.inputs, p, today)
    if (!match.ok || !p) return { ok: false, message: match.ok ? 'Choose the saved patient first.' : match.message }
    const now = new Date()
    const ovs = merged.applied && overlay
      ? Object.entries(overlay.overrides).flatMap(([key, fields]) => Object.entries(fields).map(([path, o]) => ({ key, path, value: o.value, source: o.source })))
      : []
    const made = makeItem(data, calc.inputs, c, match, reason, now, crypto.randomUUID(), ovs)
    if (!made.ok) return made
    const existing = separate ? undefined : [...drafts].reverse().find((d) => d.patientId === p.id)
    const draft: Draft = existing ?? { id: crypto.randomUUID(), patientId: p.id, items: [], createdAt: now.toISOString(), updatedAt: now.toISOString() }
    const can = canAddToDraft(draft, made.item)
    if (!can.ok) return can
    const next = { ...draft, items: [...draft.items, made.item], updatedAt: now.toISOString() }
    await vault.putDraft(next)
    setDrafts(await vault.listDrafts())
    return { ok: true, message: `Added to ${p.firstName}'s prescription (${next.items.length} medicine${next.items.length === 1 ? '' : 's'}).` }
  }

  const finalize = async (d: Draft): Promise<Rx> => {
    const today = todayISO()
    const p = patients.find((x) => x.id === d.patientId) ?? null
    const check = finalizeCheck(data, d, doctor, p, today)
    if (check.blocking.length || !doctor || !p) throw new Error(check.blocking[0] ?? 'Cannot finalize.')
    const current = await vault.loadRxBook()
    const now = new Date()
    const serialNo = current.log.filter((e) => e.type === 'finalize').length + 1
    const rx = buildRx({ f: data, draft: d, doctor, patient: p, today, now, id: crypto.randomUUID(), serialNo, code: verificationCode() })
    try {
      await vault.finalizeRx(rx, d.id, now.toISOString())
    } finally {
      setDrafts(await vault.listDrafts())
      setBook(await vault.loadRxBook())
    }
    return rx
  }

  const page: Variants = {
    initial: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * 28 }),
    animate: { opacity: 1, x: 0, transition: { duration: 0.28, ease: [0.16, 1, 0.3, 1] } },
    exit: (d: number) => ({ opacity: 0, x: reduce ? 0 : d * -28, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] } }),
  }

  return (
    <div className="app">
      <header className="topbar glass">
        <div className="topbar-row">
          <div className="brand"><Logo /><span className="brand-name">DosageRx</span></div>
          <div className="spacer" />
          <nav className="segmented nav" aria-label="Screens">
            {SCREENS.map((s) => (
              <motion.button key={s.id} type="button" className="seg" aria-current={screen === s.id ? 'page' : undefined} onClick={() => go(s.id)} {...PRESS}>
                {screen === s.id && <motion.span layoutId="nav-pill" className="seg-pill" transition={SPRING} />}
                <span className="seg-label">{s.label}</span>
              </motion.button>
            ))}
          </nav>
          <motion.button type="button" className="icon-btn" aria-label="Lock now" onClick={lock} {...PRESS}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </motion.button>
        </div>
        {screen === 'dose' && merged.issues.length > 0 && (
          <div className="unverified" role="alert">
            <strong>YOUR DATA CHANGES ARE OFF</strong>
            <span>They failed the data check; bundled values in use. See Profile.</span>
          </div>
        )}
        {screen === 'dose' && !verified && (
          <div className="unverified" data-testid="unverified-banner">
            <strong>NOT VERIFIED BY A PHYSICIAN</strong>
            <span>Dose data is draft. Not for patient care.</span>
          </div>
        )}
      </header>

      <AnimatePresence mode="wait" custom={dir} initial={false}>
        <motion.div key={screen} custom={dir} variants={page} initial="initial" animate="animate" exit="exit">
          {screen === 'dose' && (
            <Calculator data={data} s={calc} setS={setCalc} patients={patients} onAddToRx={addToRx} onOpenRx={() => go('rx')}
              onSaveWeight={async (id, kg) => {
                const p = patients.find((x) => x.id === id)
                if (!p) return
                const today = todayISO()
                const weights = [...p.weights.filter((w) => w.date !== today), { date: today, kg }]
                const next = { ...p, weights, updatedAt: new Date().toISOString() }
                await vault.putPatient(next)
                setPatients((ps) => ps.map((x) => (x.id === id ? next : x)))
              }} />
          )}
          {screen === 'rx' && (
            <RxScreen data={data} drafts={drafts} book={book} doctor={doctor} patients={patients} onGoProfile={() => go('profile')}
              onSaveDraft={async (d) => {
                // Show the edit at once (typing), then store it.
                setDrafts((ds) => (d.items.length === 0 ? ds.filter((x) => x.id !== d.id) : ds.map((x) => (x.id === d.id ? d : x))))
                if (d.items.length === 0) await vault.deleteDraft(d.id)
                else await vault.putDraft(d)
              }}
              onDeleteDraft={async (id) => { await vault.deleteDraft(id); setDrafts(await vault.listDrafts()) }}
              onFinalize={finalize}
              onVoid={async (rxId, reason) => {
                try {
                  await vault.voidRx({ rxId, reason, at: new Date().toISOString() })
                } finally {
                  setBook(await vault.loadRxBook())
                }
              }} />
          )}
          {screen === 'patients' && (
            <PatientsScreen patients={patients} rxs={book?.rxs ?? []} voided={new Set((book?.voids ?? []).map((v) => v.rxId))}
              doctor={doctor} data={data}
              onSave={async (p) => { await vault.putPatient(p); setPatients(await vault.listPatients()) }}
              onDelete={async (id) => {
                await vault.deletePatient(id)
                for (const d of drafts) if (d.patientId === id) await vault.deleteDraft(d.id)
                setDrafts(await vault.listDrafts())
                setPatients(await vault.listPatients())
                setCalc((c) => (c.inputs.patientId === id ? emptyState : c))
              }}
              onUse={(p) => { setCalc((c) => withPatient(data, c, p, todayISO())); go('dose') }} />
          )}
          {screen === 'profile' && (
            <ProfileScreen vault={vault} doctor={doctor} onDoctorSaved={setDoctor}
              onDataReplaced={async () => { await loadRecords(vault); setCalc(emptyState) }}
              onWiped={() => void onWiped()} />
          )}
          {screen === 'profile' && (
            <div className="stack" style={{ paddingTop: 0 }}>
              <RefDataCard vault={vault} base={base} merged={data} overlay={overlay} issues={merged.issues} doctorName={doctor?.fullName ?? ''}
                onChange={async (o) => {
                  // Refuse a change that would not pass the data check, before it is stored.
                  const check = applyOverlay(base, o)
                  if (check.issues.length) throw new Error(`Not saved: ${check.issues[0]}`)
                  await vault.putOverlay(o)
                  setOverlay(o)
                }} />
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
