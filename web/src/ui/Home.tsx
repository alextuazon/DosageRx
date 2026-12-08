// Home: one big way in (New prescription), unfinished drafts, the other places as a short menu,
// and the last few prescriptions. Counts only; no warnings.

import { motion } from 'motion/react'
import type { ReactNode } from 'react'
import type { Draft, Rx } from '../rx/types'
import { todayISO } from '../store/age'
import { patientName, type Doctor, type Patient } from '../store/types'
import { PRESS } from './common'

type Place = 'patients' | 'issued' | 'settings'

const greeting = (h: number) => (h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening')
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
  const first = doctor?.fullName?.trim().split(/\s+/)[0]
  const byPatient = [...new Set(drafts.map((d) => d.patientId))]
  const today = todayISO()
  const issuedToday = rxs.filter((r) => r.issuedOn === today).length
  const recent = rxs.slice(0, 3)

  return (
    <main className="wiz home">
      <p className="home-date">{now.toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric' })}</p>
      <h1 className="wiz-q home-hello">{greeting(now.getHours())}{first ? `, ${first}` : ''}</h1>

      <motion.button type="button" className="home-hero" onClick={onNew} {...PRESS}>
        <span className="home-hero-text">
          <span className="home-hero-title">New prescription</span>
          <span className="home-hero-sub">Patient, medicine, done</span>
          <span className="home-hero-go" aria-hidden>
            <svg viewBox="0 0 24 24" width="18" height="18"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
        </span>
        <BottleArt />
      </motion.button>

      {byPatient.length > 0 && (
        <section className="home-section">
          <h2 className="home-label">Not finished</h2>
          <div className="home-group">
            {byPatient.map((id) => {
              const p = patients.find((x) => x.id === id)
              const n = drafts.filter((d) => d.patientId === id).reduce((a, d) => a + d.items.length, 0)
              return <Row key={id} icon={<DraftIcon />} tone="warm" title={p ? patientName(p) : 'Patient'} sub={`${n} medicine${n === 1 ? '' : 's'} · tap to finish`} onClick={() => onContinue(id)} />
            })}
          </div>
        </section>
      )}

      <section className="home-section">
        <h2 className="home-label">Menu</h2>
        <nav className="home-group" aria-label="Menu">
          <Row icon={<PeopleIcon />} title="Patients" sub={patients.length ? `${patients.length} saved` : 'None yet'} onClick={() => onOpen('patients')} />
          <Row icon={<PaperIcon />} title="Issued prescriptions"
            sub={rxs.length ? `${issuedToday} today · ${rxs.length} in all` : 'None yet'} onClick={() => onOpen('issued')} />
          <Row icon={<GearIcon />} title="Settings" sub="Your details, signature, backup" onClick={() => onOpen('settings')} />
        </nav>
      </section>

      {recent.length > 0 && (
        <section className="home-section">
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
        </section>
      )}

      <p className="home-foot">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden><rect x="5" y="11" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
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
      <svg className="home-chev" viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </motion.button>
  )
}

const stroke = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const PeopleIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><circle cx="9" cy="8" r="3.2" {...stroke} /><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6" {...stroke} /><circle cx="17" cy="9" r="2.4" {...stroke} /><path d="M16.2 14.3c2.3.1 3.8 1.5 4.3 3.9" {...stroke} /></svg>
)
const PaperIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20z" {...stroke} /><path d="M14 3.5v4h4M10 12h5M10 15.5h5" {...stroke} /></svg>
)
const GearIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><circle cx="12" cy="12" r="3" {...stroke} /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" {...stroke} /></svg>
)
const DraftIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden><path d="M4 20h4L19 9l-4-4L4 16z" {...stroke} /><path d="M13.5 6.5l4 4" {...stroke} /></svg>
)

/** Medicine bottle with an oral syringe: the app in one picture. Flat, in the app's teal. */
function BottleArt() {
  return (
    <svg className="home-art" viewBox="0 0 132 112" aria-hidden>
      <circle cx="74" cy="58" r="48" fill="#fff" opacity="0.12" />
      <circle cx="112" cy="20" r="3" fill="#fff" opacity="0.5" />
      <circle cx="24" cy="86" r="2.2" fill="#fff" opacity="0.45" />
      <path d="M20 30h6M23 27v6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
      {/* bottle */}
      <rect x="52" y="14" width="34" height="13" rx="4" fill="#073f39" />
      <rect x="56" y="25" width="26" height="8" rx="2" fill="#e9f6f3" />
      <rect x="44" y="31" width="50" height="66" rx="13" fill="#fff" />
      <path d="M44 64h50v20a13 13 0 0 1-13 13H57a13 13 0 0 1-13-13z" fill="#bfe7df" />
      <rect x="50" y="44" width="38" height="26" rx="5" fill="#0e8c7f" />
      <path d="M69 50v14M62 57h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      {/* oral syringe */}
      <g transform="rotate(-38 98 84)">
        <rect x="70" y="78" width="54" height="13" rx="6.5" fill="#fff" />
        <rect x="70" y="78" width="26" height="13" rx="6.5" fill="#7fd0c3" />
        <path d="M100 80.5v4M106 80.5v4M112 80.5v4M118 80.5v3" stroke="#0a6b61" strokeWidth="1.4" strokeLinecap="round" />
        <rect x="62" y="82" width="9" height="5" rx="2" fill="#fff" />
        <rect x="123" y="81" width="9" height="7" rx="2" fill="#073f39" />
        <rect x="131" y="78" width="4" height="13" rx="2" fill="#073f39" />
      </g>
    </svg>
  )
}
