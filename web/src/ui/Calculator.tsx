// The one calculator screen: patient, drug, indication, product, dose choices, result, confirm.
// Port of CalculatorView.swift. All logic is in ../screen/state.ts; this only draws it.

import { AnimatePresence, LayoutGroup, motion, useReducedMotion, type Transition } from 'motion/react'
import { useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { fmt, isVerified, manualDoseAllowed, mgPerMl, quantityAmount, type ConfirmedDose, type DoseResult, type DrugDataFile, type Product } from '../engine'
import { needsOverrideReason, patientMatch } from '../rx/rules'
import {
  chooseDrug,
  chooseRule,
  confirmDose,
  emptyState,
  setFinalQuantity,
  setInput,
  toggleAck,
  view,
  withPatient,
  type Inputs,
  type ScreenState,
} from '../screen/state'
import { todayISO } from '../store/age'
import { latestWeight, patientName, type Patient } from '../store/types'
import { Sheet } from './common'
import { ageLabel } from './Patients'
import { CheckBox, DoseNumber, Seal, Syringe, Tablets } from './visuals'

const SPRING: Transition = { type: 'spring', stiffness: 500, damping: 38 }
const PRESS = { whileTap: { scale: 0.97 }, transition: { type: 'spring', stiffness: 500, damping: 30 } } as const
const ENTER = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.32, ease: [0.16, 1, 0.3, 1] } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.14, ease: [0.4, 0, 1, 1] } },
} as const

export type AddToRxResult = { ok: true; message: string } | { ok: false; message: string; separate?: boolean }

export function Calculator({ data, s, setS, patients, onSaveWeight, onAddToRx, onOpenRx }: {
  data: DrugDataFile
  s: ScreenState
  setS: Dispatch<SetStateAction<ScreenState>>
  patients: Patient[]
  onSaveWeight: (patientId: string, kg: number) => Promise<void>
  onAddToRx: (c: ConfirmedDose, reason: string | null, separate: boolean) => Promise<AddToRxResult>
  onOpenRx: () => void
}) {
  const v = useMemo(() => view(data, s), [data, s])
  const reduce = useReducedMotion()
  const resultRef = useRef<HTMLDivElement>(null)
  const set = <K extends keyof Inputs>(k: K, val: Inputs[K]) => setS((st) => setInput(st, k, val))
  const r = v.result
  const capsule = v.product?.form === 'capsule'
  const left = r ? new Set(r.warnings.map((w) => w.code).filter((c) => !v.acknowledged.includes(c))).size : 0

  const newPatient = () => {
    setS(emptyState)
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <>

      <LayoutGroup>
        <main className="stack">
          <PatientCard s={s} v={v} set={set} patients={patients} onPick={(p) => setS((st) => withPatient(data, st, p, todayISO()))} onClear={newPatient} onSaveWeight={onSaveWeight} />
          <DrugCard data={data} s={s} v={v} setS={setS} set={set} />

          <AnimatePresence mode="popLayout" initial={false}>
            {v.drug && v.rules.length > 0 && (
              <Section key={`rules-${v.drug.id}`} step={3} done={!!v.rule} title="Indication">
                <div className="options">
                  {v.rules.map((rule) => (
                    <Option key={rule.id} id={`rule`} selected={v.rule?.id === rule.id} onClick={() => setS((st) => chooseRule(data, st, rule.id))}>
                      <span className="grow">{rule.indication}</span>
                    </Option>
                  ))}
                </div>
              </Section>
            )}

            {v.rule && (
              <Section key={`products-${v.drug?.id}`} step={4} done={!!v.product} title="Product strength">
                <div className="products">
                  {v.products.map((p) => (
                    <Option key={p.id} id="product" className="product" selected={v.product?.id === p.id} onClick={() => set('productId', p.id)}>
                      <span className="headline">{strengthHeadline(p)}</span>
                      <span className="label-text">{p.labelText}</span>
                      <span className="tags">
                        <span className={p.inPnf ? 'tag pnf' : 'tag notpnf'}>{p.inPnf ? 'PNF' : 'Not in PNF'}</span>
                        {!isVerified.product(p) && <span className="tag unver">Unverified</span>}
                      </span>
                    </Option>
                  ))}
                </div>
              </Section>
            )}

            {v.rule && v.product && (v.range || v.rule.frequencyOptions.length > 1) && (
              <Section key={`choices-${v.rule.id}`} step={5} done={!!v.outcome && !!r} title="Dose choices">
                {v.range && (
                  <>
                    <p className="hint" style={{ marginBottom: 10 }}>
                      Range {fmt(v.range.range.min)}–{fmt(v.range.range.max)} {v.range.unit}. Choose a value.
                    </p>
                    <div className="chips">
                      {[v.range.range.min, (v.range.range.min + v.range.range.max) / 2, v.range.range.max].map((x) => (
                        <Chip key={x} id="value" selected={s.inputs.chosenValueText.trim() !== '' && Number(s.inputs.chosenValueText.replace(',', '.')) === x} onClick={() => set('chosenValueText', fmt(x))}>
                          {fmt(x)}
                        </Chip>
                      ))}
                      <NumberInput label={`Chosen ${v.range.unit}`} value={s.inputs.chosenValueText} onChange={(t) => set('chosenValueText', t)} unit={v.range.unit} placeholder="other" />
                    </div>
                  </>
                )}
                {v.rule.frequencyOptions.length > 1 && (
                  <div className="options" style={{ marginTop: v.range ? 14 : 0 }} role="group" aria-label="How often">
                    <div className="fine">How often</div>
                    {v.rule.frequencyOptions.map((fo) => (
                      <Option key={fo.label} id="freq" selected={s.inputs.frequency?.label === fo.label} onClick={() => set('frequency', fo)}>
                        <span className="grow">{fo.label}</span>
                      </Option>
                    ))}
                  </div>
                )}
              </Section>
            )}

            {v.outcome?.kind === 'blocked' && (
              <Section key="blocked" title="Cannot calculate" className="blocked">
                {v.outcome.blocks.map((b) => (
                  <div key={b.code + b.message} className="item block"><span aria-hidden>⛔</span><span>{b.message}</span></div>
                ))}
                {v.outcome.warnings.map((w) => (
                  <div key={w.code + w.message} className="item warn"><span aria-hidden>⚠</span><span>{w.message}</span></div>
                ))}
                {manualDoseAllowed(v.outcome) && (
                  <ManualDose value={s.inputs.manualMgText} onChange={(t) => set('manualMgText', t)} />
                )}
              </Section>
            )}

            {r && (
              <motion.div key="result-group" layout="position" {...ENTER} className="stack" style={{ paddingTop: 0 }} ref={resultRef}>
                <ResultCard r={r} capsule={capsule} scored={v.product?.scored === true} />
                {r.isManual && (
                  <div className="card"><ManualDose value={s.inputs.manualMgText} onChange={(t) => set('manualMgText', t)} /></div>
                )}
                {r.warnings.length > 0 && (
                  <div className="card">
                    <h2 className="card-title">Warnings: tap each to acknowledge</h2>
                    <div className="options">
                      {r.warnings.map((w) => {
                        const on = v.acknowledged.includes(w.code)
                        return (
                          <motion.button key={w.code + w.message} className="warning" aria-pressed={on} data-testid={`warning-${w.code}`}
                            onClick={() => setS((st) => toggleAck(data, st, w.code))} {...PRESS}>
                            <AnimatePresence initial={false}>
                              {on && <motion.span className="acked-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} />}
                            </AnimatePresence>
                            <CheckBox checked={on} />
                            <span>{w.message}</span>
                          </motion.button>
                        )
                      })}
                    </div>
                  </div>
                )}
                <ConfirmCard data={data} r={r} v={v} setS={setS} />
                {v.confirmed && (
                  <AddToRx key={v.key} s={s} confirmed={v.confirmed} patients={patients} onSaveWeight={onSaveWeight} onAdd={onAddToRx} onOpenRx={onOpenRx}
                    restartWithPatient={(p) => setS((st) => withPatient(data, st, p, todayISO()))} />
                )}
              </motion.div>
            )}

            {!v.outcome && (v.drug || v.patient) && (
              <motion.p key={`hint-${v.missingHint}`} className="hint" style={{ textAlign: 'center' }} {...ENTER}>
                {v.missingHint}
              </motion.p>
            )}
          </AnimatePresence>

          <motion.p layout="position" className="disclaimer">
            This tool helps a licensed physician calculate a dose. It does not choose the drug and does not replace clinical judgment.
          </motion.p>
        </main>
      </LayoutGroup>

      <AnimatePresence>
        {r && (
          <motion.button
            key="bottombar"
            className="bottombar glass"
            initial={{ opacity: 0, y: 24, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: 24, x: '-50%' }}
            transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
            onClick={() => resultRef.current?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })}
            aria-label="Go to the dose"
          >
            <motion.span
              className="status-dot"
              animate={{ backgroundColor: v.confirmed?.finalExceedsCap ? '#c2302a' : v.confirmed ? '#1d7f47' : v.canConfirm ? '#0e8c7f' : '#a35f00' }}
            />
            <span style={{ flex: 1, minWidth: 0 }}>
              <span className="amount"><DoseNumber text={v.confirmed ? confirmedText(r, v.confirmed.finalQuantity, capsule) : amountText(r, capsule)} /></span>
              <div className="sub">
                {v.confirmed
                  ? v.confirmed.editedByDoctor ? `Confirmed, edited (calculated ${amountText(r, capsule)})` : 'Confirmed'
                  : left > 0
                    ? `${left} warning${left === 1 ? '' : 's'} to acknowledge`
                    : 'Ready to confirm'}
                {' · '}{r.frequencyLabel}
              </div>
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </>
  )
}

type View = ReturnType<typeof view>
type SetS = (f: (s: ScreenState) => ScreenState) => void
type SetInput = <K extends keyof Inputs>(k: K, val: Inputs[K]) => void

// ---------- building blocks ----------

function Section({ step, done, title, children, className }: { step?: number; done?: boolean; title: string; children: ReactNode; className?: string }) {
  return (
    <motion.section layout="position" className={`card ${className ?? ''}`} {...ENTER}>
      <h2 className="card-title">
        {step != null && <StepBadge n={step} done={!!done} />}
        {title}
      </h2>
      {children}
    </motion.section>
  )
}

function StepBadge({ n, done }: { n: number; done: boolean }) {
  return (
    <span className={done ? 'step done' : 'step'} aria-hidden>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span key={done ? 'd' : 'n'} initial={{ opacity: 0, scale: 0.5 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.5 }} transition={SPRING}>
          {done ? '✓' : n}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

/** A selectable row. The highlight slides between rows of the same group (layoutId). */
function Option({ id, selected, onClick, children, className }: { id: string; selected: boolean; onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <motion.button className={`option ${className ?? ''}`} aria-pressed={selected} onClick={onClick} {...PRESS}>
      {selected && <motion.span layoutId={`hl-${id}`} className="highlight" transition={SPRING} />}
      {children}
    </motion.button>
  )
}

function Chip({ id, selected, onClick, children }: { id: string; selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <motion.button className="chip" aria-pressed={selected} onClick={onClick} {...PRESS}>
      {selected && <motion.span layoutId={`chip-${id}`} className="highlight" transition={SPRING} />}
      {children}
    </motion.button>
  )
}

function NumberInput({ label, value, onChange, unit, placeholder = '0', invalid, integer, testId }: {
  label: string; value: string; onChange: (t: string) => void; unit?: string; placeholder?: string; invalid?: boolean; integer?: boolean; testId?: string
}) {
  return (
    <div className={invalid ? 'input-wrap invalid' : 'input-wrap'}>
      <input aria-label={label} inputMode={integer ? 'numeric' : 'decimal'} autoComplete="off" placeholder={placeholder}
        value={value} onChange={(e) => onChange(e.target.value)} data-testid={testId} />
      {unit && <span className="unit">{unit}</span>}
    </div>
  )
}

// ---------- patient ----------

function PatientCard({ s, v, set, patients, onPick, onClear, onSaveWeight }: {
  s: ScreenState; v: View; set: SetInput; patients: Patient[]
  onPick: (p: Patient) => void; onClear: () => void; onSaveWeight: (patientId: string, kg: number) => Promise<void>
}) {
  const i = s.inputs
  const [picking, setPicking] = useState(false)
  const [savedNote, setSavedNote] = useState(false)
  const chosen = i.patientId ? patients.find((p) => p.id === i.patientId) ?? null : null
  const latest = chosen ? latestWeight(chosen) : null
  const typedKg = v.patient?.weightKg ?? null
  const weightChanged = chosen && typedKg != null && (!latest || Math.abs(latest.kg - typedKg) > 1e-9)
  const hasInput = !!(i.weightText || i.yearsText || i.monthsText || i.heightText || chosen)
  return (
    <motion.section layout="position" className="card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.1 }}>
      <div className="card-title-row">
        <h2 className="card-title" style={{ margin: 0 }}><StepBadge n={1} done={!!v.patient} />Patient</h2>
        <div style={{ display: 'flex', gap: 4 }}>
          {patients.length > 0 && <motion.button type="button" className="chip-btn" onClick={() => setPicking(true)} {...PRESS}>Saved patients</motion.button>}
          {hasInput && <motion.button type="button" className="text-btn" onClick={onClear} {...PRESS}>Clear</motion.button>}
        </div>
      </div>
      <AnimatePresence initial={false}>
        {chosen && (
          <motion.div key={chosen.id} className="drug-picked" style={{ marginTop: 12 }} initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <span className="avatar" aria-hidden>{chosen.firstName.charAt(0)}{chosen.lastName.charAt(0)}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="name" style={{ fontSize: 16 }}>{patientName(chosen)}</div>
              <div className="fine">{ageLabel(chosen.birthDate)} · born {chosen.birthDate}{latest ? ` · last weight ${fmt(latest.kg)} kg on ${latest.date}` : ''}</div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <div style={{ height: 12 }} />
      <div className="fields">
        <div className="field">
          <span className="label">Weight</span>
          <NumberInput label="Weight in kg" value={i.weightText} onChange={(t) => set('weightText', t)} unit="kg" invalid={v.patientError && !i.weightText.trim().match(/^\d+([.,]\d+)?$/)} testId="weight" />
        </div>
        <div className="field">
          <span className="label">Height (optional)</span>
          <NumberInput label="Height in cm" value={i.heightText} onChange={(t) => set('heightText', t)} unit="cm" testId="height" />
        </div>
        <div className="field wide">
          <span className="label">Age</span>
          <div className="age-row">
            <NumberInput label="Age, years" value={i.yearsText} onChange={(t) => set('yearsText', t)} unit="y" integer testId="years" />
            <NumberInput label="Age, months" value={i.monthsText} onChange={(t) => set('monthsText', t)} unit="m" integer testId="months" />
          </div>
        </div>
        <div className="switch-row">
          <span>Kidney problem</span>
          <button className="switch" role="switch" aria-checked={i.kidneyProblem} aria-label="Kidney problem" onClick={() => set('kidneyProblem', !i.kidneyProblem)}>
            <motion.span className="knob" layout transition={SPRING} />
          </button>
        </div>
      </div>
      <AnimatePresence initial={false}>
        {v.patientError && (
          <motion.p className="error-text" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} role="alert">
            Check weight, age and height: numbers only, months 0–11.
          </motion.p>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {weightChanged && (
          <motion.button key="saveweight" type="button" className="chip-btn" style={{ marginTop: 10 }}
            initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            onClick={async () => { await onSaveWeight(chosen.id, typedKg); setSavedNote(true); setTimeout(() => setSavedNote(false), 2000) }}>
            Save {fmt(typedKg)} kg as today's weight
          </motion.button>
        )}
        {savedNote && !weightChanged && (
          <motion.p key="savednote" className="fine ok-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>Weight saved.</motion.p>
        )}
      </AnimatePresence>
      <Sheet open={picking} onClose={() => setPicking(false)} title="Saved patients">
        <div className="options">
          {patients.map((p) => (
            <motion.button key={p.id} type="button" className="option" whileTap={{ scale: 0.98 }} onClick={() => { onPick(p); setPicking(false) }}>
              <span className="avatar" aria-hidden>{p.firstName.charAt(0)}{p.lastName.charAt(0)}</span>
              <span className="grow">
                <div style={{ fontWeight: 600 }}>{patientName(p)}</div>
                <div className="sub">{ageLabel(p.birthDate)}{latestWeight(p) ? ` · ${fmt(latestWeight(p)!.kg)} kg` : ''}</div>
              </span>
            </motion.button>
          ))}
        </div>
      </Sheet>
    </motion.section>
  )
}

// ---------- drug ----------

function DrugCard({ data, s, v, setS, set }: { data: DrugDataFile; s: ScreenState; v: View; setS: SetS; set: SetInput }) {
  const shown = v.hits.slice(0, s.inputs.query.trim() ? 6 : 9)
  return (
    <motion.section layout="position" className="card" initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.18 }}>
      <h2 className="card-title"><StepBadge n={2} done={!!v.drug} />Drug (generic name)</h2>
      <AnimatePresence mode="popLayout" initial={false}>
        {v.drug ? (
          <motion.div key="picked" layoutId={`drug-${v.drug.id}`} className="drug-picked" transition={SPRING}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="name">{v.drug.genericName}</div>
              {v.drug.brandNames.length > 0 && <div className="fine">{v.drug.brandNames.join(', ')}</div>}
            </div>
            <motion.button className="text-btn" onClick={() => setS((st) => chooseDrug(data, st, null))} {...PRESS}>Change</motion.button>
          </motion.div>
        ) : (
          <motion.div key="search" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}>
            <div className="input-wrap">
              <input aria-label="Search generic or brand name" placeholder="Search generic or brand name" autoComplete="off" autoCapitalize="off"
                autoCorrect="off" spellCheck={false} value={s.inputs.query} onChange={(e) => set('query', e.target.value)} data-testid="search" />
            </div>
            <div className="search-results">
              <AnimatePresence mode="popLayout" initial={false}>
                {shown.map((hit) => (
                  <motion.button key={hit.drug.id} layoutId={`drug-${hit.drug.id}`} className="option" layout
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.1 } }}
                    transition={SPRING} whileTap={{ scale: 0.97 }} onClick={() => setS((st) => chooseDrug(data, st, hit.drug.id))}>
                    <span className="grow">
                      <div style={{ fontWeight: 600 }}>{hit.drug.genericName}</div>
                      {hit.matchedBy !== 'generic' && (
                        <div className="sub">matched {hit.matchedBy === 'brand' ? 'brand' : 'name'} “{hit.matchedName}”</div>
                      )}
                    </span>
                  </motion.button>
                ))}
              </AnimatePresence>
              {s.inputs.query.trim() && shown.length === 0 && <p className="hint">No drug found.</p>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.section>
  )
}

// ---------- result ----------

function ResultCard({ r, capsule, scored }: { r: DoseResult; capsule: boolean; scored: boolean }) {
  const [open, setOpen] = useState(false)
  const q = r.quantity
  const i = r.intervalHours
  return (
    <section className="card result" aria-label="Dose">
      {r.isManual && <span className="tag manual">DOCTOR-ENTERED DOSE</span>}
      <div><DoseNumber text={amountText(r, capsule)} id="result-amount" /></div>
      <div className="dose-sub">per dose · {r.frequencyLabel}</div>
      <div className="dose-mg">{fmt(r.deliveredMgPerDose)} mg {r.strengthBasis} per dose</div>

      {q.kind === 'volume'
        ? <Syringe ml={q.ml} stepMl={q.stepMl} />
        : <Tablets count={q.count} capsule={capsule} scored={scored} />}

      <div className="rows">
        <Row k="Per day" v={`${fmt(r.deliveredMgPerDay)} mg (${r.dosesPerDay} dose${r.dosesPerDay === 1 ? '' : 's'})`} />
        <Row k="Interval" v={i.min === i.max ? `every ${fmt(i.min)} h` : `every ${fmt(i.min)}–${fmt(i.max)} h`} />
        {r.durationDays && <Row k="Duration" v={r.durationDays.min === r.durationDays.max ? `${fmt(r.durationDays.min)} days` : `${fmt(r.durationDays.min)}–${fmt(r.durationDays.max)} days`} />}
        {r.deliveredClavulanateMgPerDay != null && r.clavulanateLimitMgPerDay != null && (
          <Row k="Clavulanic acid" v={`${fmt(r.deliveredClavulanateMgPerDay)} of max ${fmt(r.clavulanateLimitMgPerDay)} mg/day`} />
        )}
        <Row k="Product" v={r.productLabel} />
      </div>

      <button className="disclosure" aria-expanded={open} onClick={() => setOpen(!open)}>
        <motion.span animate={{ rotate: open ? 90 : 0 }} transition={SPRING} style={{ display: 'inline-block' }}>›</motion.span>
        Formula
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="formula" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22 }}>
            <pre>{r.formula.join('\n')}</pre>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="reference">
        <div style={{ fontWeight: 700 }}>Reference</div>
        <div>{r.reference.name}</div>
        {r.reference.section && <div className="fine">{r.reference.section}</div>}
        {r.reference.url && <a href={r.reference.url} target="_blank" rel="noreferrer">{r.reference.url}</a>}
      </div>
    </section>
  )
}

function Row({ k, v }: { k: string; v: string }) {
  return <div className="row"><span className="k">{k}</span><span className="v">{v}</span></div>
}

function ManualDose({ value, onChange }: { value: string; onChange: (t: string) => void }) {
  return (
    <div className="field" style={{ marginTop: 10 }}>
      <span className="label">Manual dose (doctor-entered), mg per dose</span>
      <NumberInput label="Manual dose in mg per dose" value={value} onChange={onChange} unit="mg" testId="manual" />
    </div>
  )
}

function ConfirmCard({ data, r, v, setS }: { data: DrugDataFile; r: DoseResult; v: View; setS: SetS }) {
  const unit = r.quantity.kind === 'volume' ? 'mL' : 'tablet(s)'
  const c = v.confirmed
  return (
    <section className="card">
      <h2 className="card-title">Final dose</h2>
      <div className="field">
        <span className="label">Amount per dose</span>
        <NumberInput label={`Final amount per dose in ${unit}`} value={v.finalText} unit={unit} testId="final"
          onChange={(t) => setS((st) => setFinalQuantity(data, st, t))} />
      </div>
      <motion.button className="confirm-btn" disabled={!v.canConfirm} data-testid="confirm"
        onClick={() => setS((st) => confirmDose(data, st))}
        whileTap={v.canConfirm ? { scale: 0.98 } : undefined}
        animate={v.error ? { x: [0, -6, 6, -4, 4, 0] } : { x: 0 }}
        transition={{ duration: 0.35 }}>
        <AnimatePresence initial={false}>
          {c && <motion.span key="ok" className="ok-bg" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} />}
        </AnimatePresence>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={c ? 'done' : 'todo'} className="label" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} transition={{ duration: 0.2 }}>
            {c ? <><Seal />Confirmed</> : 'Confirm dose'}
          </motion.span>
        </AnimatePresence>
      </motion.button>
      <AnimatePresence initial={false}>
        {v.error && (
          <motion.p key={v.error} className="error-text" role="alert" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>{v.error}</motion.p>
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {c && (
          <motion.div key="confirmed" className="confirmed" role="status" {...ENTER}>
            <div className="title">Confirmed: {fmt(c.finalQuantity)} {unit} = {fmt(c.finalMgPerDose)} mg per dose, {r.frequencyLabel}</div>
            <div>Calculated {fmt(quantityAmount(r.quantity))} {unit} ({fmt(r.deliveredMgPerDose)} mg). {c.editedByDoctor ? 'Edited by doctor.' : 'Not edited.'}</div>
            {c.finalExceedsCap && <div className="over">Final dose is above the {fmt(r.ceilingMgPerDose)} mg cap (doctor override).</div>}
            {c.finalExceedsRuleMaximum && r.ruleMaximumMgPerDose != null && (
              <div className="over-rule">Final dose is above the rule's maximum of {fmt(r.ruleMaximumMgPerDose)} mg (doctor override).</div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}

/** "Add to prescription": only for the saved patient whose own weight and age made the dose. */
function AddToRx({ s, confirmed, patients, onSaveWeight, onAdd, onOpenRx, restartWithPatient }: {
  s: ScreenState; confirmed: ConfirmedDose; patients: Patient[]
  onSaveWeight: (patientId: string, kg: number) => Promise<void>
  onAdd: (c: ConfirmedDose, reason: string | null, separate: boolean) => Promise<AddToRxResult>
  onOpenRx: () => void
  restartWithPatient: (p: Patient) => void
}) {
  const patient = patients.find((p) => p.id === s.inputs.patientId) ?? null
  const match = patientMatch(s.inputs, patient, todayISO())
  const needReason = needsOverrideReason(confirmed)
  const [reason, setReason] = useState('')
  const [result, setResult] = useState<AddToRxResult | null>(null)
  const [busy, setBusy] = useState(false)
  const add = async (separate: boolean) => {
    setBusy(true)
    try {
      setResult(await onAdd(confirmed, needReason ? reason : null, separate))
    } finally {
      setBusy(false)
    }
  }
  return (
    <motion.section className="card add-rx" {...ENTER}>
      <h2 className="card-title">Prescription</h2>
      {!match.ok ? (
        <div className="notice">
          <p style={{ margin: 0 }}>{match.message}</p>
          {match.kind === 'weight' && patient && match.typedKg != null && match.typedKg > 0 && (
            <motion.button type="button" className="secondary-btn" onClick={() => void onSaveWeight(patient.id, match.typedKg!)} {...PRESS}>
              Save {fmt(match.typedKg)} kg as {patient.firstName}'s weight today
            </motion.button>
          )}
          {match.kind === 'noWeight' && patient && match.typedKg != null && match.typedKg > 0 && (
            <motion.button type="button" className="secondary-btn" onClick={() => void onSaveWeight(patient.id, match.typedKg!)} {...PRESS}>
              Save {fmt(match.typedKg)} kg as {patient.firstName}'s weight today
            </motion.button>
          )}
          {match.kind === 'age' && patient && (
            <motion.button type="button" className="secondary-btn" onClick={() => restartWithPatient(patient)} {...PRESS}>
              Start again with {patient.firstName}'s details
            </motion.button>
          )}
        </div>
      ) : result?.ok ? (
        <motion.div className="confirmed" role="status" {...ENTER}>
          <div className="title">{result.message}</div>
          <motion.button type="button" className="primary-btn" onClick={onOpenRx} {...PRESS}>Open prescription</motion.button>
        </motion.div>
      ) : (
        <>
          {needReason && (
            <div className="field">
              <span className="label">Reason for this dose (required; kept in the log, not printed)</span>
              <div className="input-wrap">
                <input aria-label="Reason for this dose" value={reason} maxLength={200} placeholder="e.g. Rounded to a full syringe mark"
                  onChange={(e) => setReason(e.target.value)} />
              </div>
            </div>
          )}
          {result && !result.ok && <p className="error-text" role="alert">{result.message}</p>}
          {result && !result.ok && result.separate ? (
            <motion.button type="button" className="primary-btn" disabled={busy} onClick={() => void add(true)} {...PRESS}>Start a separate prescription</motion.button>
          ) : (
            <motion.button type="button" className="primary-btn" data-testid="add-to-rx" disabled={busy || (needReason && reason.trim().length < 3)}
              onClick={() => void add(false)} {...PRESS}>
              Add to {patient ? `${patient.firstName}'s` : 'the'} prescription
            </motion.button>
          )}
        </>
      )}
    </motion.section>
  )
}

// ---------- text helpers ----------

function amountText(r: DoseResult, capsule: boolean): string {
  const q = r.quantity
  if (q.kind === 'volume') return `${fmt(q.ml)} mL`
  return `${fmt(q.count)} ${capsule ? 'capsule' : 'tablet'}${q.count === 1 ? '' : 's'}`
}

function confirmedText(r: DoseResult, qty: number, capsule: boolean): string {
  if (r.quantity.kind === 'volume') return `${fmt(qty)} mL`
  return `${fmt(qty)} ${capsule ? 'capsule' : 'tablet'}${qty === 1 ? '' : 's'}`
}

function strengthHeadline(p: Product): string {
  const st = p.strength
  if (st.kind === 'per_volume') {
    const perMl = mgPerMl(st)!
    return st.perMl === 1 ? `${fmt(perMl)} mg/mL` : `${fmt(st.amountMg)} mg/${fmt(st.perMl)} mL (${fmt(perMl)} mg/mL)`
  }
  return `${fmt(st.amountMg)} mg ${p.form === 'capsule' ? 'capsule' : 'tablet'}`
}

