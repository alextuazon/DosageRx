// Prescriptions: open drafts (edit quantity, days, note; finalize) and the issued history
// (search, open, void). Finalized prescriptions cannot be edited or deleted.

import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { fmt, type DrugDataFile } from '../engine'
import { shortHash } from '../rx/chain'
import { qrDataUrl, qrMatrix, qrText } from '../rx/qr'
import { directions, finalizeCheck, suggestedTotal } from '../rx/rules'
import type { Draft, Rx, RxItem, Void } from '../rx/types'
import { todayISO } from '../store/age'
import { patientName, type Doctor, type Patient } from '../store/types'
import type { RxBook } from '../store/vault'
import { ENTER, PRESS, Sheet, TypeToConfirm } from './common'
import { RxDocument } from './RxDocument'
import { shareOrDownload } from './share'

/** Builds the PDF (lazily loaded) and hands it to the share sheet; falls back to a download. */
async function sharePdf(rx: Rx, data: DrugDataFile, voided: Void | null, logHash: string | null): Promise<string> {
  const { rxPdf, pdfFileName } = await import('../rx/pdf')
  const bytes = await rxPdf(rx, { data, voided, logHash })
  return shareOrDownload(bytes, pdfFileName(rx), `Prescription ${rx.serial}`)
}

/** Draws the prescription as a PNG (same layout as the PDF) for Save Image to Photos. */
async function savePhoto(rx: Rx, data: DrugDataFile, voided: Void | null, logHash: string | null): Promise<string> {
  const { rxPng, rxImageName } = await import('../rx/rxImage')
  const png = await rxPng(rx, { data, voided, logHash })
  return shareOrDownload(png, rxImageName(rx), `Prescription ${rx.serial}`, 'image/png')
}

export function RxScreen({ data, drafts, book, doctor, patients, onSaveDraft, onDeleteDraft, onFinalize, onVoid, onGoProfile }: {
  data: DrugDataFile
  drafts: Draft[]
  book: RxBook | null
  doctor: Doctor | null
  patients: Patient[]
  onSaveDraft: (d: Draft) => Promise<void>
  onDeleteDraft: (id: string) => Promise<void>
  onFinalize: (d: Draft) => Promise<Rx>
  onVoid: (rxId: string, reason: string) => Promise<void>
  onGoProfile: () => void
}) {
  const [open, setOpen] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const voids = useMemo(() => new Map((book?.voids ?? []).map((v) => [v.rxId, v])), [book])
  const hashFor = useMemo(() => new Map((book?.log ?? []).filter((e) => e.type === 'finalize').map((e) => [e.rxId, e.hash])), [book])
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    const all = book?.rxs ?? []
    if (!q) return all
    return all.filter((r) =>
      [r.serial, r.verificationCode, r.patient.lastName, r.patient.firstName, ...r.items.map((i) => i.genericName)].some((x) => x.toLowerCase().includes(q)),
    )
  }, [book, query])
  const openRx = book?.rxs.find((r) => r.id === open) ?? null

  return (
    <main className="stack">
      {drafts.length > 0 && <section className="card">
        <h2 className="card-title">Prescriptions in progress</h2>
        {drafts.length === 0 && <p className="hint">Confirm a dose for a saved patient, then tap “Add to prescription”.</p>}
        <AnimatePresence initial={false}>
          {drafts.map((d) => (
            <motion.div key={d.id} layout {...ENTER}>
              <DraftCard data={data} draft={d} doctor={doctor} patient={patients.find((p) => p.id === d.patientId) ?? null}
                onSave={onSaveDraft} onDelete={() => onDeleteDraft(d.id)} onGoProfile={onGoProfile}
                onFinalize={async () => { const rx = await onFinalize(d); setOpen(rx.id) }} />
            </motion.div>
          ))}
        </AnimatePresence>
      </section>}

      <section className="card">
        <h2 className="card-title">Issued</h2>
        <LogStatus book={book} />
        {(book?.rxs.length ?? 0) > 0 && (
          <div className="input-wrap" style={{ margin: '10px 0' }}>
            <input aria-label="Search prescriptions" placeholder="Search by patient, drug, Rx no. or code" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
        )}
        <ul className="rx-list">
          {shown.map((r) => (
            <li key={r.id}>
              <motion.button type="button" className="rx-row" onClick={() => setOpen(r.id)} {...PRESS}>
                <span className="grow">
                  <span className="rx-row-name">{patientName(r.patient)}</span>
                  <span className="sub">{r.issuedOn} · {r.items.map((i) => i.genericName).join(', ')}</span>
                </span>
                {voids.has(r.id) ? <span className="badge void">VOID</span> : r.usedUnverifiedData ? <span className="badge draft">Draft</span> : null}
                <span className="sub mono">{r.serial}</span>
              </motion.button>
            </li>
          ))}
        </ul>
        {book && book.rxs.length > 0 && shown.length === 0 && <p className="hint">No match.</p>}
      </section>

      <Sheet open={openRx !== null} onClose={() => setOpen(null)} title={openRx ? `Rx ${openRx.serial}` : 'Prescription'}>
        {openRx && (
          <IssuedView rx={openRx} data={data} voided={voids.get(openRx.id) ?? null} logHash={hashFor.get(openRx.id) ?? null}
            onVoid={(reason) => onVoid(openRx.id, reason)} />
        )}
      </Sheet>
    </main>
  )
}

function LogStatus({ book }: { book: RxBook | null }) {
  if (!book) return null
  if (!book.check.ok)
    return (
      <div className="notice danger" role="alert">
        <strong>The prescription log is broken</strong> at entry {book.check.brokenAt}: {book.check.reason}. New prescriptions are off until this is
        resolved. Restore a backup, or keep this phone as is and ask for help.
      </div>
    )
  return (
    <p className="fine log-ok">
      <span className="dot" aria-hidden /> Log intact · {book.check.length} entr{book.check.length === 1 ? 'y' : 'ies'}
      {book.check.head ? ` · latest ${shortHash(book.check.head.hash)}` : ''}
    </p>
  )
}

function DraftCard({ data, draft, doctor, patient, onSave, onDelete, onFinalize, onGoProfile }: {
  data: DrugDataFile; draft: Draft; doctor: Doctor | null; patient: Patient | null
  onSave: (d: Draft) => Promise<void>; onDelete: () => Promise<void>; onFinalize: () => Promise<void>; onGoProfile: () => void
}) {
  const check = finalizeCheck(data, draft, doctor, patient, todayISO())
  const [readWarnings, setReadWarnings] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [askDelete, setAskDelete] = useState(false)

  const update = (id: string, patch: Partial<RxItem>) =>
    void onSave({ ...draft, items: draft.items.map((i) => (i.id === id ? { ...i, ...patch } : i)), updatedAt: new Date().toISOString() })

  const finalize = async () => {
    setBusy(true)
    setError(null)
    try {
      await onFinalize()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="draft">
      <div className="draft-head">
        <div className="grow">
          <div className="rx-row-name">{patient ? patientName(patient) : 'Deleted patient'}</div>
          {draft.items[0] && <div className="sub">Calculated for {fmt(draft.items[0].calc.weightKg)} kg, {draft.items[0].calc.ageYears} y {draft.items[0].calc.ageMonths} mo</div>}
        </div>
        <button type="button" className="text-btn danger-text" onClick={() => setAskDelete(!askDelete)}>Discard</button>
      </div>
      <AnimatePresence initial={false}>
        {askDelete && (
          <motion.div className="notice danger" {...ENTER}>
            Discard this unfinished prescription? Nothing was issued.
            <motion.button type="button" className="danger-btn" onClick={() => void onDelete()} {...PRESS}>Discard</motion.button>
          </motion.div>
        )}
      </AnimatePresence>

      {draft.items.map((it, n) => (
        <div key={it.id} className="draft-item">
          <div className="draft-item-head">
            <span className="num">{n + 1}</span>
            <span className="grow"><strong>{it.genericName}</strong> <span className="sub">{it.productLabel}</span></span>
            <button type="button" className="text-btn" aria-label={`Remove ${it.genericName}`}
              onClick={() => void onSave({ ...draft, items: draft.items.filter((x) => x.id !== it.id), updatedAt: new Date().toISOString() })}>Remove</button>
          </div>
          <p className="sig">{directions(it, data)}</p>
          {it.calc.overrideReason && <p className="fine">Your reason (kept in the log, not printed): {it.calc.overrideReason}</p>}
          {(it.overrides?.length ?? 0) > 0 && <p className="fine">Uses your overridden values: {(it.overrides ?? []).map((o) => `${o.path} = ${o.value} (${o.source})`).join('; ')}</p>}
          <div className="draft-fields">
            <label className="mini">
              <span>Days</span>
              <input inputMode="numeric" value={it.durationDays ?? ''} placeholder={it.isAntiInfective ? 'Required' : 'Optional'}
                onChange={(e) => {
                  const n = e.target.value.trim() === '' ? null : Math.trunc(Number(e.target.value))
                  const days = n != null && Number.isFinite(n) && n > 0 && n <= 365 ? n : null
                  update(it.id, { durationDays: days, totalQuantity: suggestedTotal({ ...it, durationDays: days }) ?? it.totalQuantity })
                }} />
            </label>
            <label className="mini">
              <span>Total to dispense ({it.liquid ? 'mL' : 'tablets'})</span>
              <input inputMode="decimal" value={it.totalQuantity ?? ''} placeholder="Required"
                onChange={(e) => {
                  const v = Number(e.target.value.replace(',', '.'))
                  update(it.id, { totalQuantity: e.target.value.trim() && Number.isFinite(v) && v > 0 ? v : null })
                }} />
            </label>
          </div>
          <label className="mini wide">
            <span>Note to add (optional, does not change the dose)</span>
            <input value={it.note} maxLength={160} placeholder="e.g. Take after meals" onChange={(e) => update(it.id, { note: e.target.value })} />
          </label>
        </div>
      ))}

      {check.blocking.length > 0 && (
        <ul className="issues blocking">
          {check.blocking.map((b) => <li key={b}>{b}</li>)}
        </ul>
      )}
      {check.blocking.some((b) => b.startsWith('Profile') || b.startsWith('Fill in your details')) && (
        <button type="button" className="text-btn" onClick={onGoProfile}>Open Profile</button>
      )}
      {check.warnings.length > 0 && (
        <label className="issues warnings">
          <ul>{check.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
          <span className="ack"><input type="checkbox" checked={readWarnings} onChange={(e) => setReadWarnings(e.target.checked)} /> I have read these</span>
        </label>
      )}
      {error && <p className="error-text" role="alert">{error}</p>}
      {!confirming ? (
        <motion.button type="button" className="primary-btn" disabled={check.blocking.length > 0 || (check.warnings.length > 0 && !readWarnings)}
          onClick={() => setConfirming(true)} {...PRESS}>Finalize prescription</motion.button>
      ) : (
        <motion.div className="notice" {...ENTER}>
          After finalizing, this prescription cannot be edited or deleted. It can only be voided.
          <div className="btn-row" style={{ marginTop: 10 }}>
            <motion.button type="button" className="secondary-btn" onClick={() => setConfirming(false)} {...PRESS}>Back</motion.button>
            <motion.button type="button" className="primary-btn" disabled={busy} onClick={() => void finalize()} {...PRESS}>{busy ? 'Saving…' : 'Finalize'}</motion.button>
          </div>
        </motion.div>
      )}
    </div>
  )
}

export function IssuedView({ rx, data, voided, logHash, onVoid }: {
  rx: Rx; data: DrugDataFile; voided: Void | null; logHash: string | null; onVoid: (reason: string) => Promise<void>
}) {
  const qr = useMemo(() => qrDataUrl(qrMatrix(qrText(rx, logHash))), [rx, logHash])
  const [shareMsg, setShareMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<'pdf' | 'photo' | null>(null)
  const run = async (kind: 'pdf' | 'photo') => {
    setBusy(kind)
    setShareMsg(null)
    try {
      setShareMsg(await (kind === 'pdf' ? sharePdf : savePhoto)(rx, data, voided, logHash))
    } catch (e) {
      setShareMsg(`Could not make the ${kind === 'pdf' ? 'PDF' : 'photo'}: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBusy(null)
    }
  }
  const [voiding, setVoiding] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <div>
      <div className="rx-doc-wrap"><RxDocument rx={rx} data={data} voided={voided} logHash={logHash} qr={qr} /></div>
      <div className="btn-row">
        <motion.button type="button" className="primary-btn" disabled={busy != null} onClick={() => void run('photo')} {...PRESS}>
          {busy === 'photo' ? 'Making photo…' : voided ? 'Save photo (marked VOID)' : 'Save photo'}
        </motion.button>
        <motion.button type="button" className="secondary-btn" disabled={busy != null} onClick={() => void run('pdf')} {...PRESS}>
          {busy === 'pdf' ? 'Making PDF…' : 'Share PDF'}
        </motion.button>
      </div>
      {shareMsg && <p className="fine">{shareMsg}</p>}
      {rx.usedUnverifiedData && !voided && <p className="fine">Marked DRAFT until the dose values are checked (Settings → Reference data).</p>}
      {!voided && (
        <div style={{ marginTop: 14 }}>
          <button type="button" className="text-btn danger-text" onClick={() => setVoiding(!voiding)}>Void this prescription…</button>
          <AnimatePresence initial={false}>
            {voiding && (
              <motion.div className="notice danger" {...ENTER}>
                Voiding is permanent and is recorded in the log. Tell the patient or pharmacy not to use it.
                <div className="input-wrap" style={{ marginTop: 10 }}>
                  <input aria-label="Reason for voiding" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
                </div>
                {reason.trim().length >= 3 && (
                  <TypeToConfirm word="VOID" action="Void prescription" onConfirm={() => {
                    setError(null)
                    void onVoid(reason.trim()).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
                  }} />
                )}
                {error && <p className="error-text" role="alert">{error}</p>}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  )
}
