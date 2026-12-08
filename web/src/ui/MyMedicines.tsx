// The doctor's own medicines: a short form (in a sheet) and the Settings card that lists them.
// Every number is typed by the doctor; nothing is filled in for them.

import { Plus } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import type { DoseRule, DrugDataFile } from '../engine'
import { customProblems, emptyCustomInput, INTERVALS, type CustomBasis, type CustomForm, type CustomMedicineInput } from '../store/customMedicine'
import { IC, PRESS, Segmented, Sheet, TextField } from './common'

const toNum = (s: string): number | null => {
  const t = s.trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

export function MedicineForm({ onSave, onDone }: { onSave: (i: CustomMedicineInput) => Promise<void>; onDone: () => void }) {
  const [f, setF] = useState(emptyCustomInput())
  const [text, setText] = useState({ strengthMg: '', perMl: '', mgPerKg: '', fixedMg: '', switchAgeYears: '', switchFixedMg: '', maxDoseMg: '', maxDailyMg: '', days: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof CustomMedicineInput>(k: K, v: CustomMedicineInput[K]) => setF((o) => ({ ...o, [k]: v }))
  const setNum = (k: keyof typeof text) => (v: string) => setText((o) => ({ ...o, [k]: v }))
  const input = (): CustomMedicineInput => ({
    ...f,
    strengthMg: toNum(text.strengthMg), perMl: toNum(text.perMl), mgPerKg: toNum(text.mgPerKg), fixedMg: toNum(text.fixedMg),
    switchAgeYears: toNum(text.switchAgeYears), switchFixedMg: toNum(text.switchFixedMg),
    maxDoseMg: toNum(text.maxDoseMg), maxDailyMg: toNum(text.maxDailyMg), days: toNum(text.days),
  })
  const save = async () => {
    const i = input()
    const problems = customProblems(i)
    if (problems.length) return setError(problems[0])
    setBusy(true)
    setError(null)
    try {
      await onSave(i)
      onDone()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const unit = f.form === 'liquid' ? null : f.form
  return (
    <div className="med-form">
      <TextField label="Generic name" value={f.genericName} onChange={(v) => set('genericName', v)} wide />
      <TextField label="Brand names (optional)" value={f.brandNames} onChange={(v) => set('brandNames', v)} placeholder="Separate with commas" wide />
      <div className="field wide">
        <span className="label">Antibiotic or anti-infective</span>
        <Segmented id="med-ai" label="Antibiotic or anti-infective" value={f.isAntiInfective ? 'yes' : 'no'} onChange={(v) => set('isAntiInfective', v === 'yes')}
          options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} />
      </div>
      <div className="field wide">
        <span className="label">Form</span>
        <Segmented<CustomForm> id="med-form" label="Form" value={f.form} onChange={(v) => set('form', v)}
          options={[{ value: 'liquid', label: 'Liquid' }, { value: 'tablet', label: 'Tablet' }, { value: 'capsule', label: 'Capsule' }]} />
      </div>
      {f.form === 'liquid' ? (
        <div className="med-row">
          <TextField label="Strength (mg)" value={text.strengthMg} onChange={setNum('strengthMg')} inputMode="decimal" />
          <TextField label="per mL" value={text.perMl} onChange={setNum('perMl')} inputMode="decimal" />
        </div>
      ) : (
        <TextField label={`mg in one ${unit}`} value={text.strengthMg} onChange={setNum('strengthMg')} inputMode="decimal" wide />
      )}
      {f.form === 'tablet' && (
        <div className="field wide">
          <span className="label">Can it be halved?</span>
          <Segmented id="med-scored" label="Can it be halved?" value={f.scored ? 'yes' : 'no'} onChange={(v) => set('scored', v === 'yes')}
            options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} />
        </div>
      )}
      <div className="field wide">
        <span className="label">Dose</span>
        <Segmented<CustomBasis> id="med-basis" label="Dose" value={f.basis} onChange={(v) => set('basis', v)}
          options={[{ value: 'dose', label: 'mg/kg/dose' }, { value: 'day', label: 'mg/kg/day' }, { value: 'fixed', label: 'Fixed mg' }]} />
      </div>
      {f.basis === 'fixed' ? (
        <TextField label="mg per dose" value={text.fixedMg} onChange={setNum('fixedMg')} inputMode="decimal" hint="The same for every weight" wide />
      ) : (
        <>
          <TextField label={f.basis === 'dose' ? 'mg/kg per dose' : 'mg/kg per day'} value={text.mgPerKg} onChange={setNum('mgPerKg')} inputMode="decimal" wide />
          <div className="field wide">
            <span className="label">Fixed dose from an age?</span>
            <Segmented id="med-switch" label="Fixed dose from an age?" value={f.switchToFixed ? 'yes' : 'no'} onChange={(v) => set('switchToFixed', v === 'yes')}
              options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]} />
          </div>
          {f.switchToFixed && (
            <div className="med-row">
              <TextField label="From age (years)" value={text.switchAgeYears} onChange={setNum('switchAgeYears')} inputMode="numeric" />
              <TextField label="Then mg per dose" value={text.switchFixedMg} onChange={setNum('switchFixedMg')} inputMode="decimal" />
            </div>
          )}
        </>
      )}
      <div className="field wide">
        <span className="label">How often</span>
        <Segmented id="med-every" label="How often" value={String(f.intervalHours)} onChange={(v) => set('intervalHours', Number(v))}
          options={INTERVALS.map((h) => ({ value: String(h), label: h === 24 ? 'Daily' : `${h} h` }))} />
      </div>
      <div className="med-row">
        <TextField label="Most per dose (mg)" value={text.maxDoseMg} onChange={setNum('maxDoseMg')} inputMode="decimal" placeholder="Optional" />
        <TextField label="Most per day (mg)" value={text.maxDailyMg} onChange={setNum('maxDailyMg')} inputMode="decimal" placeholder="Optional" />
      </div>
      <TextField label="Usual days (optional)" value={text.days} onChange={setNum('days')} inputMode="numeric" wide />
      <label className="check-row">
        <input type="checkbox" checked={f.notDangerous} onChange={(e) => set('notDangerous', e.target.checked)} />
        <span>This is not a dangerous drug under RA 9165</span>
      </label>
      {error && <p className="error-text" role="alert">{error}</p>}
      <motion.button type="button" className="primary-btn" disabled={busy} onClick={() => void save()} {...PRESS}>{busy ? 'Saving…' : 'Save medicine'}</motion.button>
    </div>
  )
}

export function AddMedicineSheet({ open, onClose, onSave }: { open: boolean; onClose: () => void; onSave: (i: CustomMedicineInput) => Promise<void> }) {
  return (
    <Sheet open={open} onClose={onClose} title="Add your own medicine">
      {open && <MedicineForm onSave={onSave} onDone={onClose} />}
    </Sheet>
  )
}

const doseText = (r: DoseRule) =>
  r.dose.type === 'mg_per_kg_dose' ? `${r.dose.mgPerKgDose.min} mg/kg/dose`
    : r.dose.type === 'mg_per_kg_day' ? `${r.dose.mgPerKgDay.min} mg/kg/day`
      : r.dose.type === 'fixed_age_band' ? `${r.dose.bands[0]?.doseMg} mg` : ''

export function MyMedicinesCard({ data, ids, onAdd, onRemove }: {
  data: DrugDataFile
  ids: string[]
  onAdd: (i: CustomMedicineInput) => Promise<void>
  onRemove: (drugId: string) => Promise<void>
}) {
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)
  const mine = ids.map((id) => ({ drug: data.drugs.find((d) => d.id === id), product: data.products.find((p) => p.drugId === id), rules: data.rules.filter((r) => r.drugId === id) }))
    .filter((m) => m.drug)
  return (
    <section className="card">
      <div className="card-title-row">
        <h2 className="card-title" style={{ margin: 0 }}>Your medicines</h2>
        <motion.button type="button" className="chip-btn" onClick={() => setAdding(true)} {...PRESS}><Plus {...IC} />Add</motion.button>
      </div>
      {mine.length === 0 ? (
        <p className="hint">Medicines you prescribe often that are not in the list. You type every value; they show up in the medicine search.</p>
      ) : (
        <ul className="med-list">
          {mine.map(({ drug, product, rules }) => (
            <li key={drug!.id}>
              <div className="grow">
                <div className="med-name">{drug!.genericName}</div>
                <div className="sub">{[product?.labelText, ...rules.map((r) => `${rules.length > 1 ? `${r.indication}: ` : ''}${doseText(r)} ${r.frequencyOptions[0]?.label ?? ''}`)].filter(Boolean).join(' · ')}</div>
              </div>
              {removing === drug!.id ? (
                <span className="med-confirm">
                  <button type="button" className="text-btn danger-text" onClick={() => void onRemove(drug!.id).then(() => setRemoving(null))}>Remove</button>
                  <button type="button" className="text-btn" onClick={() => setRemoving(null)}>Keep</button>
                </span>
              ) : (
                <button type="button" className="text-btn" aria-label={`Remove ${drug!.genericName}`} onClick={() => setRemoving(drug!.id)}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="fine">Prescriptions already issued keep their medicines even if you remove one here.</p>
      <AddMedicineSheet open={adding} onClose={() => setAdding(false)} onSave={onAdd} />
    </section>
  )
}
