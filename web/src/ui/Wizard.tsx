// Step-by-step screens (redesign, 2026-12-08): one question per screen.
//   Doctor setup (first launch): name → licence numbers → clinic → signature.
//   New prescription: patient (pick or add, one question at a time) → weight today →
//   medicine → what for → bottle/tablet → dose → days → add another or done.
//   Review: the prescription(s) for that patient → finalize → share.
//
// No warning taps on screen. The dose engine still runs every check; warnings are recorded
// with the item (autoConfirm), and only "not for this age"-type blocks and a dose over the
// maximum are shown, each as one plain line.

import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { fmt, isLiquid, quantityAmount, unitName, type DrugDataFile } from '../engine'
import { directions, finalizeCheck, totalWords } from '../rx/rules'
import type { Draft, Rx } from '../rx/types'
import { autoConfirm, chooseDrug, chooseRule, emptyState, number, setInput, view, withPatient, type ScreenState } from '../screen/state'
import { ageFromBirthDate, isValidDate, todayISO } from '../store/age'
import { latestWeight, patientName, type Doctor, type Patient } from '../store/types'
import type { RxBook } from '../store/vault'
import type { CustomMedicineInput } from '../store/customMedicine'
import { AddMedicineSheet } from './MyMedicines'
import { EASE, IC, PRESS } from './common'
import { CountUp, DrawCheck, OralSyringe, TickProgress } from './doseVisuals'
import { IssuedView } from './RxScreen'
import { SignaturePad } from './SignaturePad'

// MARK: layout

/** Where the current screen sits in its group of questions (0..1), and whether we came back. */
const Flow = createContext<{ progress: number | null; back: boolean }>({ progress: null, back: false })
const PATIENT_STEPS = ['who', 'name', 'birth', 'sex', 'address', 'consent', 'weight']
const MEDICINE_STEPS = ['drug', 'indication', 'product', 'dose', 'days', 'more']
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

function Screen({ phase, title, sub, children, onBack, next, nextLabel = 'Next', canNext = true, busy }: {
  phase?: string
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
  return (
    <motion.main key={title} className="wiz" initial={{ opacity: 0, x: dx }} animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -dx / 2, transition: { duration: 0.12, ease: EASE } }} transition={{ duration: 0.3, ease: EASE }}>
      <div className="wiz-top">
        {onBack ? <button type="button" className="text-btn back-btn" onClick={onBack}><ChevronLeft {...IC} />Back</button> : <span />}
        {phase && <span className="wiz-phase">{phase}</span>}
      </div>
      {flow.progress != null && <TickProgress value={flow.progress} />}
      <h1 className="wiz-q">{title}</h1>
      {sub && <p className="wiz-sub">{sub}</p>}
      <div className="wiz-body">{children}</div>
      {next && (
        <div className="wiz-actions">
          <motion.button type="button" className="primary-btn" disabled={!canNext || busy} onClick={next} {...PRESS}>{busy ? 'Saving…' : nextLabel}</motion.button>
        </div>
      )}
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

function Choice({ label, sub, onClick, pressed }: { label: string; sub?: string; onClick: () => void; pressed?: boolean }) {
  return (
    <motion.button type="button" className="option wiz-choice" aria-pressed={pressed} onClick={onClick} {...PRESS}>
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
  const set = <K extends keyof Doctor>(k: K, v: Doctor[K]) => setD((x) => ({ ...x, [k]: v }))
  const phase = 'Your details (printed on prescriptions)'
  const skip = <button type="button" className="text-btn wiz-skip" onClick={onSkip}>Do this later</button>
  return (
    <Flow.Provider value={{ progress: progressOf(DOCTOR_STEPS, step), back: docBack }}>
    <AnimatePresence mode="wait">
      {step === 'name' && (
        <Screen phase={phase} title="What is your name?" next={() => setStep('license')} canNext={!!d.fullName.trim()}>
          <Field label="Full name" value={d.fullName} onChange={(v) => set('fullName', v)} placeholder="As on your PRC ID" autoFocus />
          <Field label="Credentials" value={d.credentials} onChange={(v) => set('credentials', v)} placeholder="MD, FPPS" />
          {skip}
        </Screen>
      )}
      {step === 'license' && (
        <Screen phase={phase} title="Your licence numbers" onBack={() => setStep('name')} next={() => setStep('clinic')} canNext={!!d.prcLicenseNo.trim()}>
          <Field label="PRC license no." value={d.prcLicenseNo} onChange={(v) => set('prcLicenseNo', v)} inputMode="numeric" autoFocus />
          <Field label="PTR no." value={d.ptrNo} onChange={(v) => set('ptrNo', v)} />
          <Field label="S2 license no. (if any)" value={d.s2LicenseNo} onChange={(v) => set('s2LicenseNo', v)} />
        </Screen>
      )}
      {step === 'clinic' && (
        <Screen phase={phase} title="Your clinic" onBack={() => setStep('license')} next={() => setStep('signature')} canNext={!!(d.clinicAddress.trim() && d.contact.trim())}>
          <Field label="Clinic name" value={d.clinicName} onChange={(v) => set('clinicName', v)} autoFocus />
          <Field label="Clinic address" value={d.clinicAddress} onChange={(v) => set('clinicAddress', v)} />
          <Field label="Clinic contact" value={d.contact} onChange={(v) => set('contact', v)} inputMode="numeric" />
        </Screen>
      )}
      {step === 'signature' && (
        <Screen phase={phase} title="Sign here" sub="Draw your signature with your finger." onBack={() => setStep('clinic')} nextLabel="Save" busy={busy}
          canNext={!!d.signaturePng}
          next={async () => { setBusy(true); try { await onSave({ ...d, updatedAt: new Date().toISOString() }) } finally { setBusy(false) } }}>
          <SignaturePad value={d.signaturePng} onChange={(png) => set('signaturePng', png)} />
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

export function Wizard({ data, patients, startPatient, startAt, onSavePatient, onAdd, onAddMedicine, onReview, onExit }: {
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
}) {
  const today = todayISO()
  const [steps, setSteps] = useState<Step[]>([startPatient ? startAt : 'who'])
  const step = steps[steps.length - 1]
  const cameBack = useBack(steps.length)
  const go = (s: Step) => { setSteps((x) => [...x, s]); window.scrollTo({ top: 0 }) }
  const back = () => (steps.length > 1 ? setSteps((x) => x.slice(0, -1)) : onExit())
  const [patient, setPatient] = useState<Patient | null>(startPatient)
  const [np, setNp] = useState<NewPatient>({ lastName: '', firstName: '', middleName: '', birthDate: '', sex: null, address: '' })
  const [query, setQuery] = useState('')
  const [addingMed, setAddingMed] = useState(false)
  const [weightText, setWeightText] = useState(() => (startPatient && latestWeight(startPatient) ? fmt(latestWeight(startPatient)!.kg) : ''))
  const [calc, setCalc] = useState<ScreenState>(() => (startPatient ? withPatient(data, emptyState, startPatient, today) : emptyState))
  const [changing, setChanging] = useState(false)
  const [daysText, setDaysText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<{ name: string; note: string | null } | null>(null)
  const v = useMemo(() => view(data, calc), [data, calc])
  const first = patient?.firstName || np.firstName || 'the child'
  const P = 'Patient'
  const M = patient ? `Medicine for ${patient.firstName}` : 'Medicine'

  const shownPatients = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? patients.filter((p) => `${p.lastName} ${p.firstName} ${p.middleName}`.toLowerCase().includes(q)) : patients
  }, [patients, query])

  const age = isValidDate(np.birthDate) ? ageFromBirthDate(np.birthDate, today) : null

  const pickPatient = (p: Patient) => {
    setPatient(p)
    const w = latestWeight(p)
    setWeightText(w ? fmt(w.kg) : '')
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
      go('weight')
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
      // The prescription weight must be the recorded weight: record today's weight if it changed.
      if (!w || w.kg !== kg) {
        p = { ...p, weights: [...p.weights.filter((x) => x.date !== today), { date: today, kg }], updatedAt: new Date().toISOString() }
        await onSavePatient(p)
        setPatient(p)
      }
      setCalc((c) => withPatient(data, c, p, today))
      go('drug')
    } finally {
      setBusy(false)
    }
  }

  const pickDrug = (id: string) => {
    const s = chooseDrug(data, { ...calc, inputs: { ...calc.inputs, drugId: null, ruleId: null, productId: null } }, id)
    setCalc(s)
    setChanging(false)
    setQuery('')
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
  const totalPreview = r && daysOk ? Math.ceil(quantityAmount(r.quantity) * r.dosesPerDay * days! - 1e-9) : null

  const add = async () => {
    if (!patient || !daysOk) return
    setBusy(true)
    setError(null)
    try {
      const res = await onAdd(patient, calc, days!)
      if (!res.ok) return setError(res.message)
      setAdded({ name: v.drug?.genericName ?? 'Medicine', note: res.note })
      go('more')
    } finally {
      setBusy(false)
    }
  }

  const another = () => {
    if (!patient) return
    setCalc(withPatient(data, emptyState, patient, today))
    setSteps(['drug'])
  }

  const flow = { progress: progressOf(PATIENT_STEPS.includes(step) ? PATIENT_STEPS : MEDICINE_STEPS, step), back: cameBack }
  return (
    <Flow.Provider value={flow}>
    <AnimatePresence mode="wait">
      {step === 'who' && (
        <Screen phase={P} title="Who is the patient?" onBack={back}>
          <motion.button type="button" className="primary-btn" onClick={() => go('name')} {...PRESS}><Plus {...IC} />New patient</motion.button>
          {patients.length > 0 && (
            <>
              <div className="input-wrap" style={{ marginTop: 16 }}>
                <input aria-label="Search patients" placeholder="Search saved patients" value={query} onChange={(e) => setQuery(e.target.value)} />
              </div>
              <div className="options" style={{ marginTop: 10 }}>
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
        <Screen phase={P} title="What is the child's name?" onBack={back} next={() => go('birth')} canNext={!!(np.lastName.trim() && np.firstName.trim())}>
          <Field label="First name" value={np.firstName} onChange={(x) => setNp({ ...np, firstName: x })} autoFocus />
          <Field label="Last name" value={np.lastName} onChange={(x) => setNp({ ...np, lastName: x })} />
          <Field label="Middle name (optional)" value={np.middleName} onChange={(x) => setNp({ ...np, middleName: x })} />
        </Screen>
      )}
      {step === 'birth' && (
        <Screen phase={P} title={`When was ${first} born?`} onBack={back} next={() => go('sex')} canNext={!!age && age.years < 18}>
          <Field label="Birth date" type="date" value={np.birthDate} onChange={(x) => setNp({ ...np, birthDate: x })} />
          {age && age.years < 18 && <p className="wiz-note">{age.years} y {age.months} mo</p>}
          {age && age.years >= 18 && <p className="wiz-note">DosageRx is for children under 18.</p>}
          {np.birthDate && !age && <p className="wiz-note">That date is not valid.</p>}
        </Screen>
      )}
      {step === 'sex' && (
        <Screen phase={P} title={`Is ${first} a girl or a boy?`} onBack={back}>
          <div className="options">
            <Choice label="Girl" pressed={np.sex === 'female'} onClick={() => { setNp({ ...np, sex: 'female' }); go('address') }} />
            <Choice label="Boy" pressed={np.sex === 'male'} onClick={() => { setNp({ ...np, sex: 'male' }); go('address') }} />
          </div>
        </Screen>
      )}
      {step === 'address' && (
        <Screen phase={P} title={`Where does ${first} live?`} sub="City or municipality is enough." onBack={back} next={() => go('consent')} canNext={!!np.address.trim()}>
          <Field label="Address" value={np.address} onChange={(x) => setNp({ ...np, address: x })} autoFocus />
        </Screen>
      )}
      {step === 'consent' && (
        <Screen phase={P} title="Who agreed to keep this record on this phone?" sub="It stays encrypted on this phone and is used only for prescriptions." onBack={back}>
          <div className="options">
            <Choice label="The parent" onClick={() => void saveNew('parent')} />
            <Choice label="The guardian" onClick={() => void saveNew('guardian')} />
            <Choice label="The patient" onClick={() => void saveNew('patient')} />
          </div>
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'weight' && (
        <Screen phase={P} title={`How much does ${first} weigh today?`} onBack={back} next={() => void saveWeight()} busy={busy}
          canNext={kg != null && kg > 0 && kg < 300}>
          <Field label="Weight" value={weightText} onChange={setWeightText} inputMode="decimal" unit="kg" autoFocus placeholder="0" />
        </Screen>
      )}
      {step === 'drug' && (
        <Screen phase={M} title="Which medicine?" onBack={back}>
          <div className="input-wrap">
            <input aria-label="Search medicines" placeholder="Search medicines" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="options" style={{ marginTop: 10 }}>
            {view(data, setInput(calc, 'query', query)).hits.map((h) => (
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
        <Screen phase={M} title="What is it for?" onBack={back}>
          <div className="options">
            {v.rules.map((x) => <Choice key={x.id} label={x.indication} onClick={() => pickRule(x.id)} />)}
          </div>
        </Screen>
      )}
      {step === 'product' && (
        <Screen phase={M} title="Which bottle or tablet?" onBack={back}>
          <div className="options">
            {v.products.map((p) => (
              <Choice key={p.id} label={p.labelText} sub={isLiquid(p.form) ? 'Liquid' : undefined}
                onClick={() => { setCalc(setInput(calc, 'productId', p.id)); go('dose') }} />
            ))}
          </div>
        </Screen>
      )}
      {step === 'dose' && (
        <Screen phase={M} title={v.drug?.genericName ?? 'Dose'} sub={v.product?.labelText} onBack={back}
          next={r ? confirmAndGo : undefined} nextLabel="Use this dose">
          {r ? (
            <div className="big-dose" role="region" aria-label="Dose">
              <div className="big-dose-amount">
                Give {r.quantity.kind === 'volume' ? <><CountUp value={r.quantity.ml} /> mL</> : doseText}
              </div>
              <div className="big-dose-freq">{r.frequencyLabel}</div>
              {r.quantity.kind === 'volume' && <OralSyringe ml={r.quantity.ml} />}
              <div className="fine">{fmt(r.deliveredMgPerDose)} mg per dose · {weightText} kg</div>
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
          {!r && <button type="button" className="text-btn" onClick={() => setSteps(['drug'])}>Choose another medicine</button>}
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'days' && (
        <Screen phase={M} title="For how many days?" onBack={back} next={() => void add()} nextLabel="Add to prescription" canNext={daysOk} busy={busy}>
          <Field label="Days" value={daysText} onChange={setDaysText} inputMode="numeric" unit="days" autoFocus />
          {totalPreview != null && r && (
            <p className="wiz-note">Total to give: {fmt(totalPreview)} {r.quantity.kind === 'volume' ? 'mL' : v.product ? unitName(v.product.form) + 's' : ''}</p>
          )}
          {error && <p className="error-text" role="alert">{error}</p>}
        </Screen>
      )}
      {step === 'more' && (
        <Screen phase={M} title={`${added?.name ?? 'Medicine'} added`} sub={added?.note ?? undefined}>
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

export function Review({ data, patient, drafts, doctor, book, onRemoveItem, onFinalize, onVoid, onAddMore, onOpenSettings, onHome }: {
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
}) {
  const [issued, setIssued] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<{ draftId: string; message: string } | null>(null)
  const today = todayISO()
  const voids = new Map((book?.voids ?? []).map((v) => [v.rxId, v]))
  const hashFor = new Map((book?.log ?? []).filter((e) => e.type === 'finalize').map((e) => [e.rxId, e.hash]))
  const issuedRxs = (book?.rxs ?? []).filter((r) => issued.includes(r.id))

  const finalize = async (d: Draft) => {
    setBusy(d.id)
    setError(null)
    try {
      const rx = await onFinalize(d)
      setIssued((x) => [...x, rx.id])
    } catch (e) {
      setError({ draftId: d.id, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(null)
    }
  }

  return (
    <main className="wiz">
      <div className="wiz-top"><button type="button" className="text-btn back-btn" onClick={onHome}><ChevronLeft {...IC} />Home</button><span className="wiz-phase">Prescription</span></div>
      <h1 className="wiz-q">{patient ? patientName(patient) : 'Prescription'}</h1>
      {drafts.map((d, n) => {
        const check = finalizeCheck(data, d, doctor, patient, today)
        return (
          <section key={d.id} className="card review-card">
            {drafts.length > 1 && <h2 className="card-title">Prescription {n + 1} of {drafts.length}</h2>}
            <ol className="review-items">
              {d.items.map((it) => (
                <li key={it.id}>
                  <div><strong>{it.genericName}</strong> <span className="sub">{it.productLabel}</span></div>
                  <div>{directions(it, data)}</div>
                  <div className="sub">Total: {totalWords(it, data)}</div>
                  <button type="button" className="text-btn danger-text" onClick={() => void onRemoveItem(d, it.id)}>Remove</button>
                </li>
              ))}
            </ol>
            {check.blocking.length > 0 ? (
              <div className="wiz-note">
                <ul>{check.blocking.map((b) => <li key={b}>{b}</li>)}</ul>
                <button type="button" className="text-btn" onClick={onOpenSettings}>Open settings</button>
              </div>
            ) : (
              <motion.button type="button" className="primary-btn" disabled={busy !== null} onClick={() => void finalize(d)} {...PRESS}>
                {busy === d.id ? 'Finalizing…' : 'Finalize prescription'}
              </motion.button>
            )}
            {error?.draftId === d.id && <p className="error-text" role="alert">{error.message}</p>}
            <p className="fine">After finalizing it cannot be edited, only voided.</p>
          </section>
        )
      })}
      {issuedRxs.map((rx) => (
        <motion.section key={rx.id} className="card" aria-label={`Rx ${rx.serial}`} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: EASE }}>
          <h2 className="card-title issued-title"><DrawCheck />Rx {rx.serial} issued</h2>
          <IssuedView rx={rx} data={data} voided={voids.get(rx.id) ?? null} logHash={hashFor.get(rx.id) ?? null} onVoid={(reason) => onVoid(rx.id, reason)} />
        </motion.section>
      ))}
      <div className="wiz-actions">
        {drafts.length > 0 && <motion.button type="button" className="secondary-btn" onClick={onAddMore} {...PRESS}><Plus {...IC} />Add another medicine</motion.button>}
        {drafts.length === 0 && <motion.button type="button" className="primary-btn" onClick={onHome} {...PRESS}>Done</motion.button>}
      </div>
    </main>
  )
}

// MARK: home
