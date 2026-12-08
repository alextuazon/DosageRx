// Home: one big way in (New prescription), unfinished drafts, the other places as a short menu,
// and the last few prescriptions. Counts only; no warnings.

import { ArrowRight, ChevronRight, FileText, Lock, PenLine, Settings, Users } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import type { Draft, Rx } from '../rx/types'
import { todayISO } from '../store/age'
import { patientName, type Doctor, type Patient } from '../store/types'
import { EASE, IC, PRESS } from './common'

type Place = 'patients' | 'issued' | 'settings'

const shortDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

export function Home({ doctor, drafts, patients, rxs, voided, onNew, onContinue, onOpen }: {
  doctor: Doctor | null
  drafts: Draft[]
  patients: Patient[]
  rxs: Rx[]
  voided: Set<string>
  onNew: () => void
  onContinue: (patientId: string) => void
  onOpen: (where: Place) => void
}) {
  const now = new Date()
  const reduce = useReducedMotion()
  const who = doctor?.fullName?.trim() ? `${doctor.fullName.trim()}${doctor.credentials ? `, ${doctor.credentials}` : ''}` : null
  // One entrance on load: sections fade and rise a few pixels, 50 ms apart (opacity only with Reduce Motion).
  let order = 0
  const enter = () => ({
    initial: { opacity: 0, y: reduce ? 0 : 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.36, ease: EASE, delay: Math.min(order++, 5) * 0.05 },
  })
  const byPatient = [...new Set(drafts.map((d) => d.patientId))]
  const today = todayISO()
  const issuedToday = rxs.filter((r) => r.issuedOn === today).length
  const recent = rxs.slice(0, 3)

  return (
    <main className="wiz home">
      <motion.div {...enter()}>
        {who && <p className="home-who">{who}</p>}
        <h1 className="wiz-q home-title">{now.toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
      </motion.div>

      <motion.button type="button" className="home-hero" onClick={onNew} {...enter()} whileTap={PRESS.whileTap}>
        <span className="home-hero-text">
          <span className="home-hero-title">New prescription</span>
          <span className="home-hero-sub">Patient, medicine, done</span>
          <span className="home-hero-go"><ArrowRight {...IC} /></span>
        </span>
        <BottleArt />
      </motion.button>

      {byPatient.length > 0 && (
        <motion.section className="home-section" {...enter()}>
          <h2 className="home-label">Not finished</h2>
          <div className="home-group">
            {byPatient.map((id) => {
              const p = patients.find((x) => x.id === id)
              const n = drafts.filter((d) => d.patientId === id).reduce((a, d) => a + d.items.length, 0)
              return <Row key={id} icon={<PenLine {...IC} />} tone="warm" title={p ? patientName(p) : 'Patient'} sub={`${n} medicine${n === 1 ? '' : 's'} to finish`} onClick={() => onContinue(id)} />
            })}
          </div>
        </motion.section>
      )}

      <motion.section className="home-section" {...enter()}>
        <h2 className="home-label">Menu</h2>
        <nav className="home-group" aria-label="Menu">
          <Row icon={<Users {...IC} />} title="Patients" sub={patients.length ? `${patients.length} saved` : 'None yet'} onClick={() => onOpen('patients')} />
          <Row icon={<FileText {...IC} />} title="Issued prescriptions"
            sub={rxs.length ? `${issuedToday} today · ${rxs.length} in all` : 'None yet'} onClick={() => onOpen('issued')} />
          <Row icon={<Settings {...IC} />} title="Settings" sub="Your details, signature, backup" onClick={() => onOpen('settings')} />
        </nav>
      </motion.section>

      {recent.length > 0 && (
        <motion.section className="home-section" {...enter()}>
          <h2 className="home-label">Recent</h2>
          <div className="home-group">
            {recent.map((r) => (
              <Row key={r.id} icon={<span className="home-rx-mark" aria-hidden>Rx</span>}
                title={patientName(r.patient)}
                sub={`${shortDate(r.issuedOn)} · ${r.items.map((i) => i.genericName).join(', ')}`}
                badge={voided.has(r.id) ? 'Void' : undefined}
                onClick={() => onOpen('issued')} />
            ))}
          </div>
        </motion.section>
      )}

      <p className="home-foot">
        <Lock size={14} strokeWidth={1.5} aria-hidden />
        Patient data stays on this phone
      </p>
    </main>
  )
}

function Row({ icon, title, sub, badge, tone, onClick }: { icon: ReactNode; title: string; sub: string; badge?: string; tone?: 'warm'; onClick: () => void }) {
  return (
    <motion.button type="button" className="home-row" onClick={onClick} {...PRESS}>
      <span className={`home-icon${tone ? ` is-${tone}` : ''}`}>{icon}</span>
      <span className="home-row-text">
        <span className="home-row-title">{title}</span>
        <span className="home-row-sub">{sub}</span>
      </span>
      {badge && <span className="home-badge">{badge}</span>}
      <ChevronRight className="home-chev" {...IC} />
    </motion.button>
  )
}

/** Medicine bottle with an oral syringe: the app in one picture. Flat, in the app's greens. */
function BottleArt() {
  return (
    <svg className="home-art" viewBox="0 0 132 112" aria-hidden>
      <circle cx="74" cy="58" r="48" fill="#fff" opacity="0.12" />
      <circle cx="112" cy="20" r="3" fill="#fff" opacity="0.5" />
      <circle cx="24" cy="86" r="2.2" fill="#fff" opacity="0.45" />
      <path d="M20 30h6M23 27v6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
      {/* bottle */}
      <rect x="52" y="14" width="34" height="13" rx="4" fill="#12301f" />
      <rect x="56" y="25" width="26" height="8" rx="2" fill="#e8efe9" />
      <rect x="44" y="31" width="50" height="66" rx="13" fill="#fff" />
      <path d="M44 64h50v20a13 13 0 0 1-13 13H57a13 13 0 0 1-13-13z" fill="#c9dccf" />
      <rect x="50" y="44" width="38" height="26" rx="5" fill="#2f6b52" />
      <path d="M69 50v14M62 57h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      {/* oral syringe */}
      <g transform="rotate(-38 98 84)">
        <rect x="70" y="78" width="54" height="13" rx="6.5" fill="#fff" />
        <rect x="70" y="78" width="26" height="13" rx="6.5" fill="#9fc2ad" />
        <path d="M100 80.5v4M106 80.5v4M112 80.5v4M118 80.5v3" stroke="#1f4d3b" strokeWidth="1.4" strokeLinecap="round" />
        <rect x="62" y="82" width="9" height="5" rx="2" fill="#fff" />
        <rect x="123" y="81" width="9" height="7" rx="2" fill="#12301f" />
        <rect x="131" y="78" width="4" height="13" rx="2" fill="#12301f" />
      </g>
    </svg>
  )
}
