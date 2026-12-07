// A readable copy of one patient's record (RA 10173 right of access): details, consent, weight
// history and every prescription issued for them on this phone. Made on the phone, nothing is
// sent anywhere. The file name and PDF properties carry no patient name.

import { PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import { fmt, type DrugDataFile } from '../engine'
import { ageFromBirthDate } from '../store/age'
import type { Doctor, Patient } from '../store/types'
import { fmtDate, pdfSafe, wrap } from './pdf'
import { directions } from './rules'
import type { Rx } from './types'

const A4: [number, number] = [595.28, 841.89]
const M = 48
const INK = rgb(0.07, 0.07, 0.07)
const MUTED = rgb(0.35, 0.35, 0.35)

export const patientPdfFileName = (todayIso: string) => `Patient-record-${todayIso}.pdf`

export async function patientPdf(
  p: Patient,
  rxs: Rx[],
  opts: { voided?: ReadonlySet<string>; doctor?: Doctor | null; data?: DrugDataFile; today: string },
): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle('Patient record')
  doc.setCreator('DosageRx')
  doc.setProducer('DosageRx')
  const sans = await doc.embedFont(StandardFonts.Helvetica)
  const sansB = await doc.embedFont(StandardFonts.HelveticaBold)
  const [W, H] = A4
  const inner = W - 2 * M
  let page: PDFPage = doc.addPage(A4)
  let y = H - M

  const footer = (pg: PDFPage, n: number) =>
    pg.drawText(pdfSafe(`Copy made by DosageRx on ${fmtDate(opts.today)}. The record is kept only on the doctor's phone. Page ${n}`), {
      x: M, y: M - 20, size: 8, font: sans, color: MUTED,
    })
  const ensure = (need: number) => {
    if (y - need > M) return
    footer(page, doc.getPageCount())
    page = doc.addPage(A4)
    y = H - M
  }
  const line = (s: string, size = 10.5, font: PDFFont = sans, color = INK, x = M) => {
    for (const l of wrap(s, font, size, inner - (x - M))) {
      ensure(size + 4)
      y -= size + 4
      page.drawText(l, { x, y, size, font, color })
    }
  }
  const heading = (s: string) => {
    ensure(40)
    y -= 14
    line(s, 13, sansB)
    y -= 2
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: MUTED })
    y -= 2
  }
  const field = (k: string, v: string) => {
    ensure(18)
    y -= 15
    page.drawText(pdfSafe(k), { x: M, y, size: 10, font: sans, color: MUTED })
    const lines = wrap(v || '-', sans, 10.5, inner - 130)
    page.drawText(lines[0] ?? '-', { x: M + 130, y, size: 10.5, font: sans, color: INK })
    for (const l of lines.slice(1)) {
      ensure(15)
      y -= 14
      page.drawText(l, { x: M + 130, y, size: 10.5, font: sans, color: INK })
    }
  }

  line('Patient record', 18, sansB)
  const d = opts.doctor
  if (d?.fullName) line(`Kept by ${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}${d.clinicName ? `, ${d.clinicName}` : ''}`, 10, sans, MUTED)
  if (d?.clinicAddress || d?.contact) line([d.clinicAddress, d.contact].filter(Boolean).join(' · '), 10, sans, MUTED)
  line(`Made on ${fmtDate(opts.today)}`, 10, sans, MUTED)

  heading('Details')
  const age = ageFromBirthDate(p.birthDate, opts.today)
  field('Name', `${p.lastName}, ${p.firstName}${p.middleName ? ` ${p.middleName}` : ''}`)
  field('Birth date', fmtDate(p.birthDate))
  field('Age', age ? `${age.years} y ${age.months} mo` : '-')
  field('Sex', p.sex === 'female' ? 'Female' : 'Male')
  field('Address', p.address)
  field('Consent', `Given by ${p.consent.by} on ${fmtDate(p.consent.date)}, to keep this record on the doctor's phone for prescribing.`)

  heading('Weight history')
  if (p.weights.length === 0) line('No weights recorded.', 10.5, sans, MUTED)
  for (const w of [...p.weights].sort((a, b) => (a.date < b.date ? 1 : -1))) field(fmtDate(w.date), `${fmt(w.kg)} kg`)

  heading('Prescriptions')
  const mine = rxs.filter((r) => r.patient.id === p.id).sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : -1))
  if (mine.length === 0) line('None issued on this phone.', 10.5, sans, MUTED)
  for (const r of mine) {
    ensure(50)
    y -= 6
    const isVoid = opts.voided?.has(r.id)
    line(`${fmtDate(r.issuedOn)} · Rx ${r.serial}${isVoid ? ' · VOID' : ''}`, 11, sansB, isVoid ? rgb(0.64, 0.16, 0.13) : INK)
    line(`Weight used: ${fmt(r.patient.weightKg)} kg (${fmtDate(r.patient.weightDate)})${r.validUntil ? ` · valid until ${fmtDate(r.validUntil)}` : ''}`, 9.5, sans, MUTED)
    for (const it of r.items) {
      line(`${it.genericName} ${it.productLabel}`, 10.5, sans, INK, M + 12)
      line(directions(it, opts.data), 10, sans, MUTED, M + 24)
    }
    // Same wording as the prescription itself: the dose came from unverified reference data.
    if (r.usedUnverifiedData) line('Calculated with reference values not yet verified by the prescriber.', 9.5, sansB, rgb(0.64, 0.37, 0), M + 12)
  }
  footer(page, doc.getPageCount())
  return doc.save()
}
