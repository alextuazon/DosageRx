import jsQR from 'jsqr'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import type { Rx, RxItem } from './types'
import { RxSchema } from './types'
import { pdfFileName, pdfSafe, rxPdf } from './pdf'
import { qrMatrix, qrPixels, qrSvg, qrText } from './qr'
import { drawRx, type Surface } from './rxLayout'

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const item: RxItem = {
  id: 'i1', drugId: 'paracetamol', genericName: 'Paracetamol', controlled: 'none', isAntiInfective: false,
  productId: 'paracetamol-syrup-120-per-5', productLabel: '120 mg/5 mL syrup/suspension', liquid: true,
  ruleId: 'paracetamol-fever-pain', indication: 'Fever or pain', doseAmount: 10, doseMg: 240, strengthBasis: 'paracetamol',
  dosesPerDay: 4, frequencyLabel: 'every 6 hours (max 4 doses in 24 h)', durationDays: 3, totalQuantity: 120, note: 'Take after meals',
  calc: {
    weightKg: 16.2, ageYears: 5, ageMonths: 5, chosenValue: 15, chosenUnit: 'mg/kg/dose', isManual: false, editedByDoctor: false,
    calculatedQuantity: 10, exceedsCap: false, exceedsRuleMaximum: false, acknowledgedWarnings: [], formula: [], overrideReason: null,
  },
  unverified: true, overrides: [], dataVersion: '0.2.0', addedAt: '2026-12-08T03:00:00Z',
}

const rx: Rx = RxSchema.parse({
  id: 'r1', serial: '2026-000001', verificationCode: '7HTH-EJK4', issuedAt: '2026-12-08T03:00:00Z', issuedOn: '2026-12-08', validUntil: null,
  doctor: {
    fullName: 'Maria Test Yee', credentials: 'MD', prcLicenseNo: '0123456', ptrNo: 'PTR-1', s2LicenseNo: '', clinicName: 'Clinic',
    clinicAddress: '12 Sample St., Quezon City', contact: '0917 000 0000', signaturePng: PNG_1PX,
  },
  patient: {
    id: 'p1', lastName: 'Santo Niño', firstName: 'José', middleName: '', birthDate: '2021-06-19', sex: 'male', address: 'Calamba, Laguna',
    ageYears: 5, ageMonths: 5, weightKg: 16.2, weightDate: '2026-11-30',
  },
  items: [item], usedUnverifiedData: true, dataVersion: '0.2.0',
})
const LOG = 'dd435e49dee5'.padEnd(64, '0')

describe('QR', () => {
  it('holds only the Rx number, code, date, clinic number and log hash: no patient data', () => {
    const t = qrText(rx, LOG)
    expect(t).toContain('2026-000001')
    expect(t).toContain('7HTH-EJK4')
    expect(t).toContain('0917 000 0000')
    expect(t).toContain('dd43-5e49-dee5')
    expect(t).not.toMatch(/Niño|José|Calamba|Paracetamol|http/i)
  })
  it('decodes back to the same text (it would scan)', () => {
    const text = qrText(rx, LOG)
    const px = qrPixels(qrMatrix(text), 4)
    const got = jsQR(px.data, px.width, px.height)
    expect(got?.data).toBe(text)
  })
  it('SVG has a quiet zone and one path', () => {
    const m = qrMatrix('hello')
    expect(qrSvg(m)).toContain(`viewBox="0 0 ${m.size + 8} ${m.size + 8}"`)
  })
})

describe('PDF', () => {
  it('builds a one-page A5 PDF with a generic file name and title', async () => {
    const bytes = await rxPdf(rx, { logHash: LOG })
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPageCount()).toBe(1)
    expect(Math.round(doc.getPage(0).getWidth())).toBe(420)
    expect(doc.getTitle()).toBe('Prescription 2026-000001')
    expect(pdfFileName(rx)).toBe('Rx-2026-000001.pdf')
  })
  it('handles voided prescriptions, long lists (extra pages) and an unreadable signature', async () => {
    const many = { ...rx, doctor: { ...rx.doctor, signaturePng: 'data:image/png;base64,AAAA' }, items: Array.from({ length: 9 }, (_, i) => ({ ...item, id: `i${i}` })) }
    const bytes = await rxPdf(many, { voided: { rxId: 'r1', reason: 'Wrong patient', at: '2026-12-08T05:00:00Z' } })
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeGreaterThan(1)
  })
  it('characters outside the PDF fonts become "?" instead of failing', async () => {
    expect(pdfSafe('Niño ℞ 中')).toBe('Niño ? ?')
    const odd = { ...rx, patient: { ...rx.patient, address: 'Brgy. 中 — Quezon City' } }
    await expect(rxPdf(odd)).resolves.toBeInstanceOf(Uint8Array)
  })
})

describe('patient record PDF (M8)', () => {
  const patient = {
    id: 'p1', lastName: 'Santo Niño', firstName: 'José', middleName: 'Reyes', birthDate: '2021-06-19', sex: 'male' as const,
    address: 'Calamba, Laguna', weights: [{ date: '2026-11-30', kg: 16.2 }, { date: '2026-06-01', kg: 15 }],
    consent: { date: '2026-06-01', by: 'parent' as const }, createdAt: '2026-06-01T00:00:00Z', updatedAt: '2026-11-30T00:00:00Z',
  }
  it('has a generic file name and title (no patient name in the properties)', async () => {
    const { patientPdf, patientPdfFileName } = await import('./patientPdf')
    const other = { ...rx, id: 'r2', serial: '2026-000099', patient: { ...rx.patient, id: 'p2' } }
    const bytes = await patientPdf(patient, [rx, other], { voided: new Set(['r1']), today: '2026-12-08' })
    const doc = await PDFDocument.load(bytes)
    expect(doc.getTitle()).toBe('Patient record')
    expect(doc.getAuthor() ?? '').not.toMatch(/Niño|José/)
    expect(doc.getSubject() ?? '').not.toMatch(/Niño|José/)
    expect(patientPdfFileName('2026-12-08')).toBe('Patient-record-2026-12-08.pdf')
  })
  it('spills onto more pages for long histories', async () => {
    const { patientPdf } = await import('./patientPdf')
    const many = Array.from({ length: 40 }, (_, i) => ({ ...rx, id: `r${i}`, serial: `2026-${String(i).padStart(6, '0')}` }))
    const doc = await PDFDocument.load(await patientPdf(patient, many, { today: '2026-12-08' }))
    expect(doc.getPageCount()).toBeGreaterThan(1)
  })
})

describe('shared prescription layout (PDF and photo)', () => {
  it('draws the doctor, patient, Sig, Dispense and Rx number on one page', async () => {
    const texts: string[] = []
    let pages = 0
    const s: Surface = {
      W: 419.53, H: 595.28,
      width: (t, size) => t.length * size * 0.5,
      newPage: () => { pages++ },
      text: (t) => { texts.push(t) },
      line: () => {}, rect: () => {},
      image: async () => null,
    }
    await drawRx(s, rx, { logHash: LOG })
    const all = texts.join('\n')
    expect(pages).toBe(1)
    for (const want of ['Maria Test Yee, MD', 'SANTO NI\u00d1O, Jos\u00e9', 'Sig:', 'Dispense:', 'Rx No. 2026-000001', 'DRAFT']) expect(all).toContain(want)
  })
})
