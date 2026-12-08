// The prescription as a photo (PNG), for saving to the phone's Photos. Same layout as the PDF
// (rxLayout.ts), drawn on a canvas at 3x A5 points (about 1260 x 1786 px per page). A long
// prescription that runs to a second page becomes one tall image, pages one under the other.

import type { Rx } from './types'
import { A5, drawRx, type FontKey, type RxDrawOptions, type Surface } from './rxLayout'

const SCALE = 3
const PAGE_GAP = 24 // px of grey between pages
const FAMILY: Record<FontKey, string> = {
  serifB: 'bold PX "Times New Roman", Times, serif',
  sans: 'PX Helvetica, Arial, sans-serif',
  sansB: 'bold PX Helvetica, Arial, sans-serif',
}
const font = (f: FontKey, px: number) => FAMILY[f].replace('PX', `${px}px`)
const css = (c: readonly [number, number, number]) => `rgb(${c.map((v) => Math.round(v * 255)).join(',')})`

export const rxImageName = (rx: Rx) => `Rx-${rx.serial}.png`

export async function rxPng(rx: Rx, opts: RxDrawOptions = {}): Promise<Blob> {
  const [W, H] = A5
  const measure = document.createElement('canvas').getContext('2d')
  if (!measure) throw new Error('This browser cannot draw images.')
  type Op = (ctx: CanvasRenderingContext2D) => void
  const pages: Op[][] = []
  const add = (op: Op) => pages[pages.length - 1].push(op)
  const X = (x: number) => x * SCALE
  const Y = (y: number) => (H - y) * SCALE

  const surface: Surface = {
    W,
    H,
    width: (s, size, f) => {
      measure.font = font(f, size * SCALE)
      return measure.measureText(s).width / SCALE
    },
    newPage: () => { pages.push([]) },
    text: (s, x, y, size, f, c, o) => add((ctx) => {
      ctx.save()
      ctx.font = font(f, size * SCALE)
      ctx.fillStyle = css(c)
      ctx.globalAlpha = o?.opacity ?? 1
      ctx.textBaseline = 'alphabetic'
      ctx.translate(X(x), Y(y))
      if (o?.rotate) ctx.rotate((-o.rotate * Math.PI) / 180)
      ctx.fillText(s, 0, 0)
      ctx.restore()
    }),
    line: (x1, y1, x2, y2, thickness, c) => add((ctx) => {
      ctx.beginPath()
      ctx.strokeStyle = css(c)
      ctx.lineWidth = thickness * SCALE
      ctx.moveTo(X(x1), Y(y1))
      ctx.lineTo(X(x2), Y(y2))
      ctx.stroke()
    }),
    rect: (x, y, w, h, c) => add((ctx) => {
      ctx.fillStyle = css(c)
      ctx.fillRect(X(x), Y(y + h), w * SCALE, h * SCALE)
    }),
    image: async (png) => {
      const img = new Image()
      img.src = png
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight, draw: (x, y, w, h) => add((ctx) => ctx.drawImage(img, X(x), Y(y + h), w * SCALE, h * SCALE)) }
    },
  }
  await drawRx(surface, rx, opts)

  const pw = Math.round(W * SCALE), ph = Math.round(H * SCALE)
  const canvas = document.createElement('canvas')
  canvas.width = pw
  canvas.height = pages.length * ph + (pages.length - 1) * PAGE_GAP
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('This browser cannot draw images.')
  ctx.fillStyle = '#e5e5e5'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  pages.forEach((ops, i) => {
    ctx.save()
    ctx.translate(0, i * (ph + PAGE_GAP))
    ctx.beginPath()
    ctx.rect(0, 0, pw, ph)
    ctx.clip()
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, pw, ph)
    for (const op of ops) op(ctx)
    ctx.restore()
  })
  return new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not make the image.'))), 'image/png'))
}
