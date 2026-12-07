// QR code for a printed prescription. Text only: no URL (there is no server to check against)
// and no patient data. A pharmacist can scan it and read the Rx number and verification code
// back to the clinic, whose number is printed.

import QRCode from 'qrcode'
import { shortHash } from './chain'
import type { Rx } from './types'

export function qrText(rx: Rx, logHash: string | null): string {
  return [
    'DOSAGERX PRESCRIPTION',
    `Rx No: ${rx.serial}`,
    `Code: ${rx.verificationCode}`,
    `Issued: ${rx.issuedOn}`,
    rx.validUntil ? `Valid until: ${rx.validUntil}` : null,
    `Verify: call ${rx.doctor.contact}`,
    logHash ? `Log: ${shortHash(logHash)}` : null,
  ]
    .filter((x) => x != null)
    .join('\n')
}

export interface QrMatrix {
  size: number
  /** true = dark module, row-major. */
  dark: (x: number, y: number) => boolean
}

export function qrMatrix(text: string): QrMatrix {
  const q = QRCode.create(text, { errorCorrectionLevel: 'M' })
  const { size, data } = q.modules
  return { size, dark: (x, y) => data[y * size + x] === 1 }
}

/** SVG path with one square per dark module, inside a 4-module quiet zone. */
export function qrSvg(m: QrMatrix): string {
  const n = m.size + 8
  let d = ''
  for (let y = 0; y < m.size; y++) for (let x = 0; x < m.size; x++) if (m.dark(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`
}

export const qrDataUrl = (m: QrMatrix) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(m))}`

/** RGBA pixels (scale px per module, 4-module quiet zone), for tests and decoders. */
export function qrPixels(m: QrMatrix, scale = 4): { width: number; height: number; data: Uint8ClampedArray } {
  const n = (m.size + 8) * scale
  const data = new Uint8ClampedArray(n * n * 4).fill(255)
  for (let y = 0; y < m.size; y++)
    for (let x = 0; x < m.size; x++) {
      if (!m.dark(x, y)) continue
      for (let dy = 0; dy < scale; dy++)
        for (let dx = 0; dx < scale; dx++) {
          const i = (((y + 4) * scale + dy) * n + (x + 4) * scale + dx) * 4
          data[i] = data[i + 1] = data[i + 2] = 0
        }
    }
  return { width: n, height: n, data }
}
