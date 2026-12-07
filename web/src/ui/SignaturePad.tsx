import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import './SignaturePad.css'

type Point = { x: number; y: number }

const INK = '#0f2a2e'
const LINE_WIDTH = 2.5
const EXPORT_PAD = 8

function drawStroke(ctx: CanvasRenderingContext2D, pts: Point[]) {
  if (pts.length === 0) return
  ctx.strokeStyle = INK
  ctx.fillStyle = INK
  ctx.lineWidth = LINE_WIDTH
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  if (pts.length < 3) {
    const a = pts[0]
    const b = pts[pts.length - 1]
    if (pts.length === 1 || (a.x === b.x && a.y === b.y)) {
      ctx.beginPath()
      ctx.arc(a.x, a.y, LINE_WIDTH / 2, 0, Math.PI * 2)
      ctx.fill()
      return
    }
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
    return
  }
  ctx.beginPath()
  ctx.moveTo(pts[0].x, pts[0].y)
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2
    const my = (pts[i].y + pts[i + 1].y) / 2
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
  }
  const last = pts[pts.length - 1]
  ctx.lineTo(last.x, last.y)
  ctx.stroke()
}

function exportPng(strokes: Point[][], dpr: number): string | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const s of strokes) {
    for (const p of s) {
      if (p.x < minX) minX = p.x
      if (p.y < minY) minY = p.y
      if (p.x > maxX) maxX = p.x
      if (p.y > maxY) maxY = p.y
    }
  }
  if (!Number.isFinite(minX)) return null
  const pad = EXPORT_PAD + LINE_WIDTH / 2
  const x0 = minX - pad
  const y0 = minY - pad
  const w = Math.max(1, Math.ceil(maxX - minX + pad * 2))
  const h = Math.max(1, Math.ceil(maxY - minY + pad * 2))
  const out = document.createElement('canvas')
  out.width = Math.ceil(w * dpr)
  out.height = Math.ceil(h * dpr)
  const ctx = out.getContext('2d')
  if (!ctx) return null
  ctx.scale(dpr, dpr)
  ctx.translate(-x0, -y0)
  for (const s of strokes) drawStroke(ctx, s)
  return out.toDataURL('image/png')
}

export function SignaturePad({
  value,
  onChange,
}: {
  value: string | null
  onChange: (pngDataUrl: string | null) => void
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const strokesRef = useRef<Point[][]>([])
  const currentRef = useRef<Point[] | null>(null)
  const pointerIdRef = useRef<number | null>(null)
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 })
  const [hasInk, setHasInk] = useState(false)
  const [redrawing, setRedrawing] = useState(false)

  const paint = useCallback(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { w, h, dpr } = sizeRef.current
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)
    for (const s of strokesRef.current) drawStroke(ctx, s)
  }, [])

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1
      sizeRef.current = { w: rect.width, h: rect.height, dpr }
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      paint()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrap)
    return () => ro.disconnect()
  }, [paint])

  const toPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (pointerIdRef.current !== null) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    pointerIdRef.current = e.pointerId
    e.currentTarget.setPointerCapture(e.pointerId)
    const stroke = [toPoint(e)]
    currentRef.current = stroke
    strokesRef.current.push(stroke)
    setHasInk(true)
    paint()
  }

  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const stroke = currentRef.current
    if (!stroke || e.pointerId !== pointerIdRef.current) return
    const native = e.nativeEvent
    const events =
      typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : []
    for (const ev of events.length > 0 ? events : [native]) stroke.push(toPoint(ev))
    paint()
  }

  const finish = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.pointerId !== pointerIdRef.current) return
    pointerIdRef.current = null
    currentRef.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId)
    }
    paint()
    onChange(exportPng(strokesRef.current, sizeRef.current.dpr))
  }

  const clear = () => {
    strokesRef.current = []
    currentRef.current = null
    pointerIdRef.current = null
    setHasInk(false)
    setRedrawing(true)
    paint()
    onChange(null)
  }

  const showImage = !hasInk && !redrawing && !!value && value.startsWith('data:image')

  return (
    <div className="sigpad">
      <div className="sigpad-area" ref={wrapRef}>
        <canvas
          ref={canvasRef}
          className="sigpad-canvas"
          role="img"
          aria-label="Signature pad"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={finish}
          onPointerCancel={finish}
        />
        <div className="sigpad-baseline" aria-hidden="true" />
        {!hasInk && !showImage && (
          <div className="sigpad-placeholder" aria-hidden="true">
            Sign here
          </div>
        )}
        {showImage && <img className="sigpad-image" src={value} alt="Saved signature" />}
      </div>
      <div className="sigpad-actions">
        {showImage && (
          <button type="button" className="text-btn" onClick={clear}>
            Redraw
          </button>
        )}
        {hasInk && (
          <button type="button" className="text-btn" onClick={clear}>
            Clear
          </button>
        )}
      </div>
    </div>
  )
}
