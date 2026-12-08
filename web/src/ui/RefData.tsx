// Reference data review (M7): the doctor checks each value against its source and verifies
// items one at a time, or overrides a value with a number they type plus its source and reason.
// Every action asks for the passcode again. There is deliberately no "verify all".

import { ChevronLeft } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { fmt, type DrugDataFile } from '../engine'
import { todayISO } from '../store/age'
import {
  editableFields,
  emptyOverlay,
  itemStatus,
  overrideValue,
  refItems,
  undoOverride,
  unverifyItem,
  verifyItem,
  type Overlay,
  type RefItem,
} from '../store/overlay'
import type { Vault } from '../store/vault'
import { ENTER, IC, PasscodeSheet, PRESS, Sheet } from './common'

const STATUS = {
  verified: { text: 'Verified', cls: 'ok' },
  stale: { text: 'Changed since verified', cls: 'warn' },
  unverified: { text: 'Not verified', cls: 'muted' },
} as const

export function RefDataCard({ vault, base, merged, overlay, issues, doctorName, onChange }: {
  vault: Vault
  base: DrugDataFile
  merged: DrugDataFile
  overlay: Overlay | null
  issues: string[]
  doctorName: string
  onChange: (o: Overlay) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const items = useMemo(() => refItems(merged), [merged])
  const counts = useMemo(() => {
    const c = { verified: 0, stale: 0, unverified: 0 }
    for (const it of items) c[itemStatus(overlay, it)]++
    return c
  }, [items, overlay])
  return (
    <section className="card">
      <h2 className="card-title">Reference data</h2>
      <p className="hint">
        {counts.verified} of {items.length} items verified by you{counts.stale ? `, ${counts.stale} changed since you verified them` : ''}. Data version{' '}
        {base.dataVersion}.
      </p>
      {issues.length > 0 && (
        <div className="notice danger" role="alert">
          <strong>Your changes are switched off</strong> because the result did not pass the data check:
          <ul>{issues.slice(0, 5).map((i) => <li key={i}>{i}</li>)}</ul>
          The bundled values are in use. Undo the override that caused this.
        </div>
      )}
      <motion.button type="button" className="secondary-btn" onClick={() => setOpen(true)} {...PRESS}>Review reference data</motion.button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Reference data">
        <RefList base={base} items={items} overlay={overlay} vault={vault} doctorName={doctorName} onChange={onChange} />
      </Sheet>
    </section>
  )
}

function RefList({ base, items, overlay, vault, doctorName, onChange }: {
  base: DrugDataFile; items: RefItem[]; overlay: Overlay | null; vault: Vault; doctorName: string; onChange: (o: Overlay) => Promise<void>
}) {
  const [sel, setSel] = useState<string | null>(null)
  const current = items.find((i) => i.key === sel) ?? null
  const baseItem = useMemo(() => (current ? refItems(base).find((i) => i.key === current.key)?.item ?? null : null), [base, current])
  if (current && baseItem)
    return <RefDetail it={current} baseItem={baseItem} overlay={overlay ?? emptyOverlay()} vault={vault} doctorName={doctorName} onChange={onChange} onBack={() => setSel(null)} />
  return (
    <ul className="rx-list ref-list">
      {items.map((it) => {
        const st = STATUS[itemStatus(overlay, it)]
        const n = Object.keys(overlay?.overrides[it.key] ?? {}).length
        return (
          <li key={it.key}>
            <motion.button type="button" className="rx-row" onClick={() => setSel(it.key)} {...PRESS}>
              <span className="grow">
                <span className="rx-row-name">{it.label}</span>
                <span className="sub">{it.kind}{n ? ` · ${n} override${n === 1 ? '' : 's'}` : ''}</span>
              </span>
              <span className={`badge ${st.cls}`}>{st.text}</span>
            </motion.button>
          </li>
        )
      })}
    </ul>
  )
}

type Pending = { title: string; message: string; action: string; run: () => Overlay }

function RefDetail({ it, baseItem, overlay, vault, doctorName, onChange, onBack }: {
  it: RefItem; baseItem: Record<string, unknown>; overlay: Overlay; vault: Vault; doctorName: string; onChange: (o: Overlay) => Promise<void>; onBack: () => void
}) {
  const status = itemStatus(overlay, it)
  const fields = editableFields(it.kind, it.item)
  const overrides = overlay.overrides[it.key] ?? {}
  const todos = (it.item.todos as string[] | undefined) ?? []
  const notes = (it.item.notes as string[] | undefined) ?? []
  const ref = it.item.reference as { name: string; url?: string | null; section?: string | null } | undefined
  const [checkedTodos, setCheckedTodos] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [source, setSource] = useState('')
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState<Pending | null>(null)
  const [error, setError] = useState<string | null>(null)
  const by = doctorName.trim() || 'Doctor'
  const now = () => new Date().toISOString()

  const ask = (p: Pending) => {
    setError(null)
    if (!doctorName.trim()) return setError('Add your full name in Profile first: it is recorded with each verification and override.')
    try {
      p.run() // check the inputs before asking for the passcode
      setPending(p)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <div className="ref-detail">
      <button type="button" className="text-btn" onClick={onBack}><ChevronLeft {...IC} />All items</button>
      <h3 className="ref-title">{it.label}</h3>
      <span className={`badge ${STATUS[status].cls}`}>{STATUS[status].text}</span>
      {overlay.verifications[it.key] && (
        <p className="fine">Verified by {overlay.verifications[it.key].verifiedBy} on {overlay.verifications[it.key].verifiedOn}.</p>
      )}

      {ref && (
        <div className="ref-source">
          <span className="label">Source</span>
          <div>{ref.name}{ref.section ? `, ${ref.section}` : ''}</div>
          {ref.url ? <a href={ref.url} target="_blank" rel="noreferrer noopener">{ref.url}</a> : <div className="fine warn-text">No public link for this source.</div>}
        </div>
      )}

      {todos.length > 0 && (
        <div className="issues warnings">
          <strong>Open TODOs in the data</strong>
          <ul>{todos.map((t) => <li key={t}>{t}</li>)}</ul>
        </div>
      )}
      {notes.length > 0 && <ul className="fine ref-notes">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}

      <h4 className="label" style={{ marginTop: 14 }}>Values</h4>
      {fields.length === 0 && <p className="fine">No numbers to override on this item. Check its text values against the source.</p>}
      <ul className="ref-values">
        {fields.map((fl) => {
          const o = overrides[fl.path]
          return (
            <li key={fl.path}>
              <div className="ref-value-row">
                <span className="grow mono">{fl.path}</span>
                <strong>{fl.value == null ? 'empty' : fmt(fl.value)}</strong>
                <button type="button" className="text-btn" onClick={() => { setEditing(editing === fl.path ? null : fl.path); setValue(''); setSource(''); setReason(''); setError(null) }}>Override</button>
              </div>
              {o && (
                <div className="fine ref-prov">
                  Overridden from {o.original == null ? 'empty' : fmt(o.original)} by {o.by}, {new Date(o.at).toLocaleDateString('en-PH')}. Source: {o.source}. Reason: {o.reason}.{' '}
                  <button type="button" className="text-btn" onClick={() => ask({ title: 'Undo override', message: `Go back to the bundled value of ${fl.path}.`, action: 'Undo', run: () => undoOverride(overlay, it, fl.path, by, now()) })}>Undo</button>
                </div>
              )}
              <AnimatePresence initial={false}>
                {editing === fl.path && (
                  <motion.div className="ref-edit" {...ENTER}>
                    <label className="mini"><span>New value (you type it; the app never proposes one)</span>
                      <input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>
                    <label className="mini"><span>Source (book, guideline, page)</span>
                      <input value={source} onChange={(e) => setSource(e.target.value)} /></label>
                    <label className="mini"><span>Reason</span>
                      <input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
                    <motion.button type="button" className="primary-btn" {...PRESS}
                      onClick={() => ask({
                        title: 'Override value',
                        message: `Set ${fl.path} to ${value}. This item becomes unverified until you verify it again.`,
                        action: 'Override',
                        run: () => overrideValue(overlay, it, fl.path, Number(value.replace(',', '.').trim() || 'NaN'), source, reason, by, now(), baseItem),
                      })}>Save override</motion.button>
                  </motion.div>
                )}
              </AnimatePresence>
            </li>
          )
        })}
      </ul>

      {error && <p className="error-text" role="alert">{error}</p>}
      <div style={{ marginTop: 16 }}>
        {status !== 'verified' ? (
          <>
            {todos.length > 0 && (
              <label className="ack-row"><input type="checkbox" checked={checkedTodos} onChange={(e) => setCheckedTodos(e.target.checked)} /> I checked the open TODOs above</label>
            )}
            <motion.button type="button" className="primary-btn" disabled={todos.length > 0 && !checkedTodos} {...PRESS}
              onClick={() => ask({ title: 'Verify', message: `You confirm every value of “${it.label}” matches its source. Changing any value later removes this.`, action: 'Verify', run: () => verifyItem(overlay, it, by, todayISO(), now()) })}>
              I checked these values: verify
            </motion.button>
          </>
        ) : null}
        {overlay.verifications[it.key] && (
          <button type="button" className="text-btn danger-text" onClick={() => ask({ title: 'Remove verification', message: 'This item will show as not verified.', action: 'Remove', run: () => unverifyItem(overlay, it, by, now()) })}>Remove verification</button>
        )}
      </div>

      <PasscodeSheet open={pending !== null} title={pending?.title ?? ''} message={pending?.message ?? ''} action={pending?.action ?? 'OK'}
        onClose={() => setPending(null)}
        onSubmit={async (pass) => {
          if (!(await vault.unlockCheck(pass))) throw new Error('Wrong passcode.')
          if (!pending) return
          await onChange(pending.run())
          setEditing(null)
        }} />
    </div>
  )
}
