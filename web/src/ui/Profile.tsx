// Doctor profile (for prescriptions), security, backup and erase.
import { DrawCheck } from './doseVisuals'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { emptyDoctor, type Doctor } from '../store/types'
import { enrollPasskey, passkeysAvailable } from '../store/passkey'
import { BackupPasscodeWrong, compareLogs, makeBackup, MIN_PASSCODE_LENGTH, readBackup, type Vault } from '../store/vault'
import { ENTER, passcodeHint, PasscodeSheet, PRESS, Sheet, TextField, TypeToConfirm } from './common'
import { SignaturePad } from './SignaturePad'

export function ProfileScreen({ vault, doctor, onDoctorSaved, onDataReplaced, onWiped }: {
  vault: Vault
  doctor: Doctor | null
  onDoctorSaved: (d: Doctor) => void
  onDataReplaced: () => Promise<void>
  onWiped: () => void
}) {
  return (
    <div className="stack">
      <DoctorCard doctor={doctor} onSave={async (d) => { await vault.putDoctor(d); onDoctorSaved(d) }} />
      <SecurityCard vault={vault} />
      <BackupCard vault={vault} onDataReplaced={onDataReplaced} />
      <EraseCard vault={vault} onWiped={onWiped} />
    </div>
  )
}

function DoctorCard({ doctor, onSave }: { doctor: Doctor | null; onSave: (d: Doctor) => Promise<void> }) {
  const [d, setD] = useState<Doctor>(() => doctor ?? emptyDoctor())
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (doctor) setD(doctor) }, [doctor])
  const set = <K extends keyof Doctor>(k: K, v: Doctor[K]) => { setSaved(false); setD((s) => ({ ...s, [k]: v })) }
  const save = async () => {
    setBusy(true)
    await onSave({ ...d, updatedAt: new Date().toISOString() })
    setBusy(false)
    setSaved(true)
  }
  return (
    <section className="card">
      <h2 className="card-title">Doctor (printed on prescriptions)</h2>
      <form onSubmit={(e) => { e.preventDefault(); void save() }}>
        <div className="fields">
          <TextField wide label="Full name" value={d.fullName} onChange={(v) => set('fullName', v)} placeholder="As on your PRC ID" />
          <TextField label="Credentials" value={d.credentials} onChange={(v) => set('credentials', v)} placeholder="MD, FPPS" />
          <TextField label="PRC license no." value={d.prcLicenseNo} onChange={(v) => set('prcLicenseNo', v)} inputMode="numeric" />
          <TextField label="PTR no." value={d.ptrNo} onChange={(v) => set('ptrNo', v)} />
          <TextField label="S2 license no. (if any)" value={d.s2LicenseNo} onChange={(v) => set('s2LicenseNo', v)} />
          <TextField wide label="Clinic name" value={d.clinicName} onChange={(v) => set('clinicName', v)} />
          <TextField wide label="Clinic address" value={d.clinicAddress} onChange={(v) => set('clinicAddress', v)} />
          <TextField wide label="Clinic contact" value={d.contact} onChange={(v) => set('contact', v)} inputMode="tel" />
          <div className="field wide">
            <span className="label">Signature</span>
            <SignaturePad value={d.signaturePng} onChange={(png) => set('signaturePng', png)} />
          </div>
        </div>
        <motion.button type="submit" className="primary-btn" disabled={busy} {...PRESS}>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={saved ? 's' : 'n'} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} style={{ display: 'inline-block' }}>
              {busy ? 'Saving…' : saved ? <><DrawCheck />Saved</> : 'Save profile'}
            </motion.span>
          </AnimatePresence>
        </motion.button>
      </form>
    </section>
  )
}

function SecurityCard({ vault }: { vault: Vault }) {
  const [hasPasskey, setHasPasskey] = useState(vault.hasPasskey)
  const [canPasskey, setCanPasskey] = useState(false)
  const [persisted, setPersisted] = useState<boolean | null>(null)
  const [sheet, setSheet] = useState<'faceid' | 'change' | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    void passkeysAvailable().then(setCanPasskey)
    void navigator.storage?.persisted?.().then(async (p) => setPersisted(p || (await navigator.storage.persist?.()) || false))
  }, [])

  return (
    <section className="card">
      <h2 className="card-title">Security</h2>
      <div className="row">
        <span className="k">Face ID unlock</span>
        <span className="v">
          {hasPasskey ? (
            <button type="button" className="text-btn" onClick={async () => { await vault.removePasskey(); setHasPasskey(false); setMsg('Face ID unlock turned off.') }}>Turn off</button>
          ) : canPasskey ? (
            <button type="button" className="text-btn" onClick={() => setSheet('faceid')}>Turn on</button>
          ) : (
            <span className="fine">Not available here</span>
          )}
        </span>
      </div>
      <div className="row">
        <span className="k">Passcode</span>
        <span className="v"><button type="button" className="text-btn" onClick={() => setSheet('change')}>Change</button></span>
      </div>
      <div className="row">
        <span className="k">Storage kept by iOS</span>
        <span className="v">{persisted == null ? '…' : persisted ? 'Yes' : 'Not guaranteed: use the Home Screen app and keep backups'}</span>
      </div>
      <p className="fine" style={{ marginBottom: 0 }}>Locks after 5 minutes without use, and when the app has been in the background for 1 minute.</p>
      {msg && <p className="fine ok-text">{msg}</p>}

      <PasscodeSheet open={sheet === 'faceid'} title="Turn on Face ID" message="Enter the passcode, then confirm with Face ID." action="Continue"
        onClose={() => setSheet(null)}
        onSubmit={async (pass) => {
          const ok = await vault.unlockCheck(pass)
          if (!ok) throw new Error('Wrong passcode.')
          const { credentialId, prfSalt, prfOutput } = await enrollPasskey()
          await vault.addPasskey(pass, credentialId, prfSalt, prfOutput)
          prfOutput.fill(0)
          setHasPasskey(true)
          setMsg('Face ID unlock is on.')
        }} />
      <ChangePasscodeSheet open={sheet === 'change'} onClose={() => setSheet(null)} vault={vault} onDone={() => setMsg('Passcode changed.')} />
    </section>
  )
}

function ChangePasscodeSheet({ open, onClose, vault, onDone }: { open: boolean; onClose: () => void; vault: Vault; onDone: () => void }) {
  const [cur, setCur] = useState('')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { setCur(''); setP1(''); setP2(''); setError(null) } }, [open])
  const hint = passcodeHint(p1)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await vault.changePasscode(cur, p1)
      onDone()
      onClose()
    } catch {
      setError('Current passcode is wrong.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title="Change passcode">
      <form className="sheet-body" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <div className="input-wrap"><input type="password" aria-label="Current passcode" autoComplete="current-password" placeholder="Current passcode" value={cur} onChange={(e) => setCur(e.target.value)} /></div>
        <div className="input-wrap" style={{ marginTop: 10 }}><input type="password" aria-label="New passcode" autoComplete="new-password" placeholder="New passcode" value={p1} onChange={(e) => setP1(e.target.value)} /></div>
        <p className={hint.ok ? 'fine' : 'fine warn-text'}>{hint.text}</p>
        <div className="input-wrap"><input type="password" aria-label="Repeat new passcode" autoComplete="new-password" placeholder="Repeat new passcode" value={p2} onChange={(e) => setP2(e.target.value)} /></div>
        {p2 && p1 !== p2 && <p className="fine warn-text">The two passcodes differ.</p>}
        {error && <p className="error-text" role="alert">{error}</p>}
        <p className="fine">Backups made before keep their old passcode.</p>
        <motion.button type="submit" className="primary-btn" disabled={!cur || !hint.ok || p1 !== p2 || p1.length < MIN_PASSCODE_LENGTH || busy} {...PRESS}>
          {busy ? 'Changing…' : 'Change passcode'}
        </motion.button>
      </form>
    </Sheet>
  )
}

function BackupCard({ vault, onDataReplaced }: { vault: Vault; onDataReplaced: () => Promise<void> }) {
  const [sheet, setSheet] = useState<'export' | 'restore' | null>(null)
  const [file, setFile] = useState<unknown>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [pending, setPending] = useState<{ data: Awaited<ReturnType<typeof readBackup>>; lost: number; diverged: boolean } | null>(null)
  const [restoreError, setRestoreError] = useState<string | null>(null)

  const apply = async (data: Awaited<ReturnType<typeof readBackup>>) => {
    await vault.replaceAll(data)
    await onDataReplaced()
    setMsg(`Restored ${data.patients.length} patient${data.patients.length === 1 ? '' : 's'} and ${data.rxs.length} prescription${data.rxs.length === 1 ? '' : 's'}.`)
  }
  const inputRef = useRef<HTMLInputElement>(null)

  const exportBackup = async (pass: string) => {
    if (!(await vault.unlockCheck(pass))) throw new Error('Wrong passcode.')
    const backup = await makeBackup(await vault.exportAll(), pass)
    const name = `dosagerx-backup-${new Date().toISOString().slice(0, 10)}.json`
    const blob = new Blob([JSON.stringify(backup)], { type: 'application/json' })
    const f = new File([blob], name, { type: 'application/json' })
    if (navigator.canShare?.({ files: [f] })) {
      try {
        await navigator.share({ files: [f], title: 'DosageRx backup' })
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return
        throw e
      }
    } else {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    }
    setMsg('Backup made. It is encrypted with the passcode you just entered. Store it somewhere safe (e.g. Files).')
  }

  const pick = async (f: File | undefined) => {
    if (!f) return
    try {
      setFile(JSON.parse(await f.text()))
      setSheet('restore')
    } catch {
      setMsg('That file is not a DosageRx backup.')
    }
    if (inputRef.current) inputRef.current.value = ''
  }

  return (
    <section className="card">
      <h2 className="card-title">Backup</h2>
      <p className="hint">An encrypted file with the doctor profile, all patients and all prescriptions. Restore it on a new phone, or after erasing.</p>
      <div className="btn-row">
        <motion.button type="button" className="secondary-btn" onClick={() => setSheet('export')} {...PRESS}>Make backup</motion.button>
        <motion.button type="button" className="secondary-btn" onClick={() => inputRef.current?.click()} {...PRESS}>Restore…</motion.button>
      </div>
      <input ref={inputRef} type="file" accept="application/json,.json" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {msg && <p className="fine">{msg}</p>}
      <PasscodeSheet open={sheet === 'export'} title="Make backup" message="The backup is encrypted with your current passcode." action="Make backup"
        onClose={() => setSheet(null)} onSubmit={exportBackup} />
      <PasscodeSheet open={sheet === 'restore'} title="Restore backup"
        message="Enter the passcode that was in use when this backup was made. This REPLACES every patient, prescription and the profile on this phone."
        action="Replace with backup" onClose={() => setSheet(null)}
        onSubmit={async (pass) => {
          let data: Awaited<ReturnType<typeof readBackup>>
          try {
            data = await readBackup(file, pass)
          } catch (e) {
            throw new Error(e instanceof BackupPasscodeWrong ? 'Wrong passcode for this backup.' : 'That file is not a valid DosageRx backup.')
          }
          // Issued prescriptions must be kept: warn before an older backup removes newer ones.
          const current = (await vault.loadRxBook()).log
          const rel = compareLogs(current, data.log)
          if (rel === 'behind' || rel === 'diverged') {
            setRestoreError(null)
            setPending({ data, lost: current.length - data.log.length, diverged: rel === 'diverged' })
            return
          }
          await apply(data)
        }} />
      <Sheet open={pending !== null} onClose={() => setPending(null)} title="This backup is older">
        {pending && (
          <div className="notice danger">
            {pending.diverged
              ? "This backup's prescription log does not match the one on this phone. Restoring it removes prescriptions recorded on this phone."
              : `This backup is missing ${pending.lost} prescription log entr${pending.lost === 1 ? 'y' : 'ies'} recorded on this phone since it was made. Restoring removes them.`}
            {' '}Issued prescriptions should be kept: make a backup of this phone first.
            <TypeToConfirm word="REPLACE" action="Replace anyway" onConfirm={() => {
              const d = pending.data
              void apply(d).then(() => setPending(null), (e: unknown) => setRestoreError(e instanceof Error ? e.message : String(e)))
            }} />
            {restoreError && <p className="error-text" role="alert">{restoreError}</p>}
          </div>
        )}
      </Sheet>
    </section>
  )
}

function EraseCard({ vault, onWiped }: { vault: Vault; onWiped: () => void }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <section className="card">
      <h2 className="card-title">Erase this phone's data</h2>
      <button type="button" className="text-btn danger-text" onClick={() => setOpen(!open)}>Erase everything…</button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="notice danger" {...ENTER}>
            Deletes everything DosageRx keeps on this phone: the passcode, Face ID setup, profile and signature, every patient, drafts,
            issued prescriptions and their log, and your reference-data verifications and overrides. It cannot be undone. Issued
            prescriptions are medical records: make a backup first and keep it safe.
            <p className="fine">The Face ID key itself stays in your iCloud Keychain; a web app cannot remove it. Delete it in the Passwords
              app if you no longer need it.</p>
            <TypeToConfirm word="ERASE" action="Erase all DosageRx data" onConfirm={async () => {
              try { await vault.wipe(); onWiped() } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
            }} />
            {error && <p className="error-text" role="alert">Could not erase: {error}</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  )
}
