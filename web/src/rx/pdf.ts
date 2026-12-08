// The prescription as a PDF (A5), drawn directly from the frozen record with pdf-lib.
// Everything is bundled: no network. The layout lives in rxLayout.ts and is shared with the
// photo (rxImage.ts), so a shared file says the same as the screen.

import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib'
import type { Rx } from './types'
import { A5, drawRx, wrapBy, type FontKey, type RxDrawOptions, type Surface } from './rxLayout'

export { fmtDate, pdfSafe } from './rxLayout'

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  return wrapBy(text, (s) => font.widthOfTextAtSize(s, size), width)
}

export const pdfFileName = (rx: Rx) => `Rx-${rx.serial}.pdf`

export async function rxPdf(rx: Rx, opts: RxDrawOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle(`Prescription ${rx.serial}`)
  doc.setCreator('DosageRx')
  doc.setProducer('DosageRx')
  // No patient name in the metadata: the file name and properties stay generic.
  const fonts: Record<FontKey, PDFFont> = {
    serifB: await doc.embedFont(StandardFonts.TimesRomanBold),
    sans: await doc.embedFont(StandardFonts.Helvetica),
    sansB: await doc.embedFont(StandardFonts.HelveticaBold),
  }
  const [W, H] = A5
  let page: PDFPage | null = null
  const pg = () => page as PDFPage
  const surface: Surface = {
    W,
    H,
    width: (s, size, font) => fonts[font].widthOfTextAtSize(s, size),
    newPage: () => { page = doc.addPage(A5) },
    text: (s, x, y, size, font, c, o) =>
      pg().drawText(s, { x, y, size, font: fonts[font], color: rgb(...c), opacity: o?.opacity, rotate: o?.rotate ? degrees(o.rotate) : undefined }),
    line: (x1, y1, x2, y2, thickness, c) => pg().drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness, color: rgb(...c) }),
    rect: (x, y, width, height, c) => pg().drawRectangle({ x, y, width, height, color: rgb(...c) }),
    image: async (png) => {
      const img = await doc.embedPng(png)
      const target = pg()
      return { width: img.width, height: img.height, draw: (x, y, width, height) => target.drawImage(img, { x, y, width, height }) }
    },
  }
  await drawRx(surface, rx, opts)
  return doc.save()
}
