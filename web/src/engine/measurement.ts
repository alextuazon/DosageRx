// Patient input, BSA, weight-for-age check, rounding and number formatting.
// Port of Measurement.swift. Pure functions: no UI, no storage.

import type { VolumeRounding, VolumeTier, WeightCheckConfig } from './schema'

// MARK: patient

export interface Patient {
  weightKg: number
  /** Total age in whole months. */
  ageMonths: number
  heightCm?: number | null
  /** The "kidney problem" flag. */
  kidneyProblem: boolean
}

export function patient(
  weightKg: number,
  ageMonths: number,
  opts: { heightCm?: number | null; kidneyProblem?: boolean } = {},
): Patient {
  return { weightKg, ageMonths, heightCm: opts.heightCm ?? null, kidneyProblem: opts.kidneyProblem ?? false }
}

/** Age entered as years + months. */
export function patientYM(
  weightKg: number,
  years: number,
  months: number,
  opts: { heightCm?: number | null; kidneyProblem?: boolean } = {},
): Patient {
  return patient(weightKg, years * 12 + months, opts)
}

/** Mosteller body surface area in m²: sqrt(height cm × weight kg / 3600). */
export function mostellerBSA(heightCm: number, weightKg: number): number {
  return Math.sqrt((heightCm * weightKg) / 3600)
}

// MARK: numbers

/** Swift's `.rounded()`: halves round away from zero (Math.round does not, for negatives). */
export function roundHalfAway(x: number): number {
  return x < 0 ? -Math.round(-x) : Math.round(x)
}

// MARK: weight for age

export type WeightStatus =
  | { kind: 'notChecked' }
  | { kind: 'plausible'; expectedKg: number; ratio: number }
  | { kind: 'heavy'; expectedKg: number; ratio: number }
  | { kind: 'implausibleLow'; expectedKg: number; ratio: number }
  | { kind: 'implausibleHigh'; expectedKg: number; ratio: number }

export const WeightCheck = {
  /** Expected weight for age (kg) by the APLS formulas, using whole years as APLS does. */
  aplsExpectedKg(ageMonths: number): number {
    if (ageMonths < 12) return 0.5 * ageMonths + 4
    const years = Math.trunc(ageMonths / 12)
    if (ageMonths < 72) return 2 * years + 8
    return 3 * years + 7
  },

  status(p: Patient, config: WeightCheckConfig | null | undefined): WeightStatus {
    const c = config
    if (!c || p.ageMonths < c.minAgeMonths || p.ageMonths >= c.maxAgeMonths) return { kind: 'notChecked' }
    const expected = WeightCheck.aplsExpectedKg(p.ageMonths)
    const ratio = p.weightKg / expected
    if (ratio < c.implausibleLowRatio) return { kind: 'implausibleLow', expectedKg: expected, ratio }
    if (ratio > c.implausibleHighRatio) return { kind: 'implausibleHigh', expectedKg: expected, ratio }
    if (ratio > c.heavyRatio) return { kind: 'heavy', expectedKg: expected, ratio }
    return { kind: 'plausible', expectedKg: expected, ratio }
  },
}

// MARK: rounding

export const Rounding = {
  /** Removes floating-point noise (e.g. 3.5999999 -> 3.6). Keeps 6 decimals. */
  clean(x: number): number {
    return roundHalfAway(x * 1_000_000) / 1_000_000
  },

  /** Rounds to the nearest multiple of `step`; exact halves round up (0.745 -> 0.75 at 0.01). */
  toNearest(value: number, step: number): number {
    const steps = roundHalfAway(Rounding.clean(value / step))
    return Rounding.clean(steps * step)
  },

  /** The step for a raw volume: first tier whose upper bound contains it. */
  volumeStep(ml: number, tiers: VolumeTier[]): number | null {
    const v = Rounding.clean(ml)
    for (const t of tiers) {
      if (t.maxMl == null) return t.stepMl
      if (t.maxInclusive ? v <= t.maxMl : v < t.maxMl) return t.stepMl
    }
    return null
  },

  /** Rounds a raw volume using the profile's tiers. */
  roundVolume(ml: number, profile: VolumeRounding): { ml: number; step: number } | null {
    const step = Rounding.volumeStep(ml, profile.tiers)
    if (step == null) return null
    return { ml: Rounding.toNearest(ml, step), step }
  },
}

// MARK: formatting

/** Plain number for formulas and labels: up to 2 decimals, no trailing zeros, "." separator. */
export function fmt(x: number): string {
  if (!Number.isFinite(x)) return String(x)
  const r = roundHalfAway(x * 100) / 100
  if (r === Math.trunc(r) && Math.abs(r) < 1e15) return String(Math.trunc(r) === 0 ? 0 : Math.trunc(r))
  let s = r.toFixed(2)
  while (s.endsWith('0')) s = s.slice(0, -1)
  return s
}
