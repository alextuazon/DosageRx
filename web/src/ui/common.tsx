// Shared UI pieces: text fields, bottom sheet, passcode prompt, segmented control.
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

/** One easing curve and a few durations for the whole app. */
export const EASE = [0.22, 1, 0.36, 1] as const
/** Line icons: one size, one stroke (lucide). */
export const IC = { size: 18, strokeWidth: 1.5, 'aria-hidden': true } as const
/** Press: a tiny scale down, no bounce. */
export const PRESS = { whileTap: { scale: 0.97 }, transition: { duration: 0.12, ease: EASE } } as const
export const SPRING = { duration: 0.3, ease: EASE } as const
export const ENTER = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.32, ease: EASE } },
  exit: { opacity: 0, y: -4, transition: { duration: 0.14, ease: EASE } },
} as const

export function TextField({ label, value, onChange, type = 'text', placeholder, autoComplete = 'off', wide, invalid, inputMode, hint }: {
  label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; autoComplete?: string
  wide?: boolean; invalid?: boolean; inputMode?: 'text' | 'numeric' | 'decimal' | 'tel'; hint?: string
}) {
  const id = useId()
  return (
    <div className={wide ? 'field wide' : 'field'}>
      <label htmlFor={id}>{label}</label>
      <div className={invalid ? 'input-wrap invalid' : 'input-wrap'}>
        <input id={id} type={type} value={value} placeholder={placeholder} autoComplete={autoComplete} inputMode={inputMode}
          onChange={(e) => onChange(e.target.value)} />
      </div>
      {hint && <span className="fine">{hint}</span>}
    </div>
  )
}

export function Segmented<T extends string>({ options, value, onChange, id, label }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; id: string; label: string
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <motion.button key={o.value} type="button" role="radio" aria-checked={value === o.value} className="seg" onClick={() => onChange(o.value)} {...PRESS}>
          {value === o.value && <motion.span layoutId={`seg-${id}`} className="seg-pill" transition={SPRING} />}
          <span className="seg-label">{o.label}</span>
        </motion.button>
      ))}
    </div>
  )
}

/** Bottom sheet over a dimmed page. Slides up; with Reduce Motion it fades. */
export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  return (
    <AnimatePresence>
      {open && (
        <motion.div key="scrim" className="scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onClose}>
          <motion.div className="sheet" role="dialog" aria-modal="true" aria-label={title}
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', stiffness: 420, damping: 42 }}
            onClick={(e) => e.stopPropagation()}>
            <div className="sheet-grip" aria-hidden />
            <div className="sheet-head">
              <h2>{title}</h2>
              <button type="button" className="text-btn" onClick={onClose}>Close</button>
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

/** Asks for the current passcode, then runs `onSubmit`. Shows its error if it throws. */
export function PasscodeSheet({ open, title, message, action, onClose, onSubmit }: {
  open: boolean; title: string; message: string; action: string; onClose: () => void; onSubmit: (passcode: string) => Promise<void>
}) {
  const [pass, setPass] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (open) {
      setPass('')
      setError(null)
      setTimeout(() => ref.current?.focus(), 250)
    }
  }, [open])
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await onSubmit(pass)
      onClose()
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Wrong passcode.')
    } finally {
      setBusy(false)
      setPass('')
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <p className="hint">{message}</p>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <div className="input-wrap" style={{ marginTop: 12 }}>
          <input ref={ref} type="password" aria-label="Current passcode" autoComplete="current-password" value={pass}
            onChange={(e) => setPass(e.target.value)} placeholder="Current passcode" />
        </div>
        {error && <p className="error-text" role="alert">{error}</p>}
        <motion.button type="submit" className="primary-btn" disabled={busy || !pass} {...PRESS}>{busy ? 'Working…' : action}</motion.button>
      </form>
    </Sheet>
  )
}

/** Big confirm for destructive actions: the user types a word to enable the button. */
export function TypeToConfirm({ word, action, onConfirm, busy }: { word: string; action: string; onConfirm: () => void; busy?: boolean }) {
  const [typed, setTyped] = useState('')
  return (
    <div>
      <div className="input-wrap" style={{ marginTop: 10 }}>
        <input aria-label={`Type ${word} to confirm`} placeholder={`Type ${word}`} value={typed} autoCapitalize="characters"
          onChange={(e) => setTyped(e.target.value)} />
      </div>
      <motion.button type="button" className="danger-btn" disabled={typed.trim() !== word || busy} onClick={onConfirm} {...PRESS}>{action}</motion.button>
    </div>
  )
}

export function passcodeHint(p: string): { ok: boolean; text: string } {
  if (p.length === 0) return { ok: false, text: 'At least 6 characters. Longer is safer.' }
  if (p.length < 6) return { ok: false, text: `${6 - p.length} more character${6 - p.length === 1 ? '' : 's'}.` }
  if (/^\d+$/.test(p) && p.length < 10) return { ok: true, text: 'Digits only: allowed, but letters make it much harder to guess.' }
  if (p.length < 10) return { ok: true, text: 'OK. 10 or more characters is stronger.' }
  return { ok: true, text: 'Strong.' }
}

export function fmtWait(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`
}
