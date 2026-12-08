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
const MUTED = rgb(0.38, 0.38, 0.38)
const LINE = rgb(0.55, 0.55, 0.55)
const WM = rgb(0.3, 0.3, 0.3)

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
  const serifB = await doc.embedFont(StandardFonts.TimesRomanBold)
  const sans = await doc.embedFont(StandardFonts.Helvetica)
  const sansB = await doc.embedFont(StandardFonts.HelveticaBold)
  const [W, H] = A5
  const inner = W - 2 * M
  const FOOTER = 150
  const d = rx.doctor
  const p = rx.patient

  // Light diagonal watermark of patient, date and Rx number, under everything: a photocopy or an
  // edited copy is easy to spot, and the text above stays easy to read.
  const wmText = pdfSafe(`${p.lastName.toUpperCase()}, ${p.firstName}  ·  ${fmtDate(rx.issuedOn)}  ·  Rx ${rx.serial}     `)
  const wmLine = wmText.repeat(Math.ceil((W * 2.2) / Math.max(1, sans.widthOfTextAtSize(wmText, 8.5))))
  const watermark = (pg: PDFPage) => {
    for (let i = -14; i < 14; i++)
      pg.drawText(wmLine, { x: -W * 0.4, y: H / 2 + i * 34, size: 8.5, font: sans, color: WM, opacity: 0.07, rotate: degrees(30) })
  }
  const newPage = () => {
    const pg = doc.addPage(A5)
    watermark(pg)
    return pg
  }

  let page: PDFPage = newPage()
  let y = H - M

  const text = (s: string, x: number, size: number, font: PDFFont, color = INK) => page.drawText(pdfSafe(s), { x, y, size, font, color })
  const center = (s: string, size: number, font: PDFFont, color = INK) => {
    const t = pdfSafe(s)
    page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color })
  }
  const rule = (thick = 0.6, color = INK) => page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: thick, color })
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
    page = newPage()
    y = H - M
    text(`Rx No. ${rx.serial} (continued)`, M, 9, sans, MUTED)
    y -= 20
  }

  // Header: doctor and clinic
  y -= 12
  center(`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, 15, sansB)
  for (const s of [d.clinicName, d.clinicAddress, `Tel. ${d.contact}`].filter(Boolean)) {
    for (const l of wrap(s, sans, 9.5, inner)) {
      y -= 12.5
      center(l, 9.5, sans, MUTED)
    }
  }
  y -= 10
  rule(1.2)

  // Patient: label, then the value on a solid line, like a printed pad
  const field = (k: string, v: string, x: number, w: number) => {
    const kt = pdfSafe(k)
    page.drawText(kt, { x, y, size: 9, font: sans, color: MUTED })
    const kx = x + sans.widthOfTextAtSize(kt, 9) + 6
    const lines = wrap(v, sansB, 10.5, x + w - kx - 2)
    page.drawText(lines[0] ?? '', { x: kx + 2, y: y + 0.5, size: 10.5, font: sansB, color: INK })
    page.drawLine({ start: { x: kx, y: y - 3.5 }, end: { x: x + w, y: y - 3.5 }, thickness: 0.6, color: LINE })
  }
  const leftW = inner * 0.62
  const gap = 14
  const rightX = M + leftW + gap
  const rightW = inner - leftW - gap
  y -= 24
  field('Name', `${p.lastName.toUpperCase()}, ${p.firstName}${p.middleName ? ` ${p.middleName}` : ''}`, M, leftW)
  field('Date', fmtDate(rx.issuedOn), rightX, rightW)
  y -= 22
  field('Address', p.address, M, leftW)
  field('Age', `${p.ageYears} y ${p.ageMonths} mo`, rightX, rightW)
  y -= 22
  field('Sex', p.sex === 'female' ? 'Female' : 'Male', M, leftW * 0.42)
  field('Weight', `${fmt(p.weightKg)} kg`, M + leftW * 0.42 + gap, leftW * 0.58 - gap)

  // The Rx mark, large on the left; medicines numbered beside it
  y -= 40
  const markY = y
  page.drawText('R', { x: M, y: markY - 6, size: 40, font: serifB, color: INK })
  page.drawText('x', { x: M + 19, y: markY - 16, size: 24, font: serifB, color: INK })
  const NX = M + 46
  const TX = NX + 16
  const TW = W - M - TX
  y += 22
  rx.items.forEach((it, n) => {
    const name = pdfSafe(it.genericName)
    const nameW = sansB.widthOfTextAtSize(name, 11.5)
    const label = pdfSafe(it.productLabel)
    const labelFits = nameW + 8 + sans.widthOfTextAtSize(label, 10) <= TW
    const labelLines = labelFits ? [] : wrap(label, sans, 10, TW)
    const sigK = 'Sig:'
    const sigX = TX + sans.widthOfTextAtSize(sigK, 9.5) + 5
    const sig = wrap(directions(it, opts.data), sans, 10.5, W - M - sigX)
    const dispK = 'Dispense:'
    const note = it.note.trim() ? wrap(it.note.trim(), sans, 9.5, TW) : []
    ensure(16 + 13 * labelLines.length + 14 * sig.length + 14 + 12 * note.length + 10)
    y -= 16
    text(`${n + 1}`, NX, 10.5, sans, MUTED)
    page.drawText(name, { x: TX, y, size: 11.5, font: sansB, color: INK })
    if (labelFits) page.drawText(label, { x: TX + nameW + 8, y, size: 10, font: sans, color: MUTED })
    for (const l of labelLines) {
      y -= 13
      text(l, TX, 10, sans, MUTED)
    }
    sig.forEach((l, i) => {
      y -= 14
      if (!i) text(sigK, TX, 9.5, sans, MUTED)
      text(l, sigX, 10.5, sans)
    })
    y -= 14
    text(dispK, TX, 9.5, sans, MUTED)
    text(totalWords(it, opts.data), TX + sans.widthOfTextAtSize(dispK, 9.5) + 5, 10.5, sans)
    for (const l of note) {
      y -= 12
      text(l, TX, 9.5, sans, MUTED)
    }
    y -= 8
  })
  y = Math.min(y, markY - 30)
  if (rx.validUntil) {
    y -= 14
    text(`Antibiotic/anti-infective prescription: valid until ${fmtDate(rx.validUntil)}.`, M, 9, sansB)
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
    [`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, sansB, 9.5],
    [`PRC Lic. No. ${d.prcLicenseNo}`, sans, 8.5],
    ...(d.ptrNo ? [[`PTR No. ${d.ptrNo}`, sans, 8.5] as [string, PDFFont, number]] : []),
    ...(d.s2LicenseNo ? [[`S2 Lic. No. ${d.s2LicenseNo}`, sans, 8.5] as [string, PDFFont, number]] : []),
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
