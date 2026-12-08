import { ArrowRight, ChevronRight, FileClock, FilePlus2, FileText, LockKeyhole, PenLine, Settings, Users } from 'lucide-react'
import { motion } from 'motion/react'
import { useState, type ReactNode } from 'react'
import type { Draft, Rx } from '../rx/types'
import { shortDate, todayISO } from '../store/age'
import { patientName, type Doctor, type Patient } from '../store/types'
import { BottleArt } from './BottleArt'
import { ENTER, IC, PRESS } from './common'
import { greeting } from './greeting'

type Place = 'patients' | 'issued' | 'settings'

export function Home({ doctor, drafts, patients, rxs, voided, onNew, onContinue, onOpen, onOpenRx }: {
  doctor: Doctor | null
  drafts: Draft[]
  patients: Patient[]
  rxs: Rx[]
  voided: Set<string>
  onNew: () => void
  onContinue: (patientId: string) => void
  onOpen: (where: Place) => void
  onOpenRx: (id: string) => void
}) {
  const [now] = useState(() => new Date())
  const byPatient = new Map<string, { count: number; updatedAt: string }>()
  for (const d of drafts) {
    const prior = byPatient.get(d.patientId)
    byPatient.set(d.patientId, {
      count: (prior?.count ?? 0) + d.items.length,
      updatedAt: prior && prior.updatedAt > d.updatedAt ? prior.updatedAt : d.updatedAt,
    })
  }
  const active = [...byPatient].sort((a, b) => b[1].updatedAt.localeCompare(a[1].updatedAt))
  const issuedToday = rxs.filter((r) => r.issuedOn === todayISO(now) && !voided.has(r.id)).length
  const recent = rxs.slice(0, 3)

  return (
    <motion.main className="home" {...ENTER}>
      <div className="home-heading">
        <p className="home-who">{now.toLocaleDateString('en-PH', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="wiz-q home-title">{greeting(now, doctor?.fullName)}</h1>
      </div>

      <div className="home-start">
        <motion.button type="button" className="home-hero" onClick={onNew} {...PRESS}>
          <span className="home-hero-text">
            <span className="home-hero-icon"><FilePlus2 {...IC} /></span>
            <span className="home-hero-title">New prescription</span>
            <span className="home-hero-sub">Choose a patient to begin</span>
          </span>
          <BottleArt />
          <span className="home-hero-go"><ArrowRight {...IC} /></span>
        </motion.button>

        <nav className="home-menu" aria-label="Menu">
          <QuickLink icon={<Users {...IC} />} title="Patients" sub={patients.length ? `${patients.length} saved` : 'Patient records'} onClick={() => onOpen('patients')} />
          <QuickLink icon={<FileText {...IC} />} title="Issued prescriptions" sub={rxs.length ? `${issuedToday} today` : 'History'} onClick={() => onOpen('issued')} />
          <QuickLink icon={<Settings {...IC} />} title="Settings" sub="Clinic details" onClick={() => onOpen('settings')} />
        </nav>
      </div>

      <div className="home-activity">
        <section className="home-section" aria-labelledby="home-drafts">
          <h2 className="home-label" id="home-drafts">Continue a draft</h2>
          <div className="home-group">
            {active.length === 0 ? <Empty icon={<PenLine {...IC} />} text="No drafts in progress" /> : active.map(([id, draft]) => {
              const patient = patients.find((p) => p.id === id)
              return <Row key={id} icon={<PenLine {...IC} />} title={patient ? patientName(patient) : 'Patient'}
                sub={`${draft.count} medicine${draft.count === 1 ? '' : 's'} · Edited ${shortDate(todayISO(new Date(draft.updatedAt)))}`}
                onClick={() => onContinue(id)} />
            })}
          </div>
        </section>

        <section className="home-section" aria-labelledby="home-recent">
          <h2 className="home-label" id="home-recent">Recently issued</h2>
          <div className="home-group">
            {recent.length === 0 ? <Empty icon={<FileClock {...IC} />} text="No issued prescriptions yet" /> : recent.map((r) => (
              <Row key={r.id} icon={<FileText {...IC} />} title={patientName(r.patient)}
                sub={`${shortDate(r.issuedOn)} · ${r.items.map((i) => i.genericName).join(', ')}`}
                badge={voided.has(r.id) ? 'Void' : undefined} onClick={() => onOpenRx(r.id)} />
            ))}
          </div>
        </section>
      </div>

      <p className="home-foot"><LockKeyhole size={14} strokeWidth={1.6} aria-hidden />Patient data stays on this device</p>
    </motion.main>
  )
}

function QuickLink({ icon, title, sub, onClick }: { icon: ReactNode; title: string; sub: string; onClick: () => void }) {
  return (
    <motion.button type="button" className="home-link" onClick={onClick} {...PRESS}>
      <span className="home-icon">{icon}</span>
      <span className="home-row-title">{title}</span>
      <span className="home-row-sub">{sub}</span>
    </motion.button>
  )
}

function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return <div className="home-row home-empty"><span className="home-icon">{icon}</span>{text}</div>
}

function Row({ icon, title, sub, badge, onClick }: { icon: ReactNode; title: string; sub: string; badge?: string; onClick: () => void }) {
  return (
    <motion.button type="button" className="home-row" onClick={onClick} {...PRESS}>
      <span className="home-icon">{icon}</span>
      <span className="home-row-text">
        <span className="home-row-title">{title}</span>
        <span className="home-row-sub">{sub}</span>
      </span>
      {badge && <span className="badge void">{badge}</span>}
      <ChevronRight className="home-chev" {...IC} />
    </motion.button>
  )
}
