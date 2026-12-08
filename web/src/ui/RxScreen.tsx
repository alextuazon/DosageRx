// Issued prescriptions: search, open, export and void.

import { Download, FileText, Search } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import type { DrugDataFile } from '../engine'
import { shortHash } from '../rx/chain'
import { qrDataUrl, qrMatrix, qrText } from '../rx/qr'
import type { Rx, Void } from '../rx/types'
import { patientName } from '../store/types'
import type { RxBook } from '../store/vault'
import { ENTER, IC, PRESS, Sheet, TypeToConfirm } from './common'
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

export function RxScreen({ data, book, initialRxId, onVoid }: {
  data: DrugDataFile
  book: RxBook | null
  initialRxId: string | null
  onVoid: (rxId: string, reason: string) => Promise<void>
}) {
  const [open, setOpen] = useState(initialRxId)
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
      <section className="card">
        <h1 className="card-title">Issued prescriptions</h1>
        <LogStatus book={book} />
        {(book?.rxs.length ?? 0) > 0 && (
          <div className="input-wrap" style={{ margin: '10px 0' }}>
            <Search {...IC} className="search-icon" />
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
        {shown.length === 0 && <p className="hint list-empty">{book?.rxs.length ? 'No prescriptions match your search.' : 'No issued prescriptions yet.'}</p>}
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
          <Download {...IC} />{busy === 'photo' ? 'Making photo…' : voided ? 'Save photo (marked VOID)' : 'Save photo'}
        </motion.button>
        <motion.button type="button" className="secondary-btn" disabled={busy != null} onClick={() => void run('pdf')} {...PRESS}>
          <FileText {...IC} />{busy === 'pdf' ? 'Making PDF…' : 'Share PDF'}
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
