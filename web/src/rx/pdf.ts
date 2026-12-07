// The prescription as a PDF (A5), drawn directly from the frozen record with pdf-lib.
// Everything is bundled: no network. The PDF carries the DRAFT watermark (unverified data),
// the VOID stamp, the unverified-data line, the signature, the QR and the log hash itself,
// so a shared file says the same as the screen.

import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import { fmt, type DrugDataFile } from '../engine'
import { shortHash } from './chain'
import { qrMatrix, qrText } from './qr'
import { directions, totalWords } from './rules'
import type { Rx, Void } from './types'

const A5: [number, number] = [419.53, 595.28]
const M = 34
const INK = rgb(0.07, 0.07, 0.07)
const MUTED = rgb(0.35, 0.35, 0.35)

const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')
/** The standard PDF fonts only cover WinAnsi; anything else becomes "?" instead of failing. */
export const pdfSafe = (s: string) =>
  [...s.normalize('NFC')].map((c) => (c.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.has(c) ? (c === '\t' ? ' ' : c) : '?')).join('')

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const words = pdfSafe(text).split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (font.widthOfTextAtSize(next, size) <= width || !line) line = next
    else {
      lines.push(line)
      line = w
    }
  }
  if (line) lines.push(line)
  return lines
}

export const fmtDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-PH', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
}

export const pdfFileName = (rx: Rx) => `Rx-${rx.serial}.pdf`

export async function rxPdf(rx: Rx, opts: { data?: DrugDataFile; voided?: Void | null; logHash?: string | null } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(`Prescription ${rx.serial}`)
  doc.setCreator('DosageRx')
  doc.setProducer('DosageRx')
  // No patient name in the metadata: the file name and properties stay generic.
  const serif = await doc.embedFont(StandardFonts.TimesRoman)
  const serifB = await doc.embedFont(StandardFonts.TimesRomanBold)
  const sans = await doc.embedFont(StandardFonts.Helvetica)
  const sansB = await doc.embedFont(StandardFonts.HelveticaBold)
  const [W, H] = A5
  const inner = W - 2 * M
  const FOOTER = 150
  const d = rx.doctor
  const p = rx.patient

  let page: PDFPage = doc.addPage(A5)
  let y = H - M

  const text = (s: string, x: number, size: number, font: PDFFont, color = INK) => page.drawText(pdfSafe(s), { x, y, size, font, color })
  const center = (s: string, size: number, font: PDFFont, color = INK) => {
    const t = pdfSafe(s)
    page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color })
  }
  const rule = (thick = 0.6) => page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: thick, color: INK })
  const marks = (pg: PDFPage) => {
    if (opts.voided) {
      pg.drawText('VOID', { x: W / 2 - 120, y: H / 2 - 70, size: 120, font: sansB, color: rgb(0.76, 0.19, 0.16), opacity: 0.22, rotate: degrees(30) })
    } else if (rx.usedUnverifiedData) {
      pg.drawText('DRAFT', { x: W / 2 - 140, y: H / 2 - 70, size: 100, font: sansB, color: rgb(0.64, 0.37, 0), opacity: 0.12, rotate: degrees(30) })
    }
  }
  const ensure = (need: number) => {
    if (y - need > M + FOOTER) return
    marks(page)
    page = doc.addPage(A5)
    y = H - M
    text(`Rx No. ${rx.serial} (continued)`, M, 9, sans, MUTED)
    y -= 20
  }

  // Header
  y -= 12
  center(`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, 15, serifB)
  for (const s of [d.clinicName, d.clinicAddress, `Tel. ${d.contact}`].filter(Boolean)) {
    for (const l of wrap(s, serif, 10, inner)) {
      y -= 13
      center(l, 10, serif)
    }
  }
  y -= 9
  rule(1.4)

  // Patient
  const field = (k: string, v: string, x: number, w: number) => {
    page.drawText(pdfSafe(k), { x, y, size: 9, font: serif, color: MUTED })
    const kx = x + serif.widthOfTextAtSize(pdfSafe(k), 9) + 5
    const lines = wrap(v, serifB, 10, x + w - kx)
    page.drawText(lines[0] ?? '', { x: kx, y, size: 10, font: serifB, color: INK })
    page.drawLine({ start: { x: kx, y: y - 2 }, end: { x: x + w, y: y - 2 }, thickness: 0.3, color: MUTED, dashArray: [1, 1.5] })
  }
  y -= 18
  field('Name', `${p.lastName.toUpperCase()}, ${p.firstName}${p.middleName ? ` ${p.middleName}` : ''}`, M, inner)
  y -= 16
  const col = inner / 4
  field('Age', `${p.ageYears} y ${p.ageMonths} mo`, M, col - 6)
  field('Sex', p.sex === 'female' ? 'F' : 'M', M + col, col * 0.6)
  field('Wt', `${fmt(p.weightKg)} kg`, M + col * 1.7, col * 0.9)
  field('Date', fmtDate(rx.issuedOn), M + col * 2.7, col * 1.3)
  y -= 16
  field('Address', p.address, M, inner)
  y -= 10
  rule()

  // Items
  y -= 30
  text('Rx', M, 26, serifB)
  y -= 8
  rx.items.forEach((it, n) => {
    const head = wrap(`${it.genericName}  ${it.productLabel}`, serifB, 11.5, inner - 16)
    const sig = wrap(`Sig: ${directions(it, opts.data)}`, serif, 10.5, inner - 16)
    const note = it.note.trim() ? wrap(it.note.trim(), serif, 10, inner - 16) : []
    ensure(16 * head.length + 14 + 13 * (sig.length + note.length) + 10)
    y -= 16
    text(`${n + 1}.`, M, 11.5, serifB)
    head.forEach((l, i) => {
      if (i) y -= 14
      text(l, M + 16, 11.5, i ? serif : serifB)
    })
    y -= 14
    text(`Dispense: ${totalWords(it, opts.data)}`, M + 16, 10.5, serif)
    for (const l of sig) {
      y -= 13
      text(l, M + 16, 10.5, serif)
    }
    for (const l of note) {
      y -= 13
      text(l, M + 16, 10, serif, MUTED)
    }
    y -= 6
  })
  if (rx.validUntil) {
    y -= 14
    text(`Antibiotic/anti-infective prescription: valid until ${fmtDate(rx.validUntil)}.`, M, 9.5, sansB)
  }

  // Footer (last page)
  const fy = M + FOOTER - 8
  // Signature block, left
  const sigW = 150
  try {
    const png = await doc.embedPng(d.signaturePng)
    const s = Math.min(sigW / png.width, 54 / png.height)
    page.drawImage(png, { x: M + (sigW - png.width * s) / 2, y: fy - 60, width: png.width * s, height: png.height * s })
  } catch {
    // A signature that cannot be read is left blank rather than failing the whole file.
  }
  y = fy - 64
  page.drawLine({ start: { x: M, y }, end: { x: M + sigW, y }, thickness: 0.8, color: INK })
  const signLines: [string, PDFFont, number][] = [
    [`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, serifB, 10],
    [`PRC Lic. No. ${d.prcLicenseNo}`, serif, 9],
    ...(d.ptrNo ? [[`PTR No. ${d.ptrNo}`, serif, 9] as [string, PDFFont, number]] : []),
    ...(d.s2LicenseNo ? [[`S2 Lic. No. ${d.s2LicenseNo}`, serif, 9] as [string, PDFFont, number]] : []),
  ]
  for (const [s, f, size] of signLines) {
    y -= size + 3
    const t = pdfSafe(s)
    page.drawText(t, { x: M + (sigW - f.widthOfTextAtSize(t, size)) / 2, y, size, font: f, color: INK })
  }

  // QR and verification, right
  const qr = qrMatrix(qrText(rx, opts.logHash ?? null))
  const qrSize = 74
  const cell = qrSize / qr.size
  const qx = W - M - qrSize
  const qy = fy - qrSize
  for (let r = 0; r < qr.size; r++)
    for (let c = 0; c < qr.size; c++)
      if (qr.dark(c, r)) page.drawRectangle({ x: qx + c * cell, y: qy + (qr.size - 1 - r) * cell, width: cell + 0.05, height: cell + 0.05, color: rgb(0, 0, 0) })
  const right = [
    `Rx No. ${rx.serial}`,
    `Verification code ${rx.verificationCode}`,
    ...(opts.logHash ? [`Log ${shortHash(opts.logHash)}`] : []),
    `Pharmacist: call ${d.contact} to verify.`,
  ]
  y = qy - 4
  for (const s of right) {
    y -= 10
    const t = pdfSafe(s)
    page.drawText(t, { x: W - M - sans.widthOfTextAtSize(t, 7.5), y, size: 7.5, font: sans, color: MUTED })
  }

  // Bottom notes
  y = M - 6
  if (opts.voided) {
    const t = pdfSafe(`VOIDED ${new Date(opts.voided.at).toLocaleDateString('en-PH')}: ${opts.voided.reason}`)
    page.drawText(t.slice(0, 110), { x: M, y: y + 10, size: 8, font: sansB, color: rgb(0.76, 0.19, 0.16) })
  }
  if (rx.usedUnverifiedData) page.drawText('Calculated with reference values not yet verified by the prescriber.', { x: M, y, size: 7, font: sans, color: rgb(0.54, 0.29, 0) })
  marks(page)

  return doc.save()
}
