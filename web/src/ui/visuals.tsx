// Animated pictures: syringe, tablets, the dose number, check boxes, logo.
// Safety limits (advisor): the dose number never counts through other values (it crossfades
// and always renders the final digits); the plunger never overshoots (no spring on it).
// Transform and opacity only. MotionConfig reducedMotion="user" drops the movement for
// people who ask for reduced motion; opacity fades stay.

import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { fmt } from '../engine'

const EASE_OUT = [0.22, 1, 0.36, 1] as const

// ---------- Dose number ----------

export function DoseNumber({ text, id }: { text: string; id?: string }) {
  return (
    <span className="dose-number" id={id} aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={text}
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -14 }}
          transition={{ duration: 0.22, ease: EASE_OUT }}
        >
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}

// ---------- Syringe ----------

const SYRINGE_SIZES = [1, 3, 5, 10, 20]
const NICE = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5]
const MAJOR: Record<number, number> = { 1: 0.2, 3: 0.5, 5: 1, 10: 2, 20: 5 }

/** Barrel geometry (SVG units). Liquid fills from the tip (right) back to the stopper. */
const TIP_X = 380
const BARREL_LEN = 230
const BARREL_Y = 30
const BARREL_H = 36

function syringeSize(ml: number): number {
  return SYRINGE_SIZES.find((s) => ml <= s + 1e-9) ?? 20
}

export function Syringe({ ml, stepMl }: { ml: number; stepMl: number }) {
  const cap = syringeSize(ml)
  const over = ml > 20 + 1e-9
  const fill = Math.min(ml / cap, 1)
  const tick = NICE.find((n) => n >= Math.max(stepMl, cap / 40) - 1e-9) ?? 1
  const major = MAJOR[cap]
  const ticks: { x: number; v: number; isMajor: boolean }[] = []
  for (let i = 0; i * tick <= cap + 1e-9; i++) {
    const v = Math.round(i * tick * 1000) / 1000
    const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6
    ticks.push({ x: TIP_X - (v / cap) * BARREL_LEN, v, isMajor })
  }
  const liquid = over ? 'var(--danger)' : 'var(--accent)'

  return (
    <div className="visual" role="img" aria-label={`${fmt(ml)} millilitres drawn up in a ${cap} millilitre syringe`}>
      <svg viewBox="-100 0 520 96" aria-hidden="true">
        {/* plunger: rod, thumb press and rubber stopper move together */}
        <motion.g initial={false} animate={{ x: -fill * BARREL_LEN }} transition={{ duration: 0.7, ease: EASE_OUT }}>
          <rect x={TIP_X - 246} y={45} width={244} height={6} rx={3} fill="#c5d3d1" />
          <rect x={TIP_X - 252} y={30} width={8} height={36} rx={3} fill="#9fb3b0" />
          <rect x={TIP_X - 8} y={BARREL_Y + 2} width={8} height={BARREL_H - 4} rx={2} fill="#2f4a4e" />
        </motion.g>
        {/* liquid */}
        <motion.rect
          x={TIP_X - BARREL_LEN}
          y={BARREL_Y + 2}
          width={BARREL_LEN}
          height={BARREL_H - 4}
          fill={liquid}
          fillOpacity={0.28}
          style={{ originX: 1, transformBox: 'fill-box' }}
          initial={false}
          animate={{ scaleX: fill }}
          transition={{ duration: 0.7, ease: EASE_OUT }}
        />
        {/* barrel, flange, hub, nozzle */}
        <rect x={TIP_X - BARREL_LEN} y={BARREL_Y} width={BARREL_LEN} height={BARREL_H} rx={6} fill="none" stroke="#8aa19e" strokeWidth={2} />
        <rect x={TIP_X - BARREL_LEN - 8} y={BARREL_Y - 10} width={6} height={BARREL_H + 20} rx={3} fill="#8aa19e" />
        <path d={`M${TIP_X} 40 h14 a3 3 0 0 1 3 3 v10 a3 3 0 0 1 -3 3 h-14 z`} fill="#8aa19e" />
        <rect x={TIP_X + 17} y={45} width={18} height={6} rx={2} fill="#8aa19e" />
        {/* scale: ticks at the rounding step, labels at major marks */}
        <AnimatePresence initial={false}>
          <motion.g key={`${cap}-${tick}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
            {ticks.map((t) => (
              <g key={t.v}>
                <line x1={t.x} x2={t.x} y1={BARREL_Y} y2={BARREL_Y + (t.isMajor ? 12 : 6)} stroke="#5b7276" strokeWidth={t.isMajor ? 1.5 : 1} />
                {t.isMajor && (
                  <text x={t.x} y={BARREL_Y - 7} textAnchor="middle" fontSize={15} fontWeight={600} fill="#5b7276" fontFamily="inherit">
                    {fmt(t.v)}
                  </text>
                )}
              </g>
            ))}
          </motion.g>
        </AnimatePresence>
      </svg>
      <div className={over ? 'caption over' : 'caption'}>
        {over ? `${fmt(ml)} mL is more than the largest (20 mL) syringe` : `Shown in a ${cap} mL oral syringe`}
      </div>
    </div>
  )
}

// ---------- Tablets ----------

export function Tablets({ count, capsule, scored }: { count: number; capsule: boolean; scored: boolean }) {
  const whole = Math.floor(count + 1e-9)
  const half = count - whole > 0.25
  const shown = Math.min(whole, 6)
  const items: ('whole' | 'half')[] = [...Array<'whole'>(shown).fill('whole'), ...(half && whole <= 6 ? ['half' as const] : [])]
  const label = `${fmt(count)} ${capsule ? 'capsule' : 'tablet'}${count === 1 ? '' : 's'}`
  return (
    <div className="visual" role="img" aria-label={label}>
      <svg viewBox={`0 0 ${Math.max(items.length, 1) * 56} 56`} style={{ maxHeight: 64 }} aria-hidden="true">
        {items.map((kind, i) => (
          <motion.g
            key={`${count}-${i}`}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: 'spring', stiffness: 420, damping: 22, delay: i * 0.06 }}
            style={{ originX: 0.5, originY: 0.5, transformBox: 'fill-box' }}
          >
            {capsule ? <Capsule x={i * 56 + 28} half={kind === 'half'} /> : <Tablet x={i * 56 + 28} half={kind === 'half'} scored={scored} />}
          </motion.g>
        ))}
      </svg>
      {whole > 6 && <div className="caption">{label}</div>}
    </div>
  )
}

function Tablet({ x, half, scored }: { x: number; half: boolean; scored: boolean }) {
  if (half) return <path d={`M${x} 8 a20 20 0 0 0 0 40 z`} fill="#fff" stroke="#8aa19e" strokeWidth={2} />
  return (
    <g>
      <circle cx={x} cy={28} r={20} fill="#fff" stroke="#8aa19e" strokeWidth={2} />
      {scored && <line x1={x} x2={x} y1={12} y2={44} stroke="#c5d3d1" strokeWidth={2} />}
    </g>
  )
}

function Capsule({ x, half }: { x: number; half: boolean }) {
  return (
    <g transform={`rotate(-30 ${x} 28)`}>
      <rect x={x - 10} y={8} width={20} height={half ? 20 : 40} rx={10} fill="var(--accent)" fillOpacity={0.85} />
      {!half && <rect x={x - 10} y={28} width={20} height={20} rx={10} fill="#fff" stroke="#8aa19e" strokeWidth={1.5} />}
    </g>
  )
}

// ---------- Check box with a drawn tick ----------

export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <svg className="check" viewBox="0 0 24 24" aria-hidden="true">
      <motion.rect
        x={1.5} y={1.5} width={21} height={21} rx={6}
        initial={false}
        animate={{ fill: checked ? '#1d7f47' : '#ffffff', stroke: checked ? '#1d7f47' : '#a35f00' }}
        strokeWidth={2}
        transition={{ duration: 0.18 }}
      />
      <motion.path
        d="M6.5 12.5l3.5 3.5 7.5-8"
        fill="none" stroke="#fff" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
        initial={false}
        animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
        transition={{ duration: 0.25, ease: EASE_OUT }}
      />
    </svg>
  )
}

/** Seal with a tick that draws itself; used when the dose is confirmed. */
export function Seal() {
  return (
    <svg viewBox="0 0 24 24" width={22} height={22} aria-hidden="true">
      <motion.circle cx={12} cy={12} r={10} fill="none" stroke="#fff" strokeWidth={2}
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.35, ease: EASE_OUT }} />
      <motion.path d="M7.5 12.5l3 3 6-6.5" fill="none" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"
        initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3, delay: 0.25, ease: EASE_OUT }} />
    </svg>
  )
}

// ---------- Logo (draws on at launch) ----------

export function Logo() {
  const reduce = useReducedMotion()
  const strokes = ['M22 42 40 24', 'M36 20l8 8', 'M44 16l4 4', 'M27 31l6 6', 'M18 46l-4 4', 'M19 37l8 8']
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect width={64} height={64} rx={14} fill="var(--accent)" />
      {strokes.map((d, i) => (
        <motion.path key={d} d={d} fill="none" stroke="#fff" strokeWidth={4.5} strokeLinecap="round"
          initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduce ? 0 : 0.45, delay: reduce ? 0 : 0.1 + i * 0.07, ease: EASE_OUT }} />
      ))}
    </svg>
  )
}
