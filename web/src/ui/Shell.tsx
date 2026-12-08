// The app: vault lock state, first-launch setup, the home screen with the step-by-step
// prescription flow, small links to Patients / Issued / Settings, and auto-lock.
//
// Auto-lock: 5 minutes without a tap or key, or 1 minute in the background. iOS pauses
// timers in the background, so the background rule compares timestamps on return.
// Locking drops the key and every decrypted object, and resets the calculator, because the
// selected patient's name and weight are personal data too.

import { ChevronLeft, LockKeyhole } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion, type Variants } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { type DrugDataFile } from '../engine'
import { buildRx, canAddToDraft, finalizeCheck, makeItem, patientMatch, suggestedTotal, verificationCode } from '../rx/rules'
import type { Draft, Rx } from '../rx/types'
import { view, type ScreenState } from '../screen/state'
import { todayISO } from '../store/age'
import { latestWeight, type Doctor, type Patient } from '../store/types'
import { addCustomMedicine, applyOverlay, emptyOverlay, removeCustomMedicine, type Overlay } from '../store/overlay'
import { buildCustomMedicine, type CustomMedicineInput } from '../store/customMedicine'
import { MyMedicinesCard } from './MyMedicines'
import { Vault, type RxBook } from '../store/vault'
import { IC, PRESS } from './common'
import { InstallGate, isIOS, isStandalone, Setup, Unlock } from './Lock'
import { PatientsScreen } from './Patients'
import { ProfileScreen } from './Profile'
import { RefDataCard } from './RefData'
import { RxScreen } from './RxScreen'
import { Logo } from './visuals'
import { Home } from './Home'
import { DoctorSetup, doctorReady, Review, Wizard, type AddOutcome } from './Wizard'

const IDLE_MS = 5 * 60_000
const BACKGROUND_MS = 60_000
type ScreenId = 'home' | 'wizard' | 'review' | 'patients' | 'issued' | 'settings'

export function Shell({ data: base }: { data: DrugDataFile }) {
  const [vault, setVault] = useState<Vault | null>(null)
  const [status, setStatus] = useState<'loading' | 'empty' | 'locked' | 'unlocked' | 'error'>('loading')
  const [openError, setOpenError] = useState<string | null>(null)
  const [skipGate, setSkipGate] = useState(false)
  const [screen, setScreen] = useState<ScreenId>('home')
  const [dir, setDir] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  // Review just came from the wizard's last step: its Medicine check draws once.
  const [reviewFromWizard, setReviewFromWizard] = useState(false)
  /** Patient the wizard starts with (continue / use from Patients), and where it starts. */
  const [wizStart, setWizStart] = useState<{ patientId: string; at: 'weight' | 'drug'; returnTo?: 'review' | 'patients' } | null>(null)
  const [wizKey, setWizKey] = useState(0)
  const [issuedId, setIssuedId] = useState<string | null>(null)
  const [returnToReview, setReturnToReview] = useState(false)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [skipDoctor, setSkipDoctor] = useState(false)
  const [doctor, setDoctor] = useState<Doctor | null>(null)
  const [patients, setPatients] = useState<Patient[]>([])
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [book, setBook] = useState<RxBook | null>(null)
  const [overlay, setOverlay] = useState<Overlay | null>(null)
  const reduce = useReducedMotion()
  // Bundled data with the doctor's verifications and overrides (M7). Falls back to the
  // bundled data if the merge does not validate.
  const merged = useMemo(() => applyOverlay(base, overlay), [base, overlay])

  // The doctor's own medicines live in the overlay; a change that would fail the data check is
  // refused before it is stored.
  const storeOverlay = async (o: Overlay) => {
    const check = applyOverlay(base, o)
    if (check.issues.length) throw new Error(`Not saved: ${check.issues[0]}`)
    if (!vault) throw new Error('DosageRx is locked.')
    await vault.putOverlay(o)
    setOverlay(o)
  }
  const addMedicine = async (i: CustomMedicineInput) => {
    const by = doctor?.fullName?.trim() || 'the doctor'
    const now = new Date()
    const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(3)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 5)
    const m = buildCustomMedicine(i, by, todayISO(), rand)
    await storeOverlay(addCustomMedicine(overlay ?? emptyOverlay(), m, by, now.toISOString()))
  }
  const removeMedicine = async (drugId: string) => {
    if (!overlay) return
    await storeOverlay(removeCustomMedicine(overlay, drugId, doctor?.fullName?.trim() || 'the doctor', new Date().toISOString()))
  }
  const data = merged.data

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
    setWizStart(null)
    setReviewId(null)
    setIssuedId(null)
    setReturnToReview(false)
    setScreen('home')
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
    const events = ['pointerdown', 'keydown'] as const
    window.addEventListener('scroll', touch, { passive: true, capture: true })
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }))
    document.addEventListener('visibilitychange', onVis)
    return () => {
      clearInterval(t)
      events.forEach((e) => window.removeEventListener(e, touch))
      window.removeEventListener('scroll', touch, true)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [status, lock])

  const scrollToTop = () => {
    viewport.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }

  const go = (id: ScreenId) => {
    setDir(id === 'home' ? -1 : 1)
    setScreen(id)
    scrollToTop()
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
    setWizStart(null)
    setReviewId(null)
    setIssuedId(null)
    setReturnToReview(false)
    setSkipDoctor(false)
    setScreen('home')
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
    return <Setup vault={vault} onDone={() => void onUnlocked().then(() => go('home'))} />
  }
  if (status === 'locked') return <Unlock vault={vault} onUnlocked={() => void onUnlocked()} onWiped={() => void onWiped()} />

  const savePatient = async (p: Patient) => {
    await vault.putPatient(p)
    setPatients(await vault.listPatients())
  }

  /** Adds the confirmed dose to the patient's open prescription (one per patient, antibiotics
   *  included). The same drug twice is refused. */
  const addItem = async (p: Patient, s: ScreenState, days: number): Promise<AddOutcome> => {
    const today = todayISO()
    if (latestWeight(p)?.date !== today) return { ok: false, message: "Confirm today's weight before adding this medicine." }
    const c = view(data, s).confirmed
    if (!c) return { ok: false, message: 'This dose cannot be used.' }
    const match = patientMatch(s.inputs, p, today)
    if (!match.ok) return { ok: false, message: match.message }
    const now = new Date()
    const ovs = merged.applied && overlay
      ? Object.entries(overlay.overrides).flatMap(([key, fields]) => Object.entries(fields).map(([path, o]) => ({ key, path, value: o.value, source: o.source })))
      : []
    const made = makeItem(data, s.inputs, c, match, null, now, crypto.randomUUID(), ovs)
    if (!made.ok) return made
    const item = { ...made.item, durationDays: days }
    item.totalQuantity = suggestedTotal(item)
    const mine = (await vault.listDrafts()).filter((d) => d.patientId === p.id)
    // One prescription per patient: everything goes on their latest draft.
    const latest = mine.at(-1)
    if (latest) {
      const fit = canAddToDraft(latest, item)
      if (!fit.ok) return { ok: false, message: fit.message }
    }
    const draft: Draft = latest ?? { id: crypto.randomUUID(), patientId: p.id, items: [], createdAt: now.toISOString(), updatedAt: now.toISOString() }
    await vault.putDraft({ ...draft, items: [...draft.items, item], updatedAt: now.toISOString() })
    setDrafts(await vault.listDrafts())
    return { ok: true, note: null }
  }

  const startWizard = (start: typeof wizStart) => {
    setWizStart(start)
    setWizKey((k) => k + 1)
    go('wizard')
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

  if (!doctorReady(doctor) && !skipDoctor)
    return (
      <div className="app">
        <DoctorSetup doctor={doctor} onSkip={() => setSkipDoctor(true)}
          onSave={async (d) => { await vault.putDoctor(d); setDoctor(d) }} />
      </div>
    )

  const startPatient = wizStart ? patients.find((p) => p.id === wizStart.patientId) ?? null : null
  const reviewPatient = reviewId ? patients.find((p) => p.id === reviewId) ?? null : null
  const openReview = (id: string, fromWizard = false) => { setReviewId(id); setReviewFromWizard(fromWizard); setReturnToReview(false); go('review') }
  const openIssued = (id: string | null) => { setIssuedId(id); go('issued') }
  const titles = { patients: 'Patients', issued: 'Issued prescriptions', settings: 'Settings' }
  const title = screen === 'patients' || screen === 'issued' || screen === 'settings' ? titles[screen] : ''

  return (
    <div className="app app-shell" data-screen={screen}>
      <header className="topbar glass">
        <div className="topbar-row">
          <button type="button" className="brand brand-btn" onClick={() => go('home')} aria-label="Home"><Logo /><span className="brand-name">Dosage<span>Rx</span></span></button>
          <div className="spacer" />
          {screen === 'settings' && returnToReview && reviewId ? (
            <button type="button" className="text-btn topbar-return" onClick={() => openReview(reviewId)}><ChevronLeft {...IC} />Back to draft</button>
          ) : title && <span className="topbar-title">{title}</span>}
          <motion.button type="button" className="icon-btn" aria-label="Lock now" onClick={lock} {...PRESS}>
            <LockKeyhole size={19} strokeWidth={1.6} aria-hidden />
          </motion.button>
        </div>
      </header>

      <AnimatePresence mode="wait" custom={dir} initial={false}>
        <motion.div ref={viewport} className="screen-content" key={screen === 'wizard' ? `wizard-${wizKey}` : screen} custom={dir} variants={page} initial="initial" animate="animate" exit="exit">
          {screen === 'home' && (
            <Home doctor={doctor} drafts={drafts} patients={patients} rxs={book?.rxs ?? []} voided={new Set((book?.voids ?? []).map((v) => v.rxId))} onNew={() => startWizard(null)}
              onContinue={openReview} onOpen={(w) => {
                if (w === 'issued') openIssued(null)
                else { setReturnToReview(false); go(w) }
              }} onOpenRx={openIssued} />
          )}
          {screen === 'wizard' && (
            <Wizard key={wizKey} data={data} patients={patients} startPatient={startPatient} startAt={wizStart?.at ?? 'weight'}
              onSavePatient={savePatient} onAdd={addItem} onAddMedicine={addMedicine}
              onScrollToTop={scrollToTop} onExit={() => go(wizStart?.returnTo ?? 'home')} onReview={(id) => openReview(id, true)} />
          )}
          {screen === 'review' && (
            <Review fromWizard={reviewFromWizard} data={data} patient={reviewPatient} drafts={drafts.filter((d) => d.patientId === reviewId)} doctor={doctor} book={book}
              onScrollToTop={scrollToTop} onHome={() => go('home')} onOpenSettings={() => { setReturnToReview(true); go('settings') }}
              onAddMore={() => reviewPatient && startWizard({
                patientId: reviewPatient.id,
                at: latestWeight(reviewPatient)?.date === todayISO() ? 'drug' : 'weight',
                returnTo: 'review',
              })}
              onRemoveItem={async (d, itemId) => {
                const items = d.items.filter((i) => i.id !== itemId)
                if (items.length === 0) await vault.deleteDraft(d.id)
                else await vault.putDraft({ ...d, items, updatedAt: new Date().toISOString() })
                setDrafts(await vault.listDrafts())
              }}
              onFinalize={finalize}
              onVoid={async (rxId, reason) => {
                try { await vault.voidRx({ rxId, reason, at: new Date().toISOString() }) } finally { setBook(await vault.loadRxBook()) }
              }} />
          )}
          {screen === 'issued' && (
            <RxScreen data={data} book={book} initialRxId={issuedId}
              onVoid={async (rxId, reason) => {
                try { await vault.voidRx({ rxId, reason, at: new Date().toISOString() }) } finally { setBook(await vault.loadRxBook()) }
              }} />
          )}
          {screen === 'patients' && (
            <PatientsScreen patients={patients} rxs={book?.rxs ?? []} voided={new Set((book?.voids ?? []).map((v) => v.rxId))}
              doctor={doctor} data={data}
              onSave={savePatient}
              onDelete={async (id) => {
                await vault.deletePatient(id)
                for (const d of drafts) if (d.patientId === id) await vault.deleteDraft(d.id)
                setDrafts(await vault.listDrafts())
                setPatients(await vault.listPatients())
              }}
              onUse={(p) => startWizard({ patientId: p.id, at: 'weight', returnTo: 'patients' })} />
          )}
          {screen === 'settings' && (
            <ProfileScreen vault={vault} doctor={doctor} onDoctorSaved={setDoctor}
              onDataReplaced={async () => { await loadRecords(vault) }}
              onWiped={() => void onWiped()} />
          )}
          {screen === 'settings' && (
            <div className="stack">
              <MyMedicinesCard data={data} ids={(overlay?.custom?.drugs ?? []).map((d) => d.id)} onAdd={addMedicine} onRemove={removeMedicine} />
              <RefDataCard vault={vault} base={base} merged={data} overlay={overlay} issues={merged.issues} doctorName={doctor?.fullName ?? ''}
                onChange={storeOverlay} />
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}
