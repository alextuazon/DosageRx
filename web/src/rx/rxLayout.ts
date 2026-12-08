// The prescription layout (A5, points, origin bottom-left as in PDF), drawn on any Surface:
// pdf-lib for the PDF (pdf.ts), a canvas for the photo (rxImage.ts). One layout, so the photo
// and the PDF always say the same thing: watermark, DRAFT/VOID marks, signature, QR, log hash.

import { fmt, type DrugDataFile } from '../engine'
import { shortHash } from './chain'
import { qrMatrix, qrText } from './qr'
import { directions, totalWords } from './rules'
import type { Rx, Void } from './types'

export type FontKey = 'serifB' | 'sans' | 'sansB'
export type RGB = readonly [number, number, number]
export interface SurfaceImage { width: number; height: number; draw: (x: number, y: number, w: number, h: number) => void }

export interface Surface {
  readonly W: number
  readonly H: number
  width(s: string, size: number, font: FontKey): number
  newPage(): void
  text(s: string, x: number, y: number, size: number, font: FontKey, color: RGB, o?: { opacity?: number; rotate?: number }): void
  line(x1: number, y1: number, x2: number, y2: number, thickness: number, color: RGB): void
  rect(x: number, y: number, w: number, h: number, color: RGB): void
  /** Loads a PNG data URL; null if it cannot be read. */
  image(png: string): Promise<SurfaceImage | null>
}

export const A5: [number, number] = [419.53, 595.28]
const M = 34
const INK: RGB = [0.07, 0.07, 0.07]
const MUTED: RGB = [0.38, 0.38, 0.38]
const LINE: RGB = [0.55, 0.55, 0.55]
const WM: RGB = [0.3, 0.3, 0.3]
const BLACK: RGB = [0, 0, 0]

const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ')
/** The standard PDF fonts only cover WinAnsi; anything else becomes "?" instead of failing. */
export const pdfSafe = (s: string) =>
  [...s.normalize('NFC')].map((c) => (c.charCodeAt(0) <= 0xff || WIN_ANSI_EXTRA.has(c) ? (c === '\t' ? ' ' : c) : '?')).join('')

export function wrapBy(text: string, measure: (s: string) => number, width: number): string[] {
  const words = pdfSafe(text).split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    const next = line ? `${line} ${w}` : w
    if (measure(next) <= width || !line) line = next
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

export interface RxDrawOptions { data?: DrugDataFile; voided?: Void | null; logHash?: string | null }

export async function drawRx(s: Surface, rx: Rx, opts: RxDrawOptions = {}): Promise<void> {
  const { W, H } = s
  const inner = W - 2 * M
  const FOOTER = 150
  const d = rx.doctor
  const p = rx.patient
  const wrap = (t: string, font: FontKey, size: number, width: number) => wrapBy(t, (x) => s.width(x, size, font), width)

  // Light diagonal watermark of patient, date and Rx number, under everything: a photocopy or an
  // edited copy is easy to spot, and the text above stays easy to read.
  const wmText = pdfSafe(`${p.lastName.toUpperCase()}, ${p.firstName}  ·  ${fmtDate(rx.issuedOn)}  ·  Rx ${rx.serial}     `)
  const wmLine = wmText.repeat(Math.ceil((W * 2.2) / Math.max(1, s.width(wmText, 8.5, 'sans'))))
  const newPage = () => {
    s.newPage()
    for (let i = -14; i < 14; i++) s.text(wmLine, -W * 0.4, H / 2 + i * 34, 8.5, 'sans', WM, { opacity: 0.07, rotate: 30 })
  }

  newPage()
  let y = H - M

  const text = (t: string, x: number, size: number, font: FontKey, color = INK) => s.text(pdfSafe(t), x, y, size, font, color)
  const center = (t: string, size: number, font: FontKey, color = INK) => {
    const u = pdfSafe(t)
    s.text(u, (W - s.width(u, size, font)) / 2, y, size, font, color)
  }
  const rule = (thick = 0.6, color = INK) => s.line(M, y, W - M, y, thick, color)
  const marks = () => {
    if (opts.voided) s.text('VOID', W / 2 - 120, H / 2 - 70, 120, 'sansB', [0.76, 0.19, 0.16], { opacity: 0.22, rotate: 30 })
    else if (rx.usedUnverifiedData) s.text('DRAFT', W / 2 - 140, H / 2 - 70, 100, 'sansB', [0.64, 0.37, 0], { opacity: 0.12, rotate: 30 })
  }
  const ensure = (need: number) => {
    if (y - need > M + FOOTER) return
    marks()
    newPage()
    y = H - M
    text(`Rx No. ${rx.serial} (continued)`, M, 9, 'sans', MUTED)
    y -= 20
  }

  // Header: doctor and clinic
  y -= 12
  center(`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, 15, 'sansB')
  for (const t of [d.clinicName, d.clinicAddress, `Tel. ${d.contact}`].filter(Boolean)) {
    for (const l of wrap(t, 'sans', 9.5, inner)) {
      y -= 12.5
      center(l, 9.5, 'sans', MUTED)
    }
  }
  y -= 10
  rule(1.2)

  // Patient: label, then the value on a solid line, like a printed pad
  const field = (k: string, v: string, x: number, w: number) => {
    const kt = pdfSafe(k)
    s.text(kt, x, y, 9, 'sans', MUTED)
    const kx = x + s.width(kt, 9, 'sans') + 6
    const lines = wrap(v, 'sansB', 10.5, x + w - kx - 2)
    s.text(lines[0] ?? '', kx + 2, y + 0.5, 10.5, 'sansB', INK)
    s.line(kx, y - 3.5, x + w, y - 3.5, 0.6, LINE)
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
  s.text('R', M, markY - 6, 40, 'serifB', INK)
  s.text('x', M + 19, markY - 16, 24, 'serifB', INK)
  const NX = M + 46
  const TX = NX + 16
  const TW = W - M - TX
  y += 22
  rx.items.forEach((it, n) => {
    const name = pdfSafe(it.genericName)
    const nameW = s.width(name, 11.5, 'sansB')
    const label = pdfSafe(it.productLabel)
    const labelFits = nameW + 8 + s.width(label, 10, 'sans') <= TW
    const labelLines = labelFits ? [] : wrap(label, 'sans', 10, TW)
    const sigK = 'Sig:'
    const sigX = TX + s.width(sigK, 9.5, 'sans') + 5
    const sig = wrap(directions(it, opts.data), 'sans', 10.5, W - M - sigX)
    const dispK = 'Dispense:'
    const note = it.note.trim() ? wrap(it.note.trim(), 'sans', 9.5, TW) : []
    ensure(16 + 13 * labelLines.length + 14 * sig.length + 14 + 12 * note.length + 10)
    y -= 16
    text(`${n + 1}`, NX, 10.5, 'sans', MUTED)
    s.text(name, TX, y, 11.5, 'sansB', INK)
    if (labelFits) s.text(label, TX + nameW + 8, y, 10, 'sans', MUTED)
    for (const l of labelLines) {
      y -= 13
      text(l, TX, 10, 'sans', MUTED)
    }
    sig.forEach((l, i) => {
      y -= 14
      if (!i) text(sigK, TX, 9.5, 'sans', MUTED)
      text(l, sigX, 10.5, 'sans')
    })
    y -= 14
    text(dispK, TX, 9.5, 'sans', MUTED)
    text(totalWords(it, opts.data), TX + s.width(dispK, 9.5, 'sans') + 5, 10.5, 'sans')
    for (const l of note) {
      y -= 12
      text(l, TX, 9.5, 'sans', MUTED)
    }
    y -= 8
  })
  y = Math.min(y, markY - 30)
  if (rx.validUntil) {
    y -= 14
    text(`Antibiotic/anti-infective prescription: valid until ${fmtDate(rx.validUntil)}.`, M, 9, 'sansB')
  }

  // Footer (last page)
  const fy = M + FOOTER - 8
  // Signature block, left. A signature that cannot be read is left blank rather than failing.
  const sigW = 150
  const png = await s.image(d.signaturePng).catch(() => null)
  if (png) {
    const k = Math.min(sigW / png.width, 54 / png.height)
    png.draw(M + (sigW - png.width * k) / 2, fy - 60, png.width * k, png.height * k)
  }
  y = fy - 64
  s.line(M, y, M + sigW, y, 0.8, INK)
  const signLines: [string, FontKey, number][] = [
    [`${d.fullName}${d.credentials ? `, ${d.credentials}` : ''}`, 'sansB', 9.5],
    [`PRC Lic. No. ${d.prcLicenseNo}`, 'sans', 8.5],
    ...(d.ptrNo ? [[`PTR No. ${d.ptrNo}`, 'sans', 8.5] as [string, FontKey, number]] : []),
    ...(d.s2LicenseNo ? [[`S2 Lic. No. ${d.s2LicenseNo}`, 'sans', 8.5] as [string, FontKey, number]] : []),
  ]
  for (const [t, f, size] of signLines) {
    y -= size + 3
    const u = pdfSafe(t)
    s.text(u, M + (sigW - s.width(u, size, f)) / 2, y, size, f, INK)
  }

  // QR and verification, right
  const qr = qrMatrix(qrText(rx, opts.logHash ?? null))
  const qrSize = 74
  const cell = qrSize / qr.size
  const qx = W - M - qrSize
  const qy = fy - qrSize
  for (let r = 0; r < qr.size; r++)
    for (let c = 0; c < qr.size; c++)
      if (qr.dark(c, r)) s.rect(qx + c * cell, qy + (qr.size - 1 - r) * cell, cell + 0.05, cell + 0.05, BLACK)
  const right = [
    `Rx No. ${rx.serial}`,
    `Verification code ${rx.verificationCode}`,
    ...(opts.logHash ? [`Log ${shortHash(opts.logHash)}`] : []),
    `Pharmacist: call ${d.contact} to verify.`,
  ]
  y = qy - 4
  for (const t of right) {
    y -= 10
    const u = pdfSafe(t)
    s.text(u, W - M - s.width(u, 7.5, 'sans'), y, 7.5, 'sans', MUTED)
  }

  // Bottom notes
  y = M - 6
  if (opts.voided) {
    const t = pdfSafe(`VOIDED ${new Date(opts.voided.at).toLocaleDateString('en-PH')}: ${opts.voided.reason}`)
    s.text(t.slice(0, 110), M, y + 10, 8, 'sansB', [0.76, 0.19, 0.16])
  }
  if (rx.usedUnverifiedData) s.text('Calculated with reference values not yet verified by the prescriber.', M, y, 7, 'sans', [0.54, 0.29, 0])
  marks()
}
