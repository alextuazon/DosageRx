// Small PDF checks for downloaded files: page count/size/title via pdf-lib, and the vertical
// position of every text run (from the page content streams) to catch text drawn off the page.
import { inflateSync } from 'node:zlib'
import { PDFDocument, PDFName, PDFRawStream, PDFArray, type PDFPage } from 'pdf-lib'

function contentBytes(page: PDFPage): Buffer {
  const c = page.node.get(PDFName.of('Contents'))
  const refs = c instanceof PDFArray ? c.asArray() : [c]
  const parts = refs.map((r) => {
    const s = page.doc.context.lookup(r)
    if (!(s instanceof PDFRawStream)) return Buffer.alloc(0)
    const raw = Buffer.from(s.getContents())
    return s.dict.get(PDFName.of('Filter')) ? inflateSync(raw) : raw
  })
  return Buffer.concat(parts)
}

/** y of each upright text run, from "a b c d x y Tm" (pdf-lib positions every run with Tm).
 *  Rotated runs (the DRAFT/VOID marks and the diagonal watermark, b != 0) are skipped: they run
 *  across the page edges on purpose. */
export function textYs(page: PDFPage): number[] {
  const ops = contentBytes(page).toString('latin1')
  return [...ops.matchAll(/(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm/g)]
    .filter((m) => Number(m[2]) === 0 && Number(m[3]) === 0)
    .map((m) => Number(m[6]))
}

export async function loadPdf(path: string) {
  const { readFile } = await import('node:fs/promises')
  return PDFDocument.load(await readFile(path))
}
