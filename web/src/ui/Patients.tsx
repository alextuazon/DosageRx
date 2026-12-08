// Patient list and the add/edit form. Saving needs recorded consent (RA 10173).
import { ChevronRight, Plus } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { fmt, type DrugDataFile } from '../engine'
import { ageFromBirthDate, isValidDate, todayISO } from '../store/age'
import type { Rx } from '../rx/types'
import { latestWeight, patientName, type Doctor, type Patient } from '../store/types'
import { ENTER, IC, PRESS, Segmented, Sheet, SPRING, TextField, TypeToConfirm } from './common'
import { shareOrDownload } from './share'

export function ageLabel(birthDate: string): string {
  const a = ageFromBirthDate(birthDate)
  if (!a) return 'birth date?'
  if (a.years === 0) return `${a.months} mo`
  return a.months ? `${a.years} y ${a.months} mo` : `${a.years} y`
}

/** Readable PDF of one patient's record, for the parent/guardian (right of access). */
function ExportRecord({ patient, rxs, voided, doctor, data }: {
  patient: Patient; rxs: Rx[]; voided: ReadonlySet<string>; doctor: Doctor | null; data?: DrugDataFile
}) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const run = async () => {
    setBusy(true)
    setMsg('')
    try {
      const { patientPdf, patientPdfFileName } = await import('../rx/patientPdf')
      const today = todayISO()
      const bytes = await patientPdf(patient, rxs, { voided, doctor, data, today })
      setMsg(await shareOrDownload(bytes, patientPdfFileName(today), 'Patient record'))
    } catch (e) {
      setMsg(`Could not make the PDF: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="patient-rx">
      <h3 className="card-title">Copy for the patient</h3>
      <p className="hint">A PDF with these details, the weight history and the prescriptions above. Hand it only to the parent, guardian or patient.</p>
      <motion.button type="button" className="secondary-btn" disabled={busy} onClick={() => void run()} {...PRESS}>
        {busy ? 'Making PDF…' : 'Export record (PDF)'}
      </motion.button>
      {msg && <p className="fine" role="status">{msg}</p>}
    </section>
  )
}

export function PatientsScreen({ patients, rxs = [], voided = new Set<string>(), doctor = null, data, onSave, onDelete, onUse }: {
  patients: Patient[]
  rxs?: Rx[]
  voided?: ReadonlySet<string>
  doctor?: Doctor | null
  data?: DrugDataFile
  onSave: (p: Patient) => Promise<void>
  onDelete: (id: string) => Promise<void>
  onUse: (p: Patient) => void
}) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Patient | 'new' | null>(null)
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? patients.filter((p) => `${p.lastName} ${p.firstName} ${p.middleName}`.toLowerCase().includes(q)) : patients
  }, [patients, query])

  return (
    <div className="stack">
      <section className="card">
        <div className="card-title-row">
          <h2 className="card-title" style={{ margin: 0 }}>Patients</h2>
          <motion.button type="button" className="chip-btn" onClick={() => setEditing('new')} {...PRESS}><Plus {...IC} />Add patient</motion.button>
        </div>
        <div className="input-wrap" style={{ marginTop: 12 }}>
          <input aria-label="Search patients" placeholder="Search by name" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <div className="options" style={{ marginTop: 10 }}>
          <AnimatePresence initial={false} mode="popLayout">
            {shown.map((p) => {
              const w = latestWeight(p)
              return (
                <motion.button key={p.id} layout className="option" onClick={() => setEditing(p)}
                  initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }} transition={SPRING} whileTap={{ scale: 0.98 }}>
                  <span className="avatar" aria-hidden>{p.firstName.charAt(0)}{p.lastName.charAt(0)}</span>
                  <span className="grow">
                    <div style={{ fontWeight: 600 }}>{patientName(p)}</div>
                    <div className="sub">{ageLabel(p.birthDate)} · {p.sex}{w ? ` · ${fmt(w.kg)} kg (${w.date})` : ''}</div>
                  </span>
                  <ChevronRight className="chev" {...IC} />
                </motion.button>
              )
            })}
          </AnimatePresence>
          {patients.length === 0 && <p className="hint">No patients yet. Records stay encrypted on this phone.</p>}
          {patients.length > 0 && shown.length === 0 && <p className="hint">No match.</p>}
        </div>
      </section>

      <Sheet open={editing !== null} onClose={() => setEditing(null)} title={editing === 'new' ? 'New patient' : 'Patient'}>
        {editing !== null && (
          <PatientForm
            key={editing === 'new' ? 'new' : editing.id}
            initial={editing === 'new' ? null : editing}
            onSave={async (p) => { await onSave(p); setEditing(null) }}
            onDelete={editing === 'new' ? undefined : async () => { await onDelete(editing.id); setEditing(null) }}
            onUse={editing === 'new' ? undefined : () => { onUse(editing); setEditing(null) }}
          />
        )}
        {editing !== null && editing !== 'new' && (
          <section className="patient-rx">
            <h3 className="card-title">Prescriptions</h3>
            {rxs.filter((r) => r.patient.id === editing.id).length === 0 ? (
              <p className="hint">None issued yet.</p>
            ) : (
              <ul className="rx-list">
                {rxs.filter((r) => r.patient.id === editing.id).map((r) => (
                  <li key={r.id} className="rx-row static">
                    <span className="grow">
                      <span className="rx-row-name">{r.items.map((i) => i.genericName).join(', ')}</span>
                      <span className="sub">{r.issuedOn} · {fmt(r.patient.weightKg)} kg</span>
                    </span>
                    {voided.has(r.id) && <span className="badge void">VOID</span>}
                    <span className="sub mono">{r.serial}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {editing !== null && editing !== 'new' && <ExportRecord patient={editing} rxs={rxs} voided={voided} doctor={doctor} data={data} />}
      </Sheet>
    </div>
  )
}

function PatientForm({ initial, onSave, onDelete, onUse }: {
  initial: Patient | null
  onSave: (p: Patient) => Promise<void>
  onDelete?: () => Promise<void>
  onUse?: () => void
}) {
  const today = todayISO()
  const [f, setF] = useState(() => ({
    lastName: initial?.lastName ?? '',
    firstName: initial?.firstName ?? '',
    middleName: initial?.middleName ?? '',
    birthDate: initial?.birthDate ?? '',
    sex: initial?.sex ?? ('female' as Patient['sex']),
    address: initial?.address ?? '',
    weightText: '',
    consentBy: initial?.consent.by ?? ('parent' as Patient['consent']['by']),
    consent: !!initial,
  }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))

  const kg = f.weightText.trim() ? Number(f.weightText.replace(',', '.')) : null
  const weightBad = kg !== null && !(Number.isFinite(kg) && kg > 0 && kg < 300)
  const dateBad = f.birthDate !== '' && (!isValidDate(f.birthDate) || ageFromBirthDate(f.birthDate, today) == null)
  const age = isValidDate(f.birthDate) ? ageFromBirthDate(f.birthDate, today) : null
  const adult = age != null && age.years >= 18
  const ready = f.lastName.trim() && f.firstName.trim() && f.birthDate && !dateBad && !weightBad && f.consent && f.address.trim()

  const save = async () => {
    setBusy(true)
    setError(null)
    const now = new Date().toISOString()
    const weights = [...(initial?.weights ?? [])]
    if (kg !== null) {
      const i = weights.findIndex((w) => w.date === today)
      if (i >= 0) weights[i] = { date: today, kg }
      else weights.push({ date: today, kg })
    }
    try {
      await onSave({
        id: initial?.id ?? crypto.randomUUID(),
        lastName: f.lastName.trim(),
        firstName: f.firstName.trim(),
        middleName: f.middleName.trim(),
        birthDate: f.birthDate,
        sex: f.sex,
        address: f.address.trim(),
        weights,
        consent: initial ? { ...initial.consent, by: f.consentBy } : { date: today, by: f.consentBy },
        createdAt: initial?.createdAt ?? now,
        updatedAt: now,
      })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <form className="sheet-body" onSubmit={(e) => { e.preventDefault(); if (ready) void save() }}>
      {onUse && (
        <motion.button type="button" className="secondary-btn" style={{ marginTop: 0, marginBottom: 12 }} onClick={onUse} {...PRESS}>
          New prescription for this patient
        </motion.button>
      )}
      <div className="fields">
        <TextField label="Last name" value={f.lastName} onChange={(v) => set('lastName', v)} autoComplete="off" />
        <TextField label="First name" value={f.firstName} onChange={(v) => set('firstName', v)} />
        <TextField label="Middle name" value={f.middleName} onChange={(v) => set('middleName', v)} />
        <TextField label="Birth date" type="date" value={f.birthDate} onChange={(v) => set('birthDate', v)} invalid={dateBad}
          hint={dateBad ? 'Not a valid past date.' : age ? ageLabel(f.birthDate) : undefined} />
        <div className="field wide">
          <span className="label">Sex</span>
          <Segmented id="sex" label="Sex" value={f.sex} onChange={(v) => set('sex', v)} options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
        </div>
        <TextField wide label="Address" value={f.address} onChange={(v) => set('address', v)} placeholder="City / municipality is enough" />
        <TextField label={initial ? "Today's weight (optional)" : 'Weight today'} value={f.weightText} onChange={(v) => set('weightText', v)}
          inputMode="decimal" placeholder="kg" invalid={weightBad} />
      </div>
      {adult && <p className="fine warn-text">18 or older: DosageRx v1 calculates doses for children only.</p>}

      {initial && initial.weights.length > 0 && (
        <div className="weights">
          <div className="fine">Weight history</div>
          {[...initial.weights].sort((a, b) => (a.date < b.date ? 1 : -1)).map((w) => (
            <div key={w.date} className="row"><span className="k">{w.date}</span><span className="v">{fmt(w.kg)} kg</span></div>
          ))}
        </div>
      )}

      <div className="consent">
        <label className="consent-check">
          <input type="checkbox" checked={f.consent} disabled={!!initial} onChange={(e) => set('consent', e.target.checked)} />
          <span>
            Consent was given to keep this record on this device, for prescribing only.
            {initial && <span className="fine"> Recorded {initial.consent.date}.</span>}
          </span>
        </label>
        <Segmented id="consentby" label="Consent given by" value={f.consentBy} onChange={(v) => set('consentBy', v)}
          options={[{ value: 'parent', label: 'Parent' }, { value: 'guardian', label: 'Guardian' }, { value: 'patient', label: 'Patient' }]} />
      </div>

      {error && <p className="error-text" role="alert">{error}</p>}
      <motion.button type="submit" className="primary-btn" disabled={!ready || busy} {...PRESS}>{busy ? 'Saving…' : 'Save patient'}</motion.button>
      {!ready && !busy && <p className="fine" style={{ textAlign: 'center' }}>Name, birth date, address and consent are required.</p>}

      {onDelete && (
        <div style={{ marginTop: 18 }}>
          <button type="button" className="text-btn danger-text" onClick={() => setConfirmDelete(!confirmDelete)}>Delete this patient…</button>
          <AnimatePresence initial={false}>
            {confirmDelete && (
              <motion.div className="notice danger" {...ENTER}>
                Deletes this record from this phone. It cannot be undone (a backup made earlier still contains it). Prescriptions already finalized for this patient are kept, with the details printed on them.
                <TypeToConfirm word="DELETE" action="Delete patient" onConfirm={() => void onDelete()} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </form>
  )
}
