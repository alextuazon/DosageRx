// The dose engine. Pure functions: no UI, no storage. Port of DoseCalculator.swift; keep the
// two in step line by line (same order of operations, so floating-point results match).
//
// It only calculates the dose of the drug, indication and product the doctor chose.
// It never suggests which drug to give.
//
// Order of operations:
//   1. check inputs and that drug / rule / product / rounding belong together
//   2. hard blocks (below minimum age or weight), warnings (age, weight, kidney)
//   3. frequency and the doctor's chosen mg/kg (must be inside the rule's range)
//   4. raw mg per dose (mg/kg/dose, mg/kg/day ÷ doses, age band, BSA, or doctor-entered)
//   5. caps: max per dose, adult max, max per day, max mg/kg/day; the lowest wins
//   6. co-amoxiclav: clavulanate limit using the product ratio (refuse + name ratios that fit)
//   7. convert to mL or tablets, round, then RE-CHECK the explicit caps and the clavulanate
//      limit on the delivered mg and step down one graduation while any is exceeded.
//      Going over the rule's own mg/kg maximum by rounding only warns (user decision).
//
// Manual dose: when the engine cannot calculate (no age band, cannot measure), the doctor
// may enter mg per dose. Hard blocks still apply; exceeding an explicit cap warns;
// exceeding the clavulanate limit is refused.

import { fmt, mostellerBSA, Rounding, WeightCheck, type Patient, roundHalfAway } from './measurement'
import {
  clavulanateRatio,
  mgPerMl,
  type DoseRule,
  type Drug,
  type FrequencyOption,
  type Product,
  type ProductForm,
  type Reference,
  type RoundingProfile,
  type ValueRange,
  type WeightCheckConfig,
} from './schema'
import { isVerified } from './verification'

// MARK: request and result types

export interface DoseRequest {
  patient: Patient
  drug: Drug
  rule: DoseRule
  product: Product
  rounding: RoundingProfile
  /** The doctor's pick: mg/kg/dose, mg/kg/day or mg/m². null only for single-value ranges or age bands. */
  chosenValue?: number | null
  /** null only when the rule has exactly one frequency option. */
  frequency?: FrequencyOption | null
  /** Other products of the same drug, for co-amoxiclav ratios and strength mix-up checks. */
  siblingProducts?: Product[]
  weightCheck?: WeightCheckConfig | null
}

export const ISSUE_CODES = [
  // blocks
  'invalidInput', 'mismatchedData', 'belowMinAge', 'belowMinWeight', 'noAgeBand', 'heightRequired',
  'valueNotChosen', 'valueOutOfRange', 'frequencyNotChosen', 'frequencyNotInRule',
  'clavulanateLimitExceeded', 'cannotMeasure',
  // warnings (each must be acknowledged with a tap)
  'cappedAtMax', 'aboveMaxAge', 'aboveMaxWeight', 'ageWarning', 'kidneyRenallyCleared', 'kidneyUnknown',
  'weightImplausible', 'weightHeavy', 'roundingChangedDose', 'roundedBelowRange', 'unverifiedData',
  'noAbsoluteMaximum', 'strengthMixupRisk', 'aboveRuleMaximum', 'manualDose', 'manualAboveCap',
] as const
export type IssueCode = (typeof ISSUE_CODES)[number]

export interface DoseIssue {
  code: IssueCode
  message: string
}
const issue = (code: IssueCode, message: string): DoseIssue => ({ code, message })

/** Blocks the doctor may get past by entering a dose manually. */
export const MANUAL_ALLOWED_BLOCKS: ReadonlySet<IssueCode> = new Set<IssueCode>(['noAgeBand', 'cannotMeasure'])

export type Quantity =
  /** Liquid: raw calculated volume, rounded volume and the graduation used. */
  | { kind: 'volume'; rawMl: number; ml: number; stepMl: number }
  /** Tablets/capsules: raw count, rounded count and the step used (0.5 = halves). */
  | { kind: 'units'; raw: number; count: number; step: number }

export const quantityAmount = (q: Quantity): number => (q.kind === 'volume' ? q.ml : q.count)

export interface DoseResult {
  ruleId: string
  productId: string
  productLabel: string
  /** What the mg measure, e.g. "amoxicillin" or "elemental zinc". */
  strengthBasis: string
  /** True if the doctor entered the mg per dose instead of the rule calculating it. */
  isManual: boolean
  /** mg per dose before any cap. */
  uncappedMgPerDose: number
  /** mg per dose after caps, before rounding. */
  targetMgPerDose: number
  /** mg per dose the rounded quantity actually delivers. This is the dose. */
  deliveredMgPerDose: number
  deliveredMgPerDay: number
  /** Co-amoxiclav only: clavulanic acid delivered per day. */
  deliveredClavulanateMgPerDay: number | null
  /** Co-amoxiclav only: clavulanic acid limit per day for this patient. */
  clavulanateLimitMgPerDay: number | null
  /** Co-amoxiclav only: mg clavulanic acid per mL or per tablet. */
  clavulanateMgPerQuantityUnit: number | null
  dosesPerDay: number
  frequencyLabel: string
  intervalHours: ValueRange
  durationDays: ValueRange | null
  quantity: Quantity
  /** Lowest explicit cap (max per dose / per day / adult / mg/kg/day), as mg per dose. Infinity if none. */
  ceilingMgPerDose: number
  /** The rule's own maximum as mg per dose (top of its mg/kg range, or the age-band dose). null for manual. */
  ruleMaximumMgPerDose: number | null
  /** mg delivered per mL (liquids) or per tablet/capsule. */
  mgPerQuantityUnit: number
  /** Human-readable steps with the numbers plugged in. */
  formula: string[]
  reference: Reference
  warnings: DoseIssue[]
  /** True only if the drug, rule, product and rounding profile are all physician-verified. */
  dataVerified: boolean
}

export type DoseOutcome =
  | { kind: 'calculated'; result: DoseResult }
  | { kind: 'blocked'; blocks: DoseIssue[]; warnings: DoseIssue[] }

export const outcomeResult = (o: DoseOutcome): DoseResult | null => (o.kind === 'calculated' ? o.result : null)
export const outcomeBlocks = (o: DoseOutcome): DoseIssue[] => (o.kind === 'blocked' ? o.blocks : [])
export const outcomeWarnings = (o: DoseOutcome): DoseIssue[] => (o.kind === 'calculated' ? o.result.warnings : o.warnings)
/** True if every block is one the doctor may get past with a manual dose. */
export function manualDoseAllowed(o: DoseOutcome): boolean {
  const codes = outcomeBlocks(o).map((b) => b.code)
  return codes.length > 0 && codes.every((c) => MANUAL_ALLOWED_BLOCKS.has(c))
}

/** Value equality for frequency options (Swift compares by value; JS `includes` by reference). */
export function sameFrequency(a: FrequencyOption, b: FrequencyOption): boolean {
  return (
    a.label === b.label &&
    a.dosesPerDay === b.dosesPerDay &&
    a.intervalHours.min === b.intervalHours.min &&
    a.intervalHours.max === b.intervalHours.max
  )
}

// MARK: engine

/** Tolerance for comparing mg (floating-point noise only, far below any measurable amount). */
export const EPS = 1e-6

/** Calculate the dose from the rule. */
export function calculate(req: DoseRequest): DoseOutcome {
  return run(req, null)
}

/** Doctor-entered mg per dose, for when the rule cannot calculate. Same checks, labelled manual. */
export function manual(req: DoseRequest, mgPerDose: number): DoseOutcome {
  return run(req, mgPerDose)
}

function run(req: DoseRequest, manualMg: number | null): DoseOutcome {
  const blocks: DoseIssue[] = []
  const warnings: DoseIssue[] = []
  const p = req.patient, rule = req.rule, drug = req.drug, product = req.product
  const siblings = req.siblingProducts ?? []
  const wt = p.weightKg
  const isManual = manualMg != null
  const blocked = (): DoseOutcome => ({ kind: 'blocked', blocks, warnings })

  // 1. inputs and consistency
  if (!(Number.isFinite(wt) && wt > 0 && wt <= 200)) blocks.push(issue('invalidInput', `Weight must be between 0 and 200 kg (got ${fmt(wt)} kg).`))
  if (!Number.isInteger(p.ageMonths) || p.ageMonths < 0 || p.ageMonths > 216) blocks.push(issue('invalidInput', 'Age must be between 0 and 18 years.'))
  if (p.heightCm != null && !(Number.isFinite(p.heightCm) && p.heightCm >= 30 && p.heightCm <= 230)) blocks.push(issue('invalidInput', 'Height must be between 30 and 230 cm.'))
  if (manualMg != null && !(Number.isFinite(manualMg) && manualMg > 0)) blocks.push(issue('invalidInput', 'Enter a manual dose above 0 mg.'))
  if (rule.drugId !== drug.id || product.drugId !== drug.id) {
    blocks.push(issue('mismatchedData', `The rule or product does not belong to ${drug.genericName}.`))
  }
  if (req.rounding.id !== product.roundingProfileId) {
    blocks.push(issue('mismatchedData', `Wrong rounding profile for ${product.labelText}.`))
  }
  if (blocks.length) return blocked()

  // 2. eligibility and patient warnings (hard blocks apply to manual doses too)
  const age = ageText(p.ageMonths)
  if (rule.minAgeMonths != null && p.ageMonths < rule.minAgeMonths) {
    blocks.push(issue('belowMinAge', `${drug.genericName} (${rule.indication}) is blocked under ${ageText(rule.minAgeMonths)}. Patient is ${age}.`))
  }
  if (rule.minWeightKg != null && wt < rule.minWeightKg) {
    blocks.push(issue('belowMinWeight', `${drug.genericName} (${rule.indication}) is blocked under ${fmt(rule.minWeightKg)} kg. Patient is ${fmt(wt)} kg.`))
  }
  if (rule.maxAgeMonths != null && p.ageMonths >= rule.maxAgeMonths) {
    warnings.push(issue('aboveMaxAge', `Patient (${age}) is outside this rule's age range (under ${ageText(rule.maxAgeMonths)}).`))
  }
  if (rule.maxWeightKg != null && wt > rule.maxWeightKg) {
    warnings.push(issue('aboveMaxWeight', `This rule is for patients up to ${fmt(rule.maxWeightKg)} kg. Patient is ${fmt(wt)} kg.`))
  }
  for (const w of rule.ageWarnings) if (p.ageMonths < w.belowAgeMonths) warnings.push(issue('ageWarning', w.message))
  if (p.kidneyProblem) {
    if (drug.renallyCleared === true) {
      warnings.push(issue('kidneyRenallyCleared', `Kidney problem flagged and ${drug.genericName} is cleared by the kidneys. Check whether the dose or interval needs adjusting.`))
    } else if (drug.renallyCleared == null) {
      warnings.push(issue('kidneyUnknown', `Kidney problem flagged. Kidney clearance of ${drug.genericName} is not yet set in the drug data. Check before prescribing.`))
    }
  }
  const weightStatus = WeightCheck.status(p, req.weightCheck)
  if (weightStatus.kind === 'implausibleLow' || weightStatus.kind === 'implausibleHigh') {
    warnings.push(issue('weightImplausible', `Weight ${fmt(wt)} kg looks wrong for age ${age} (expected about ${fmt(weightStatus.expectedKg)} kg, ${fmt(weightStatus.ratio * 100)}%). Check the weight entry.`))
  }

  // 3. frequency and the doctor's chosen value
  let freq: FrequencyOption
  if (req.frequency) {
    const f = req.frequency
    const match = rule.frequencyOptions.find((o) => sameFrequency(o, f))
    if (match) freq = match
    else {
      blocks.push(issue('frequencyNotInRule', "That frequency is not one of this rule's options."))
      return blocked()
    }
  } else if (rule.frequencyOptions.length === 1) {
    freq = rule.frequencyOptions[0]
  } else {
    blocks.push(issue('frequencyNotChosen', 'Choose how often the dose is given.'))
    return blocked()
  }
  const n = freq.dosesPerDay

  // 4. raw mg per dose
  const formula: string[] = []
  let raw: number // mg per dose before caps
  let ruleCeiling: number | null = null // the rule's own maximum, as mg per dose
  let ruleFloor: number | null = null // the rule's minimum, as mg per dose (range rules only)

  const pick = (r: ValueRange, unit: string): number | null => {
    const v = req.chosenValue
    if (v != null) {
      if (!(Number.isFinite(v) && v >= r.min - EPS && v <= r.max + EPS)) {
        blocks.push(issue('valueOutOfRange', `${fmt(v)} ${unit} is outside this rule's range ${rangeText(r)} ${unit}.`))
        return null
      }
      return v
    }
    if (r.min === r.max) return r.min
    blocks.push(issue('valueNotChosen', `Choose a value in the range ${rangeText(r)} ${unit}.`))
    return null
  }

  if (manualMg != null) {
    raw = manualMg
    formula.push(`Doctor-entered dose: ${fmt(manualMg)} mg per dose (not calculated by the rule)`)
    formula.push(`× ${n} doses/day = ${fmt(manualMg * n)} mg/day`)
    warnings.push(issue('manualDose', 'Dose entered manually by the doctor, not calculated from the rule.'))
  } else {
    const d = rule.dose
    switch (d.type) {
      case 'mg_per_kg_dose': {
        const r = d.mgPerKgDose
        const v = pick(r, 'mg/kg/dose')
        if (v == null) return blocked()
        raw = v * wt
        ruleCeiling = r.max * wt
        ruleFloor = r.min * wt
        formula.push(`${fmt(v)} mg/kg/dose × ${fmt(wt)} kg = ${fmt(raw)} mg per dose`)
        formula.push(`× ${n} doses/day = ${fmt(raw * n)} mg/day`)
        break
      }
      case 'mg_per_kg_day': {
        const r = d.mgPerKgDay
        const v = pick(r, 'mg/kg/day')
        if (v == null) return blocked()
        const perDay = v * wt
        raw = perDay / n
        ruleCeiling = (r.max * wt) / n
        ruleFloor = (r.min * wt) / n
        formula.push(`${fmt(v)} mg/kg/day × ${fmt(wt)} kg = ${fmt(perDay)} mg/day`)
        formula.push(`${fmt(perDay)} mg/day ÷ ${n} doses = ${fmt(raw)} mg per dose`)
        break
      }
      case 'fixed_age_band': {
        const band = d.bands.find(
          (b) => p.ageMonths >= b.minAgeMonths && (b.maxAgeMonths == null || p.ageMonths < b.maxAgeMonths),
        )
        if (!band) {
          blocks.push(issue('noAgeBand', `No fixed dose for age ${age} in this rule. The prescriber must set the dose (enter it manually).`))
          return blocked()
        }
        raw = band.doseMg
        ruleCeiling = band.doseMg
        const upper = band.maxAgeMonths != null ? `to under ${ageText(band.maxAgeMonths)}` : 'and over'
        formula.push(`Age ${age}: band ${ageText(band.minAgeMonths)} ${upper} = ${fmt(raw)} mg per dose`)
        formula.push(`× ${n} doses/day = ${fmt(raw * n)} mg/day`)
        break
      }
      case 'bsa': {
        const r = d.mgPerM2Dose
        const h = p.heightCm
        if (h == null) {
          blocks.push(issue('heightRequired', 'This rule is dosed by body surface area. Enter the height.'))
          return blocked()
        }
        const v = pick(r, 'mg/m²')
        if (v == null) return blocked()
        const bsa = mostellerBSA(h, wt)
        raw = v * bsa
        ruleCeiling = r.max * bsa
        ruleFloor = r.min * bsa
        formula.push(`BSA = √(${fmt(h)} cm × ${fmt(wt)} kg ÷ 3600) = ${fmt(bsa)} m²`)
        formula.push(`${fmt(v)} mg/m² × ${fmt(bsa)} m² = ${fmt(raw)} mg per dose`)
        break
      }
    }
  }
  if (blocks.length) return blocked()

  // 5. caps, all expressed as mg per dose
  const caps: { label: string; perDose: number }[] = []
  if (rule.maxDoseMg != null) caps.push({ label: `max ${fmt(rule.maxDoseMg)} mg per dose`, perDose: rule.maxDoseMg })
  if (rule.adultMaxDoseMg != null) caps.push({ label: `adult max ${fmt(rule.adultMaxDoseMg)} mg per dose`, perDose: rule.adultMaxDoseMg })
  if (rule.maxDailyMg != null) caps.push({ label: `max ${fmt(rule.maxDailyMg)} mg/day ÷ ${n}`, perDose: rule.maxDailyMg / n })
  if (rule.adultMaxDailyMg != null) caps.push({ label: `adult max ${fmt(rule.adultMaxDailyMg)} mg/day ÷ ${n}`, perDose: rule.adultMaxDailyMg / n })
  if (rule.maxMgPerKgDay != null) caps.push({ label: `max ${fmt(rule.maxMgPerKgDay)} mg/kg/day × ${fmt(wt)} kg ÷ ${n}`, perDose: (rule.maxMgPerKgDay * wt) / n })

  const capCeiling = caps.length ? Math.min(...caps.map((c) => c.perDose)) : Infinity
  const hitCaps = caps.filter((c) => c.perDose <= capCeiling + EPS).map((c) => c.label).join('; ')
  let target = raw
  let capped = false
  if (raw > capCeiling + EPS) {
    if (isManual) {
      // The doctor's own dose is not silently reduced; it must be acknowledged.
      warnings.push(issue('manualAboveCap', `Manual dose ${fmt(raw)} mg is above the cap of ${fmt(capCeiling)} mg per dose (${hitCaps}).`))
      formula.push(`Above cap: ${fmt(raw)} mg > ${hitCaps} (not reduced: manual dose)`)
    } else {
      capped = true
      target = capCeiling
      formula.push(`Capped: ${fmt(raw)} mg > ${hitCaps} → ${fmt(target)} mg per dose`)
      warnings.push(issue('cappedAtMax', `Dose capped at ${fmt(target)} mg per dose (${hitCaps}). Calculated dose was ${fmt(raw)} mg.`))
    }
  } else if (caps.length) {
    formula.push(`Caps checked (${caps.map((c) => c.label).join('; ')}): not reached`)
  }

  // No absolute (mg) maximum at all: the dose grows with weight without limit. Say so.
  const isAgeBand = rule.dose.type === 'fixed_age_band'
  const hasAbsoluteMax = [rule.maxDoseMg, rule.maxDailyMg, rule.adultMaxDoseMg, rule.adultMaxDailyMg].some((x) => x != null)
  if ((!isAgeBand || isManual) && !hasAbsoluteMax) {
    formula.push('No maximum dose (mg) is set in the data for this rule')
    warnings.push(issue('noAbsoluteMaximum', `No maximum dose in mg is set for this rule, so the dose is not capped. ${fmt(target)} mg per dose, ${fmt(target * n)} mg/day. Check against the adult maximum.`))
  }

  if (weightStatus.kind === 'heavy') {
    const capNote = capped
      ? ' The maximum-dose cap was applied.'
      : caps.length === 0 ? ' No maximum dose is set for this rule.' : ' No cap was reached.'
    warnings.push(issue('weightHeavy', `Weight ${fmt(wt)} kg is well above expected for age ${age} (about ${fmt(weightStatus.expectedKg)} kg, ${fmt(weightStatus.ratio * 100)}%). Dose uses actual weight.${capNote}`))
  }

  // 6. co-amoxiclav: clavulanate limit (refused, also for manual doses)
  let clavCeiling = Infinity
  let clavPerUnit: number | null = null
  let clavLimitDay: number | null = null
  const limit = rule.clavulanateLimit
  if (limit) {
    const ratio = clavulanateRatio(product)
    const clavMg = product.clavulanateMg
    if (ratio == null || clavMg == null) {
      blocks.push(issue('mismatchedData', 'This rule has a clavulanate limit but the product has no clavulanate amount.'))
      return blocked()
    }
    const limitDay = Math.min(limit.maxMgPerKgDay * wt, limit.maxMgDay)
    clavLimitDay = limitDay
    const clavDay = (target * n) / ratio
    formula.push(`Clavulanate: ${fmt(target * n)} mg/day amoxicillin ÷ ${fmt(ratio)} (${ratioText(ratio)}) = ${fmt(clavDay)} mg/day; limit min(${fmt(limit.maxMgPerKgDay)} mg/kg/day × ${fmt(wt)} kg, ${fmt(limit.maxMgDay)} mg/day) = ${fmt(limitDay)} mg/day`)
    if (clavDay > limitDay + EPS) {
      const fitting = siblings
        .filter((s) => s.drugId === drug.id && s.id !== product.id)
        .flatMap((s) => {
          const r = clavulanateRatio(s)
          return r == null ? [] : [{ product: s, ratio: r }]
        })
        .filter((x) => (target * n) / x.ratio <= limitDay + EPS)
        .sort((a, b) => a.ratio - b.ratio)
      const fitText = fitting.length === 0
        ? 'No listed product ratio keeps clavulanate within the limit at this dose.'
        : `A product with ratio ${[...new Set(fitting.map((x) => ratioText(x.ratio)))].sort().join(' or ')} would fit: ` +
          fitting.map((x) => x.product.labelText).join('; ') + '.'
      blocks.push(issue('clavulanateLimitExceeded',
        `Refused: ${product.labelText} gives ${fmt(clavDay)} mg/day clavulanic acid, above the limit of ${fmt(limitDay)} mg/day. ${fitText}`))
      return blocked()
    }
    clavCeiling = (limitDay / n) * ratio
    clavPerUnit = product.strength.kind === 'per_volume' ? clavMg / product.strength.perMl : clavMg
  }

  // 7. quantity, rounding, re-check. Step down only for explicit caps and the clavulanate
  //    limit; a manual dose is not stepped down for caps it already exceeds by choice.
  const ceiling = Math.min(isManual ? Math.max(capCeiling, target) : capCeiling, clavCeiling)
  let mgPerUnit: number
  let quantity: Quantity
  const s = product.strength, rp = req.rounding
  if (s.kind === 'per_volume' && rp.kind === 'volume') {
    mgPerUnit = s.amountMg / s.perMl
    const rawMl = target / mgPerUnit
    const rounded = Rounding.roundVolume(rawMl, rp)
    if (!rounded) {
      blocks.push(issue('mismatchedData', `Rounding profile has no tier for ${fmt(rawMl)} mL.`))
      return blocked()
    }
    let { ml, step } = rounded
    formula.push(`${fmt(target)} mg ÷ ${fmt(mgPerUnit)} mg/mL (${product.labelText}) = ${fmt(rawMl)} mL`)
    const firstMl = ml
    while (ml * mgPerUnit > ceiling + EPS && ml > 0) {
      ml = Rounding.clean(ml - step)
      const st = Rounding.volumeStep(ml, rp.tiers)
      if (st != null) step = Math.min(step, st)
    }
    if (ml <= 0) {
      blocks.push(issue('cannotMeasure', `${fmt(target)} mg cannot be measured with ${product.labelText} without going over the maximum. Choose another product or enter a dose manually.`))
      return blocked()
    }
    const note = ml < firstMl ? ` (stepped down from ${fmt(firstMl)} mL to stay within the maximum)` : ''
    formula.push(`Rounded to ${fmt(ml)} mL (${fmt(step)} mL steps)${note} = ${fmt(ml * mgPerUnit)} mg`)
    quantity = { kind: 'volume', rawMl, ml, stepMl: step }

    // Mix-up risk: another liquid of the same drug at 4x or more the concentration.
    const unit = mgPerUnit
    const risky = siblings.filter((o) => {
      const c = mgPerMl(o.strength)
      if (o.drugId !== drug.id || o.id === product.id || c == null) return false
      return Math.max(c, unit) / Math.min(c, unit) >= 4
    })
    if (risky.length) {
      const others = risky
        .map((o) => {
          const c = mgPerMl(o.strength) as number
          return `${o.labelText} (${fmt(c)} mg/mL) would need ${fmt((ml * unit) / c)} mL`
        })
        .join('; ')
      warnings.push(issue('strengthMixupRisk', `Check the bottle: this dose is ${fmt(ml)} mL of ${product.labelText} (${fmt(unit)} mg/mL). Other strengths differ 4-fold or more: ${others}.`))
    }
  } else if (s.kind === 'per_unit' && rp.kind === 'unit') {
    mgPerUnit = s.amountMg
    const rawCount = target / s.amountMg
    const step = product.scored === true ? rp.scoredStep : rp.unscoredStep
    let count = Rounding.toNearest(rawCount, step)
    formula.push(`${fmt(target)} mg ÷ ${fmt(s.amountMg)} mg per ${unitName(product.form)} = ${fmt(rawCount)} ${unitName(product.form)}(s)`)
    const firstCount = count
    while (count * s.amountMg > ceiling + EPS && count > 0) count = Rounding.clean(count - step)
    if (count <= 0) {
      blocks.push(issue('cannotMeasure', `${fmt(target)} mg cannot be given with ${product.labelText} (${step === 1 ? 'whole' : fmt(step)} ${unitName(product.form)}s only) without going over the maximum. Choose a liquid or another strength, or enter a dose manually.`))
      return blocked()
    }
    const note = count < firstCount ? ` (stepped down from ${fmt(firstCount)} to stay within the maximum)` : ''
    formula.push(`Rounded to ${fmt(count)} ${unitName(product.form)}(s) (steps of ${fmt(step)})${note} = ${fmt(count * s.amountMg)} mg`)
    quantity = { kind: 'units', raw: rawCount, count, step }
  } else {
    blocks.push(issue('mismatchedData', 'Product form and rounding profile do not match.'))
    return blocked()
  }

  const delivered = Rounding.clean(quantityAmount(quantity) * mgPerUnit)
  if (target > 0 && Math.abs(delivered - target) / target > 0.1) {
    warnings.push(issue('roundingChangedDose', `Rounding changed the dose by ${fmt((Math.abs(delivered - target) / target) * 100)}%: ${fmt(target)} mg calculated, ${fmt(delivered)} mg delivered.`))
  }
  if (ruleCeiling != null && delivered > ruleCeiling + EPS) {
    warnings.push(issue('aboveRuleMaximum', `After rounding, ${fmt(delivered)} mg per dose is above this rule's maximum of ${fmt(ruleCeiling)} mg per dose (${fmt(delivered / wt)} mg/kg).`))
  }
  if (ruleFloor != null && delivered < ruleFloor - EPS) {
    warnings.push(issue('roundedBelowRange', `Delivered dose ${fmt(delivered)} mg is below the rule's minimum (${fmt(ruleFloor)} mg per dose) after rounding.`))
  }
  formula.push(`Per day: ${fmt(delivered)} mg × ${n} = ${fmt(delivered * n)} mg/day`)

  const dataVerified = isVerified.drug(drug) && isVerified.rule(rule) && isVerified.product(product) && isVerified.profile(req.rounding)
  if (!dataVerified) {
    warnings.push(issue('unverifiedData', 'NOT VERIFIED BY A PHYSICIAN: the dose rule or product data has not been verified.'))
  }

  return {
    kind: 'calculated',
    result: {
      ruleId: rule.id,
      productId: product.id,
      productLabel: product.labelText,
      strengthBasis: product.strengthBasis,
      isManual,
      uncappedMgPerDose: Rounding.clean(raw),
      targetMgPerDose: Rounding.clean(target),
      deliveredMgPerDose: delivered,
      deliveredMgPerDay: Rounding.clean(delivered * n),
      deliveredClavulanateMgPerDay: clavPerUnit != null ? Rounding.clean(quantityAmount(quantity) * clavPerUnit * n) : null,
      clavulanateLimitMgPerDay: clavLimitDay,
      clavulanateMgPerQuantityUnit: clavPerUnit,
      dosesPerDay: n,
      frequencyLabel: freq.label,
      intervalHours: freq.intervalHours,
      durationDays: rule.durationDays ?? null,
      quantity,
      ceilingMgPerDose: capCeiling,
      ruleMaximumMgPerDose: ruleCeiling != null ? Rounding.clean(ruleCeiling) : null,
      mgPerQuantityUnit: mgPerUnit,
      formula,
      reference: rule.reference,
      warnings,
      dataVerified,
    },
  }
}

// MARK: text helpers

export function ageText(months: number): string {
  if (months < 24) return `${months} month${months === 1 ? '' : 's'}`
  const y = Math.trunc(months / 12), m = months % 12
  return m === 0 ? `${y} years` : `${y} years ${m} months`
}

export function rangeText(r: ValueRange): string {
  return r.min === r.max ? fmt(r.min) : `${fmt(r.min)}–${fmt(r.max)}`
}

export function ratioText(ratio: number): string {
  return `${roundHalfAway(ratio)}:1`
}

export function unitName(form: ProductForm): string {
  return form === 'capsule' ? 'capsule' : 'tablet'
}

// MARK: doctor confirmation

/** What goes on the prescription: the calculated result plus the doctor's final dose. */
export interface ConfirmedDose {
  calculated: DoseResult
  /** Final amount per dose in mL or tablets (equal to the calculated one unless edited). */
  finalQuantity: number
  finalMgPerDose: number
  editedByDoctor: boolean
  /** Final dose above an explicit cap (max per dose / per day / adult / mg/kg/day). */
  finalExceedsCap: boolean
  /** Final dose above the rule's own maximum (top of the mg/kg range). */
  finalExceedsRuleMaximum: boolean
  acknowledgedWarnings: ReadonlySet<IssueCode>
}

export type ConfirmError =
  | { kind: 'unacknowledgedWarnings'; codes: IssueCode[] }
  | { kind: 'invalidFinalQuantity' }
  /** Co-amoxiclav: the edited dose breaks the clavulanate limit. Refused. */
  | { kind: 'clavulanateLimitExceeded'; clavulanateMgPerDay: number; limitMgPerDay: number }

export class ConfirmFailure extends Error {
  readonly error: ConfirmError
  constructor(error: ConfirmError) {
    super(error.kind)
    this.error = error
  }
}

/** The doctor must acknowledge every warning, then accept or edit the amount per dose. Throws ConfirmFailure. */
export function confirm(
  result: DoseResult,
  acknowledged: ReadonlySet<IssueCode>,
  finalQuantity: number | null = null,
): ConfirmedDose {
  const missing = [...new Set(result.warnings.map((w) => w.code))].filter((c) => !acknowledged.has(c))
  if (missing.length) throw new ConfirmFailure({ kind: 'unacknowledgedWarnings', codes: missing.sort() })
  const qty = finalQuantity ?? quantityAmount(result.quantity)
  if (!(Number.isFinite(qty) && qty > 0)) throw new ConfirmFailure({ kind: 'invalidFinalQuantity' })
  if (result.clavulanateMgPerQuantityUnit != null && result.clavulanateLimitMgPerDay != null) {
    const clavDay = Rounding.clean(qty * result.clavulanateMgPerQuantityUnit * result.dosesPerDay)
    if (clavDay > result.clavulanateLimitMgPerDay + EPS) {
      throw new ConfirmFailure({ kind: 'clavulanateLimitExceeded', clavulanateMgPerDay: clavDay, limitMgPerDay: result.clavulanateLimitMgPerDay })
    }
  }
  const mg = Rounding.clean(qty * result.mgPerQuantityUnit)
  return {
    calculated: result,
    finalQuantity: qty,
    finalMgPerDose: mg,
    editedByDoctor: Math.abs(qty - quantityAmount(result.quantity)) > EPS,
    finalExceedsCap: mg > result.ceilingMgPerDose + EPS,
    finalExceedsRuleMaximum: result.ruleMaximumMgPerDose != null ? mg > result.ruleMaximumMgPerDose + EPS : false,
    acknowledgedWarnings: acknowledged,
  }
}

// MARK: e-prescription policy (RA 9165)

export type ElectronicRxDecision = { kind: 'allowed' } | { kind: 'blocked'; message: string }

/** Dangerous drugs and S2-controlled preparations can NEVER be issued as an e-prescription. */
export function electronicRxCheck(drug: Drug): ElectronicRxDecision {
  switch (drug.controlled) {
    case 'none':
      return { kind: 'allowed' }
    case 'A1':
      return { kind: 'blocked', message: `${drug.genericName} is a dangerous drug (RA 9165). It cannot be e-prescribed. Use the DOH Official Prescription Form (Yellow Rx), one preparation per form, no refill.` }
    case 'S2_personalized':
    case 'A2':
      return { kind: 'blocked', message: `${drug.genericName} is S2-controlled (RA 9165). It cannot be e-prescribed. Use a personalized paper prescription with your S2 license number, one preparation per form, no refill.` }
  }
}
