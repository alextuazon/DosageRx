// The prescription as it reads on paper: clinic header, patient, ℞ items, signature block.
// Used on screen (M5) and for print/PDF (M6). Shows only frozen data from the record.

import type { DrugDataFile } from '../engine'
import { fmt } from '../engine'
import { shortHash } from '../rx/chain'
import { directions, totalWords } from '../rx/rules'
import type { Rx, Void } from '../rx/types'

const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

export function RxDocument({ rx, data, voided, logHash, qr }: { rx: Rx; data?: DrugDataFile; voided?: Void | null; logHash?: string | null; qr?: string | null }) {
  const p = rx.patient
  const d = rx.doctor
  const name = `${p.lastName.toUpperCase()}, ${p.firstName}${p.middleName ? ` ${p.middleName}` : ''}`
  return (
    <article className={`rx-doc${voided ? ' is-void' : ''}${rx.usedUnverifiedData ? ' is-draft' : ''}`} aria-label={`Prescription ${rx.serial}`}>
      <div className="rx-wm" aria-hidden>{Array.from({ length: 16 }, (_, i) => <div key={i}>{`${p.lastName.toUpperCase()}, ${p.firstName}  ·  ${fmtDate(rx.issuedOn)}  ·  Rx ${rx.serial}     `.repeat(4)}</div>)}</div>
      {rx.usedUnverifiedData && !voided && <div className="rx-watermark" aria-hidden>DRAFT</div>}
      {voided && <div className="rx-void-stamp" aria-hidden>VOID</div>}
      <header className="rx-head">
        <div className="rx-doctor">{d.fullName}{d.credentials ? `, ${d.credentials}` : ''}</div>
        {d.clinicName && <div>{d.clinicName}</div>}
        <div>{d.clinicAddress}</div>
        <div>Tel. {d.contact}</div>
      </header>
      <section className="rx-patient">
        <div className="rx-line"><span className="k">Name</span><span className="v">{name}</span></div>
        <div className="rx-line"><span className="k">Date</span><span className="v">{fmtDate(rx.issuedOn)}</span></div>
        <div className="rx-line"><span className="k">Address</span><span className="v">{p.address}</span></div>
        <div className="rx-line"><span className="k">Age</span><span className="v">{p.ageYears} y {p.ageMonths} mo</span></div>
        <div className="rx-line"><span className="k">Sex</span><span className="v">{p.sex === 'female' ? 'Female' : 'Male'}</span></div>
        <div className="rx-line"><span className="k">Weight</span><span className="v">{fmt(p.weightKg)} kg</span></div>
      </section>
      <div className="rx-body">
        <div className="rx-symbol" aria-hidden>R<span>x</span></div>
        <ol className="rx-items">
          {rx.items.map((it) => (
            <li key={it.id}>
              <div className="rx-drug"><strong>{it.genericName}</strong> <span className="rx-form">{it.productLabel}</span></div>
              <div className="rx-sig"><span className="k">Sig:</span>{' '}<span>{directions(it, data)}</span></div>
              <div className="rx-sig"><span className="k">Dispense:</span>{' '}<span>{totalWords(it, data)}</span></div>
              {it.note.trim() && <div className="rx-note">{it.note.trim()}</div>}
            </li>
          ))}
        </ol>
      </div>
      {rx.validUntil && <p className="rx-valid">Antibiotic/anti-infective prescription: valid until {fmtDate(rx.validUntil)}.</p>}
      <footer className="rx-foot">
        <div className="rx-sign">
          <img src={d.signaturePng} alt="Doctor's signature" />
          <div className="rx-sign-name">{d.fullName}{d.credentials ? `, ${d.credentials}` : ''}</div>
          <div>PRC Lic. No. {d.prcLicenseNo}</div>
          {d.ptrNo && <div>PTR No. {d.ptrNo}</div>}
          {d.s2LicenseNo && <div>S2 Lic. No. {d.s2LicenseNo}</div>}
        </div>
        <div className="rx-verify">
          {qr && <img className="rx-qr" src={qr} alt="" />}
          <div>Rx No. {rx.serial}</div>
          <div>Verification code <strong>{rx.verificationCode}</strong></div>
          {logHash && <div>Log {shortHash(logHash)}</div>}
          <div className="fine">Pharmacist: call {d.contact} to verify.</div>
        </div>
      </footer>
      {rx.usedUnverifiedData && <p className="rx-unverified">Calculated with reference values not yet verified by the prescriber.</p>}
      {voided && <p className="rx-void-note">VOIDED {new Date(voided.at).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric' })}: {voided.reason}</p>}
    </article>
  )
}
