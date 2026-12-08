// Step-by-step screens (redesign, 2026-12-08): one question per screen.
//   Doctor setup (first launch): name → licence numbers → clinic → signature.
//   New prescription: patient (pick or add, one question at a time) → weight today →
//   medicine → what for → bottle/tablet → dose → days → add another or done.
//   Review: the prescription(s) for that patient → finalize → share.
//
// No warning taps on screen. The dose engine still runs every check; warnings are recorded
// with the item (autoConfirm), and only "not for this age"-type blocks and a dose over the
// maximum are shown, each as one plain line.

import { ArrowRight, ChevronLeft, ChevronRight, ClipboardCheck, Info, Pill, Plus, Search, UserRound } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { fmt, isLiquid, quantityAmount, unitName, type DrugDataFile } from '../engine'
import { directions, finalizeCheck, suggestedTotal, totalWords } from '../rx/rules'
import type { Draft, Rx } from '../rx/types'
import { autoConfirm, chooseDrug, chooseRule, emptyState, number, setInput, view, withPatient, type ScreenState } from '../screen/state'
import { ageFromBirthDate, isValidDate, shortDate, todayISO } from '../store/age'
import { latestWeight, patientName, type Doctor, type Patient } from '../store/types'
import type { RxBook } from '../store/vault'
import type { CustomMedicineInput } from '../store/customMedicine'
import { AddMedicineSheet } from './MyMedicines'
import { EASE, IC, PRESS } from './common'
import { DrawCheck, OralSyringe, TickProgress } from './doseVisuals'
import { IssuedView } from './RxScreen'
import { SignaturePad } from './SignaturePad'

// MARK: layout

type Stage = 'Patient' | 'Medicine' | 'Review'

const Flow = createContext<{
  progress?: number | null
  stage?: Stage
  context?: string
  /** True on the first screen of a new stage: the stage just finished draws its check. */
  justAdvanced?: boolean
  back: boolean
}>({ back: false })

const STAGES = [{ label: 'Patient', Icon: UserRound }, { label: 'Medicine', Icon: Pill }, { label: 'Review', Icon: ClipboardCheck }] as const

/** Finished stages show a check; only the one that just finished draws it, once. */
function PrescriptionProgress({ current, justAdvanced = false }: { current: Stage; justAdvanced?: boolean }) {
  const at = STAGES.findIndex((s) => s.label === current)
  return (
    <ol role="list" className="prescription-progress" aria-label="Prescription progress">
      {STAGES.map(({ label, Icon }, i) => (
        <li key={label} aria-current={i === at ? 'step' : undefined} className={i < at ? 'done' : undefined}>
          {i < at ? <DrawCheck draw={justAdvanced && i === at - 1} /> : <Icon {...IC} />}{label}{i < at && <span className="sr-only"> (done)</span>}
        </li>
      ))}
    </ol>
  )
}

const DOCTOR_STEPS = ['name', 'license', 'clinic', 'signature']
function progressOf(order: string[], step: string) {
  const i = order.indexOf(step)
  return i < 0 ? null : (i + 1) / order.length
}
/** Remembers the last position, so a screen can slide in from the side it came from. */
function useBack(pos: number) {
  const [prev, setPrev] = useState(pos)
  const [back, setBack] = useState(false)
  if (pos !== prev) {
    setPrev(pos)
    setBack(pos < prev)
  }
  return back
}

function Screen({ phase, mark, title, sub, children, onBack, next, nextLabel = 'Next', canNext = true, busy }: {
  phase?: string
  /** Shown above the title, outside the heading. */
  mark?: ReactNode
  title: string
  sub?: string
  children?: ReactNode
  onBack?: () => void
  next?: () => void
  nextLabel?: string
  canNext?: boolean
  busy?: boolean
}) {
  const reduce = useReducedMotion()
  const flow = useContext(Flow)
  const dx = reduce ? 0 : flow.back ? -16 : 16
  const heading = useRef<HTMLHeadingElement>(null)
  // Read once on mount, so a screen fading out never starts the draw.
  const [justAdvanced] = useState(!!flow.justAdvanced)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [title])
  return (
    <motion.main key={title} className="wiz" initial={{ opacity: 0, x: dx }} animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -dx / 2, transition: { duration: 0.12, ease: EASE } }} transition={{ duration: 0.3, ease: EASE }}>
      <div className="wiz-top">
        {onBack ? <button type="button" className="text-btn back-btn" onClick={onBack} disabled={busy}><ChevronLeft {...IC} />Back</button> : <span />}
        {phase && <span className="wiz-phase">{phase}</span>}
        {flow.context && <span className="wiz-phase wiz-context"><UserRound {...IC} />{flow.context}</span>}
      </div>
      {flow.stage && <PrescriptionProgress current={flow.stage} justAdvanced={justAdvanced} />}
      {flow.progress != null && <TickProgress value={flow.progress} />}
      <div className="wiz-heading">
        {mark}
        <h1 ref={heading} tabIndex={-1} className="wiz-q">{title}</h1>
        {sub && <p className="wiz-sub">{sub}</p>}
      </div>
      {next ? (
        <form className="wiz-form" onSubmit={(e) => { e.preventDefault(); if (canNext && !busy) next() }}>
          <div className="wiz-body">{children}</div>
          <div className="wiz-actions">
            <motion.button type="submit" className="primary-btn" disabled={!canNext || busy} {...PRESS}>
              {busy ? 'Saving…' : nextLabel}{!busy && <ArrowRight {...IC} />}
            </motion.button>
          </div>
        </form>
      ) : <div className="wiz-body">{children}</div>}
    </motion.main>
  )
}

function Field({ label, value, onChange, type = 'text', inputMode, placeholder, unit, autoFocus }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; inputMode?: 'decimal' | 'numeric' | 'text'
  placeholder?: string; unit?: string; autoFocus?: boolean
}) {
  return (
    <label className="wiz-field">
      <span className="label">{label}</span>
      <div className="input-wrap">
        <input aria-label={label} type={type} inputMode={inputMode} value={value} placeholder={placeholder} autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)} />
        {unit && <span className="unit">{unit}</span>}
      </div>
    </label>
  )
}

function Choice({ label, sub, onClick, pressed, disabled }: { label: string; sub?: string; onClick: () => void; pressed?: boolean; disabled?: boolean }) {
  return (
    <motion.button type="button" className="option wiz-choice" aria-pressed={pressed} disabled={disabled} onClick={onClick} {...PRESS}>
      <span className="grow">
        <span className="wiz-choice-label">{label}</span>
        {sub && <span className="sub">{sub}</span>}
      </span>
      <ChevronRight className="chev" {...IC} />
    </motion.button>
  )
}

// MARK: doctor setup

const doctorReady = (d: Doctor | null) => !!(d && d.fullName.trim() && d.prcLicenseNo.trim() && d.clinicAddress.trim() && d.contact.trim() && d.signaturePng)
export { doctorReady }

export function DoctorSetup({ doctor, onSave, onSkip }: { doctor: Doctor | null; onSave: (d: Doctor) => Promise<void>; onSkip: () => void }) {
  const [step, setStep] = useState<'name' | 'license' | 'clinic' | 'signature'>('name')
  const docBack = useBack(DOCTOR_STEPS.indexOf(step))
  const [d, setD] = useState<Doctor>(() => doctor ?? {
    fullName: '', credentials: 'MD', prcLicenseNo: '', ptrNo: '', s2LicenseNo: '', clinicName: '', clinicAddress: '', contact: '', signaturePng: null,
    updatedAt: new Date().toISOString(),
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof Doctor>(k: K, v: Doctor[K]) => setD((x) => ({ ...x, [k]: v }))
  const phase = 'Your details (printed on prescriptions)'
  const skip = <button type="button" className="text-btn wiz-skip" onClick={onSkip}>Do this later</button>
  return (
    <Flow.Provider value={{ progress: progressOf(DOCTOR_STEPS, step), back: docBack }}>
    <AnimatePresence mode="wait">
      {step === 'name' && (
        <Screen phase={phase} title="What is your name?" next={() => setStep('license')} canNext={!!d.fullName.trim()}>
          <Field label="Full name" value={d.fullName} onChange={(v) => set('fullName', v)} placeholder="As on your PRC ID" />
          <Field label="Credentials" value={d.credentials} onChange={(v) => set('credentials', v)} placeholder="MD, FPPS" />
          {skip}
        </Screen>
      )}
      {step === 'license' && (
        <Screen phase={phase} title="Your licence numbers" onBack={() => setStep('name')} next={() => setStep('clinic')} canNext={!!d.prcLicenseNo.trim()}>
          <Field label="PRC license no." value={d.prcLicenseNo} onChange={(v) => set('prcLicenseNo', v)} inputMode="numeric" />
          <Field label="PTR no." value={d.ptrNo} onChange={(v) => set('ptrNo', v)} />
          <Field label="S2 license no. (if any)" value={d.s2LicenseNo} onChange={(v) => set('s2LicenseNo', v)} />
        </Screen>
      )}
      {step === 'clinic' && (
        <Screen phase={phase} title="Your clinic" onBack={() => setStep('license')} next={() => setStep('signature')} canNext={!!(d.clinicAddress.trim() && d.contact.trim())}>
          <Field label="Clinic name" value={d.clinicName} onChange={(v) => set('clinicName', v)} />
          <Field label="Clinic address" value={d.clinicAddress} onChange={(v) => set('clinicAddress', v)} />
          <Field label="Clinic contact" value={d.contact} onChange={(v) => set('contact', v)} inputMode="numeric" />
        </Screen>
      )}
      {step === 'signature' && (
        <Screen phase={phase} title="Sign here" sub="Draw your signature with your finger." onBack={() => setStep('clinic')} nextLabel="Save" busy={busy}
          canNext={!!d.signaturePng}
          next={async () => {
            setBusy(true)
            setError(null)
            try { await onSave({ ...d, updatedAt: new Date().toISOString() }) }
            catch { setError('Could not save your details. Try again.') }
            finally { setBusy(false) }
          }}>
          <SignaturePad value={d.signaturePng} onChange={(png) => set('signaturePng', png)} />
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
    </AnimatePresence>
    </Flow.Provider>
  )
}

// MARK: new prescription

type Step = 'who' | 'name' | 'birth' | 'sex' | 'address' | 'consent' | 'weight' | 'drug' | 'indication' | 'product' | 'dose' | 'days' | 'more'
type NewPatient = { lastName: string; firstName: string; middleName: string; birthDate: string; sex: Patient['sex'] | null; address: string }

export type AddOutcome = { ok: true; note: string | null } | { ok: false; message: string }

export function Wizard({ data, patients, startPatient, startAt, onSavePatient, onAdd, onAddMedicine, onReview, onExit, onScrollToTop }: {
  data: DrugDataFile
  patients: Patient[]
  /** A known patient: skip the patient questions and start at their weight or at the medicine. */
  startPatient: Patient | null
  startAt: 'weight' | 'drug'
  onSavePatient: (p: Patient) => Promise<void>
  onAdd: (p: Patient, s: ScreenState, days: number) => Promise<AddOutcome>
  onAddMedicine: (i: CustomMedicineInput) => Promise<void>
  onReview: (patientId: string) => void
  onExit: () => void
  onScrollToTop: () => void
}) {
  const today = todayISO()
  const [steps, setSteps] = useState<Step[]>([startPatient ? startAt : 'who'])
  const step = steps[steps.length - 1]
  const cameBack = useBack(steps.length)
  const go = (s: Step) => { setError(null); setSteps((x) => [...x, s]); onScrollToTop() }
  const back = () => {
    if (busy) return
    setError(null)
    if (steps.length > 1) { setSteps((x) => x.slice(0, -1)); onScrollToTop() }
    else onExit()
  }
  const [patient, setPatient] = useState<Patient | null>(startPatient)
  const [np, setNp] = useState<NewPatient>({ lastName: '', firstName: '', middleName: '', birthDate: '', sex: null, address: '' })
  const [patientQuery, setPatientQuery] = useState('')
  const [medicineQuery, setMedicineQuery] = useState('')
  const [addingMed, setAddingMed] = useState(false)
  const [weightText, setWeightText] = useState(() => {
    const w = startPatient ? latestWeight(startPatient) : null
    return w?.date === today ? String(w.kg) : ''
  })
  const [calc, setCalc] = useState<ScreenState>(() => (startPatient ? withPatient(data, emptyState, startPatient, today) : emptyState))
  const [changing, setChanging] = useState(false)
  const [daysText, setDaysText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<{ name: string; note: string | null } | null>(null)
  const v = useMemo(() => view(data, calc), [data, calc])
  const first = patient?.firstName || np.firstName || 'the child'
  const stage = ['who', 'name', 'birth', 'sex', 'address', 'consent', 'weight'].includes(step) ? 'Patient' : 'Medicine'
  const w = patient ? latestWeight(patient) : null
  const context = stage === 'Medicine' && patient ? `${patient.firstName} ${patient.lastName} · ${weightText} kg` : undefined
  // The step where the stage last moved forward (Patient to Medicine); going back clears it.
  const [prevStage, setPrevStage] = useState(stage)
  const [advancedAt, setAdvancedAt] = useState<Step | null>(null)
  if (stage !== prevStage) {
    setPrevStage(stage)
    setAdvancedAt(stage === 'Medicine' ? step : null)
  }

  const shownPatients = useMemo(() => {
    const words = patientQuery.toLowerCase().split(/[\s,]+/).filter(Boolean)
    return patients.filter((p) => {
      const name = [p.firstName, p.middleName, p.lastName].join(' ').toLowerCase()
      return words.every((word) => name.includes(word))
    })
  }, [patients, patientQuery])
  const medicineHits = useMemo(() => view(data, setInput(calc, 'query', medicineQuery)).hits, [data, calc, medicineQuery])

  const age = isValidDate(np.birthDate) ? ageFromBirthDate(np.birthDate, today) : null

  const pickPatient = (p: Patient) => {
    setPatient(p)
    const w = latestWeight(p)
    setWeightText(w?.date === today ? String(w.kg) : '')
    go('weight')
  }

  const saveNew = async (by: Patient['consent']['by']) => {
    setBusy(true)
    setError(null)
    try {
      const now = new Date().toISOString()
      const p: Patient = {
        id: crypto.randomUUID(), lastName: np.lastName.trim(), firstName: np.firstName.trim(), middleName: np.middleName.trim(),
        birthDate: np.birthDate, sex: np.sex ?? 'female', address: np.address.trim(), weights: [], consent: { date: today, by }, createdAt: now, updatedAt: now,
      }
      await onSavePatient(p)
      setPatient(p)
      setWeightText('')
      setSteps(['who', 'weight'])
      onScrollToTop()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const kg = number(weightText)
  const saveWeight = async () => {
    if (!patient || kg == null || !(kg > 0 && kg < 300)) return
    setBusy(true)
    try {
      let p = patient
      const w = latestWeight(p)
      // A measurement recorded on a previous day never fills in today's weight.
      if (w?.date !== today || w.kg !== kg) {
        p = { ...p, weights: [...p.weights.filter((x) => x.date !== today), { date: today, kg }], updatedAt: new Date().toISOString() }
        await onSavePatient(p)
        setPatient(p)
      }
      setCalc(withPatient(data, emptyState, p, today))
      setMedicineQuery('')
      go('drug')
    } catch {
      setError("Could not save today's weight. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const pickDrug = (id: string) => {
    if (!patient) return
    const s = chooseDrug(data, withPatient(data, emptyState, patient, today), id)
    setCalc(s)
    setChanging(false)
    const vs = view(data, s)
    // a rule already chosen (only one, or the one for the child's age) skips the question
    if (vs.rules.length > 1 && !s.inputs.ruleId) return go('indication')
    afterRule(s)
  }
  const afterRule = (s: ScreenState) => {
    const ps = view(data, s).products
    if (ps.length === 1) {
      setCalc(setInput(s, 'productId', ps[0].id))
      return go('dose')
    }
    go('product')
  }
  const pickRule = (id: string) => {
    const s = chooseRule(data, calc, id, true)
    setCalc(s)
    afterRule(s)
  }

  const r = v.result
  const doseText = r ? `${fmt(quantityAmount(r.quantity))} ${r.quantity.kind === 'volume' ? 'mL' : v.product ? unitName(v.product.form) + (quantityAmount(r.quantity) === 1 ? '' : 's') : ''}` : ''
  const overMax = r?.warnings.filter((w) => w.code === 'cappedAtMax' || w.code === 'aboveRuleMaximum') ?? []
  const blockText = v.outcome?.kind === 'blocked' ? v.outcome.blocks[0]?.message ?? 'This dose cannot be calculated.' : null

  const confirmAndGo = () => {
    const s = autoConfirm(data, calc)
    const c = view(data, s)
    setCalc(s)
    if (!c.confirmed) return setError(c.error ?? 'This dose cannot be used.')
    setError(null)
    const rule = c.rule
    const fixed = rule?.durationDays && rule.durationDays.min === rule.durationDays.max ? rule.durationDays.min : null
    setDaysText(String(fixed ?? rule?.defaultDurationDays ?? ''))
    go('days')
  }

  const days = number(daysText)
  const daysOk = days != null && Number.isInteger(days) && days >= 1 && days <= 90
  const totalPreview = v.confirmed && daysOk ? totalWords({
    totalQuantity: suggestedTotal({ doseAmount: v.confirmed.finalQuantity, dosesPerDay: v.confirmed.calculated.dosesPerDay, durationDays: days, liquid: v.confirmed.calculated.quantity.kind === 'volume' }),
    productId: v.confirmed.calculated.productId,
    productLabel: v.product?.labelText ?? '',
    liquid: v.confirmed.calculated.quantity.kind === 'volume',
  }, data) : null

  const add = async () => {
    if (!patient || !daysOk) return
    setBusy(true)
    setError(null)
    try {
      const res = await onAdd(patient, calc, days!)
      if (!res.ok) return setError(res.message)
      setAdded({ name: v.drug?.genericName ?? 'Medicine', note: res.note })
      go('more')
    } catch {
      setError('Could not save this medicine. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const another = () => {
    if (!patient) return
    setCalc(withPatient(data, emptyState, patient, today))
    setMedicineQuery('')
    setSteps(['drug'])
    onScrollToTop()
  }

  const flow = { stage, context, justAdvanced: advancedAt === step, back: cameBack } as const
  return (
    <Flow.Provider value={flow}>
    <AnimatePresence mode="wait">
      {step === 'who' && (
        <Screen title="Who is the patient?" onBack={back}>
          <motion.button type="button" className={patients.length ? 'secondary-btn wizard-new' : 'primary-btn wizard-new'}
            onClick={() => {
              setNp({ lastName: '', firstName: '', middleName: '', birthDate: '', sex: null, address: '' })
              go('name')
            }} {...PRESS}><Plus {...IC} />New patient</motion.button>
          {patients.length > 0 && (
            <>
              <div className="input-wrap wiz-search">
                <Search {...IC} className="search-icon" />
                <input type="search" aria-label="Search patients" placeholder="Search saved patients" value={patientQuery} onChange={(e) => setPatientQuery(e.target.value)} />
              </div>
              <div className="options">
                {shownPatients.length === 0 && <p className="wiz-note" role="status">No patients match your search.</p>}
                {shownPatients.map((p) => {
                  const a = ageFromBirthDate(p.birthDate, today)
                  return <Choice key={p.id} label={patientName(p)} sub={a ? `${a.years} y ${a.months} mo` : undefined} onClick={() => pickPatient(p)} />
                })}
              </div>
            </>
          )}
        </Screen>
      )}
      {step === 'name' && (
        <Screen title="What is the child's name?" onBack={back} next={() => go('birth')} canNext={!!(np.lastName.trim() && np.firstName.trim())}>
          <Field label="First name" value={np.firstName} onChange={(x) => setNp({ ...np, firstName: x })} />
          <Field label="Last name" value={np.lastName} onChange={(x) => setNp({ ...np, lastName: x })} />
          <Field label="Middle name (optional)" value={np.middleName} onChange={(x) => setNp({ ...np, middleName: x })} />
        </Screen>
      )}
      {step === 'birth' && (
        <Screen title={`When was ${first} born?`} onBack={back} next={() => go('sex')} canNext={!!age && age.years < 18}>
          <Field label="Birth date" type="date" value={np.birthDate} onChange={(x) => setNp({ ...np, birthDate: x })} />
          {age && age.years < 18 && <p className="wiz-note">{age.years} y {age.months} mo</p>}
          {age && age.years >= 18 && <p className="wiz-note">DosageRx is for children under 18.</p>}
          {np.birthDate && !age && <p className="wiz-note">That date is not valid.</p>}
        </Screen>
      )}
      {step === 'sex' && (
        <Screen title={`Is ${first} a girl or a boy?`} onBack={back}>
          <div className="options">
            <Choice label="Girl" pressed={np.sex === 'female'} onClick={() => { setNp({ ...np, sex: 'female' }); go('address') }} />
            <Choice label="Boy" pressed={np.sex === 'male'} onClick={() => { setNp({ ...np, sex: 'male' }); go('address') }} />
          </div>
        </Screen>
      )}
      {step === 'address' && (
        <Screen title={`Where does ${first} live?`} sub="City or municipality is enough." onBack={back} next={() => go('consent')} canNext={!!np.address.trim()}>
          <Field label="Address" value={np.address} onChange={(x) => setNp({ ...np, address: x })} />
        </Screen>
      )}
      {step === 'consent' && (
        <Screen title="Who agreed to keep this record on this phone?" sub="It stays encrypted on this phone and is used only for prescriptions." onBack={back} busy={busy}>
          <div className="options">
            <Choice disabled={busy} label="The parent" onClick={() => void saveNew('parent')} />
            <Choice disabled={busy} label="The guardian" onClick={() => void saveNew('guardian')} />
            <Choice disabled={busy} label="The patient" onClick={() => void saveNew('patient')} />
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'weight' && (
        <Screen title={`How much does ${first} weigh today?`} onBack={back} next={() => void saveWeight()} busy={busy}
          canNext={kg != null && kg > 0 && kg < 300}>
          <Field label="Weight" value={weightText} onChange={setWeightText} inputMode="decimal" unit="kg" placeholder="0" />
          {w && <p className="wiz-note weight-note">{w.date === today ? 'Saved today' : `Last recorded ${shortDate(w.date, true)}`} · {w.kg} kg</p>}
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'drug' && (
        <Screen title="Which medicine?" onBack={back}>
          <div className="input-wrap wiz-search">
            <Search {...IC} className="search-icon" />
            <input type="search" aria-label="Search medicines" placeholder="Generic or brand name" value={medicineQuery} onChange={(e) => setMedicineQuery(e.target.value)} />
          </div>
          <div className="options">
            {medicineHits.length === 0 && <p className="wiz-note" role="status">No medicines match your search.</p>}
            {medicineHits.map((h) => (
              <Choice key={h.drug.id} label={h.drug.genericName}
                sub={[h.drug.drugClass === 'Your medicine' ? 'Your medicine' : '', h.drug.brandNames.slice(0, 3).join(', ')].filter(Boolean).join(' · ') || undefined}
                onClick={() => pickDrug(h.drug.id)} />
            ))}
          </div>
          <motion.button type="button" className="text-btn add-med-btn" onClick={() => setAddingMed(true)} {...PRESS}><Plus {...IC} />Add your own medicine</motion.button>
          <AddMedicineSheet open={addingMed} onClose={() => setAddingMed(false)} onSave={onAddMedicine} />
        </Screen>
      )}
      {step === 'indication' && (
        <Screen title="What is it for?" sub={v.drug?.genericName} onBack={back}>
          <div className="options">
            {v.rules.map((x) => <Choice key={x.id} label={x.indication} onClick={() => pickRule(x.id)} />)}
          </div>
        </Screen>
      )}
      {step === 'product' && (
        <Screen title="Which bottle or tablet?" sub={v.drug?.genericName} onBack={back}>
          <div className="options">
            {v.products.map((p) => (
              <Choice key={p.id} label={p.labelText} sub={isLiquid(p.form) ? 'Liquid' : undefined}
                onClick={() => { setCalc(setInput(calc, 'productId', p.id)); go('dose') }} />
            ))}
          </div>
        </Screen>
      )}
      {step === 'dose' && (
        <Screen title={v.drug?.genericName ?? 'Dose'} sub={v.product?.labelText} onBack={back}
          next={r ? confirmAndGo : undefined} nextLabel="Use this dose">
          {r ? (
            <div className="big-dose" role="region" aria-label="Dose">
              <div className="dose-caption">Amount per dose</div>
              <div className="big-dose-amount"><span className="sr-only">Give </span>{doseText}</div>
              <div className="big-dose-freq">{r.frequencyLabel}</div>
              {r.quantity.kind === 'volume' && <OralSyringe ml={r.quantity.ml} />}
              <div className="fine">{fmt(r.deliveredMgPerDose)} mg per dose</div>
            </div>
          ) : (
            <p className="wiz-note" role="status">{blockText ?? 'Choose the options above.'}</p>
          )}
          {overMax.map((w) => <p key={w.code} className="wiz-note">{w.message}</p>)}
          {v.rule && v.rule.frequencyOptions.length > 1 && (
            <div className="options" style={{ marginTop: 12 }} role="group" aria-label="How often">
              {v.rule.frequencyOptions.map((o) => (
                <motion.button key={o.label} type="button" className="chip" aria-pressed={calc.inputs.frequency?.label === o.label}
                  onClick={() => setCalc(setInput(calc, 'frequency', o))} {...PRESS}>{o.label}</motion.button>
              ))}
            </div>
          )}
          {v.range && (
            changing ? (
              <Field label={`Dose in ${v.range.unit}`} value={calc.inputs.chosenValueText} onChange={(x) => setCalc(setInput(calc, 'chosenValueText', x))}
                inputMode="decimal" unit={v.range.unit} autoFocus />
            ) : (
              <button type="button" className="text-btn" onClick={() => setChanging(true)}>
                Change dose ({calc.inputs.chosenValueText} {v.range.unit})
              </button>
            )
          )}
          {!r && <button type="button" className="text-btn" onClick={another}>Choose another medicine</button>}
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'days' && (
        <Screen title="For how many days?" sub={v.drug?.genericName} onBack={back} next={() => void add()} nextLabel="Add to prescription" canNext={daysOk} busy={busy}>
          <Field label="Days" value={daysText} onChange={setDaysText} inputMode="numeric" unit="days" />
          {totalPreview != null && <p className="wiz-note">Total to dispense <strong>{totalPreview}</strong></p>}
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'more' && (
        <Screen mark={<span className="wiz-added"><DrawCheck size={20} /></span>} title={`${added?.name ?? 'Medicine'} added`} sub={added?.note ?? undefined}>
          <div className="options">
            <Choice label="Add another medicine" onClick={another} />
          </div>
          <motion.button type="button" className="primary-btn" style={{ marginTop: 16 }} onClick={() => patient && onReview(patient.id)} {...PRESS}>
            Done: see the prescription
          </motion.button>
        </Screen>
      )}
    </AnimatePresence>
    </Flow.Provider>
  )
}

// MARK: review and finalize

export function Review({ fromWizard = false, data, patient, drafts, doctor, book, onRemoveItem, onFinalize, onVoid, onAddMore, onOpenSettings, onHome, onScrollToTop }: {
  data: DrugDataFile
  patient: Patient | null
  drafts: Draft[]
  doctor: Doctor | null
  book: RxBook | null
  onRemoveItem: (d: Draft, itemId: string) => Promise<void>
  onFinalize: (d: Draft) => Promise<Rx>
  onVoid: (rxId: string, reason: string) => Promise<void>
  onAddMore: () => void
  onOpenSettings: () => void
  onHome: () => void
  onScrollToTop: () => void
  /** Arrived from the wizard's last step, so the finished Medicine stage draws its check. */
  fromWizard?: boolean
}) {
  const [issued, setIssued] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [])
  const today = todayISO()
  const weight = patient ? latestWeight(patient) : null
  const age = patient ? ageFromBirthDate(patient.birthDate, today) : null
  const voids = new Map((book?.voids ?? []).map((v) => [v.rxId, v]))
  const hashFor = new Map((book?.log ?? []).filter((e) => e.type === 'finalize').map((e) => [e.rxId, e.hash]))
  const issuedRxs = (book?.rxs ?? []).filter((r) => issued.includes(r.id))
  const missingDetails = !doctorReady(doctor)

  const update = async (action: string, run: () => Promise<void>, failure: string) => {
    setBusy(action)
    setError(null)
    try {
      await run()
      heading.current?.focus({ preventScroll: true })
    } catch (e) {
      setError(e instanceof Error ? e.message : failure)
    } finally {
      setBusy(null)
    }
  }

  return (
    <main className="wiz review">
      <div className="wiz-top">
        <button type="button" className="text-btn back-btn" onClick={onHome} disabled={busy !== null}><ChevronLeft {...IC} />Home</button>
      </div>
      <PrescriptionProgress current="Review" justAdvanced={fromWizard} />
      <div className="wiz-heading">
        <h1 className="wiz-q" ref={heading} tabIndex={-1}>{issuedRxs.length && !drafts.length ? 'Prescription issued' : 'Review prescription'}</h1>
      </div>
      {patient && (
        <div className="review-patient card">
          <span className="home-icon"><UserRound {...IC} /></span>
          <div>
            <strong>{patientName(patient)}</strong>
            <div className="sub">
              {age && <span>{age.years} y {age.months} mo</span>}
              {weight && <span>{weight.kg} kg · {weight.date === today ? 'saved today' : `recorded ${shortDate(weight.date, true)}`}</span>}
            </div>
          </div>
        </div>
      )}
      {drafts.map((d, n) => {
        const check = finalizeCheck(data, d, doctor, patient, today)
        return (
          <section key={d.id} className="card review-card">
            <h2 className="card-title review-card-title">
              {drafts.length > 1 ? `Prescription ${n + 1} of ${drafts.length}` : `${d.items.length} ${d.items.length === 1 ? 'medicine' : 'medicines'}`}
            </h2>
            <ol className="review-items">
              {d.items.map((it) => (
                <li key={it.id}>
                  <div className="review-med-head">
                    <div><strong>{it.genericName}</strong><div className="sub">{it.productLabel}</div></div>
                    <button type="button" className="text-btn danger-text" aria-label={`Remove ${it.genericName}`} disabled={busy !== null}
                      onClick={() => void update(it.id, () => onRemoveItem(d, it.id), 'Could not remove this medicine.')}>Remove</button>
                  </div>
                  <p className="review-directions">{directions(it, data)}</p>
                  <div className="review-total">Dispense <strong>{totalWords(it, data)}</strong></div>
                </li>
              ))}
            </ol>
            {check.blocking.length > 0 && (
              <div className="wiz-note review-block">
                <ul>{check.blocking.map((b) => <li key={b}>{b}</li>)}</ul>
                {missingDetails && <button type="button" className="text-btn" onClick={onOpenSettings}>Complete clinic details</button>}
              </div>
            )}
            {d.items.some((it) => it.unverified)
              ? <p className="review-status"><Info {...IC} />Unverified reference data · Issued copy marked DRAFT</p>
              : null}
            <div className="review-actions">
              {patient && n === drafts.length - 1 && <motion.button type="button" className="secondary-btn" disabled={busy !== null} onClick={onAddMore} {...PRESS}>
                <Plus {...IC} />Add another medicine
              </motion.button>}
              {check.blocking.length === 0 && (
                <motion.button type="button" className="primary-btn" disabled={busy !== null}
                  onClick={() => void update(d.id, async () => {
                    const rx = await onFinalize(d)
                    setIssued((x) => [...x, rx.id])
                    onScrollToTop()
                  }, 'Could not finalize this prescription.')} {...PRESS}>
                  {busy === d.id ? 'Finalizing…' : 'Finalize prescription'}{busy !== d.id && <ArrowRight {...IC} />}
                </motion.button>
              )}
            </div>
            {check.blocking.length === 0 && <p className="fine review-lock">After finalizing, changes require voiding the prescription.</p>}
          </section>
        )
      })}
      {error && <p className="error-text" role="alert">{error}</p>}
      {issuedRxs.map((rx) => (
        <motion.section key={rx.id} className="card" aria-label={`Rx ${rx.serial}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: EASE }}>
          <h2 className="card-title issued-title"><DrawCheck />Rx {rx.serial} issued</h2>
          <IssuedView rx={rx} data={data} voided={voids.get(rx.id) ?? null} logHash={hashFor.get(rx.id) ?? null} onVoid={(reason) => onVoid(rx.id, reason)} />
        </motion.section>
      ))}
      {drafts.length === 0 && issuedRxs.length === 0 && (
        <section className="card">
          <p className="hint">There are no medicines left in this draft.</p>
          {patient && <button type="button" className="secondary-btn" onClick={onAddMore}><Plus {...IC} />Add a medicine</button>}
        </section>
      )}
      {drafts.length === 0 && <motion.button type="button" className="secondary-btn review-done" onClick={onHome} {...PRESS}>Done</motion.button>}
    </main>
  )
}
