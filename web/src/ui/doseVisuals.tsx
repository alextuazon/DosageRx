// Small visuals from the clinic desk: an oral syringe filled to the dose, an mL-tick progress
// scale (the app's signature detail), a number that counts to its new value, and a tick that
// draws itself. All of them honour Reduce Motion (they settle at once, opacity only).

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { useEffect } from 'react'
import { EASE } from './common'

/** Oral syringes come in 1, 3, 5 and 10 mL. Larger doses show no syringe. */
export function syringeSize(ml: number): number | null {
  if (!(ml > 0)) return null
  for (const s of [1, 3, 5, 10]) if (ml <= s + 1e-9) return s
  return null
}

/** Horizontal oral syringe: tip on the left, plunger on the right, liquid filled to `ml`. */
export function OralSyringe({ ml }: { ml: number }) {
  const reduce = useReducedMotion()
  const cap = syringeSize(ml)
  if (cap == null) return null
  const X0 = 46 // zero mark (the tip end of the barrel)
  const X1 = 286 // full mark
  const at = (v: number) => X0 + ((X1 - X0) * v) / cap
  const step = cap <= 1 ? 0.1 : cap <= 5 ? 0.2 : 0.5
  const ticks: { x: number; major: boolean; label?: string }[] = []
  for (let i = 0; i <= Math.round(cap / step); i++) {
    const v = Math.round(i * step * 10) / 10
    const major = cap <= 1 ? Math.round(v * 10) % 5 === 0 : Number.isInteger(v)
    ticks.push({ x: at(v), major, label: major ? String(v) : undefined })
  }
  const end = at(ml)
  const t = { duration: reduce ? 0 : 0.6, ease: EASE }
  return (
    <svg className="syringe" viewBox="0 0 340 84" role="img" aria-label={`Oral syringe filled to ${ml} mL of ${cap} mL`}>
      {/* tip */}
      <rect x="18" y="37" width="30" height="10" rx="3" fill="#e4e4e7" />
      {/* barrel */}
      <rect x="44" y="24" width="248" height="36" rx="8" fill="#fff" stroke="#d4d4d8" strokeWidth="1.5" />
      {/* liquid */}
      <motion.rect x={X0} y="26" height="32" rx="6" fill="#cfe0d5" initial={false} animate={{ width: Math.max(0, end - X0) }} transition={t} />
      {/* scale */}
      {ticks.map((k, i) => (
        <g key={i}>
          <line x1={k.x} x2={k.x} y1="24" y2={k.major ? 36 : 31} stroke="#1f4d3b" strokeOpacity={k.major ? 0.7 : 0.35} strokeWidth="1" />
          {k.label && <text x={k.x} y="18" textAnchor="middle" fontSize="10" fill="#737373" fontFamily="inherit">{k.label}</text>}
        </g>
      ))}
      {/* plunger: stopper at the dose mark, rod running out past the edge (pulled back) */}
      <motion.g initial={false} animate={{ x: end - X0 }} transition={t}>
        <rect x={X0 - 2} y="25" width="8" height="34" rx="2" fill="#1f4d3b" />
        <rect x={X0 + 6} y="38" width="400" height="8" rx="3" fill="#e4e4e7" />
      </motion.g>
      {/* flange */}
      <rect x="290" y="16" width="6" height="52" rx="3" fill="#d4d4d8" />
      <text x={X0} y="78" fontSize="10" fill="#737373" fontFamily="inherit">{cap} mL syringe</text>
    </svg>
  )
}

/** The wizard's progress as a strip of mL ticks; the filled part slides to the new step. */
export function TickProgress({ value }: { value: number }) {
  const reduce = useReducedMotion()
  const n = 40
  const v = Math.max(0, Math.min(1, value))
  return (
    <div className="tick-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} aria-label="Progress">
      <svg viewBox={`0 0 ${n * 6} 10`} preserveAspectRatio="none" aria-hidden>
        {Array.from({ length: n + 1 }, (_, i) => (
          <line key={i} x1={i * 6} x2={i * 6} y1={i % 5 === 0 ? 0 : 4} y2="10" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      <motion.div className="tick-progress-fill" initial={false} animate={{ scaleX: v }} transition={{ duration: reduce ? 0 : 0.45, ease: EASE }} />
    </div>
  )
}

/** A number that counts from its last value to the new one (no animation with Reduce Motion). */
export function CountUp({ value, decimals = 1 }: { value: number; decimals?: number }) {
  const reduce = useReducedMotion()
  const mv = useMotionValue(value)
  const text = useTransform(mv, (x) => {
    const f = Math.pow(10, decimals)
    return String(Math.round(x * f) / f)
  })
  useEffect(() => {
    if (reduce) { mv.set(value); return }
    const c = animate(mv, value, { duration: 0.5, ease: EASE })
    return () => c.stop()
  }, [value, reduce, mv])
  return <motion.span className="count-up">{text}</motion.span>
}

/** A tick that draws itself, for "saved" and "issued". */
export function DrawCheck({ size = 18 }: { size?: number }) {
  const reduce = useReducedMotion()
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden className="draw-check">
      <motion.path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: reduce ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduce ? 0 : 0.4, ease: EASE, delay: 0.1 }} />
    </svg>
  )
}
