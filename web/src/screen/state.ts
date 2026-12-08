// State of the calculator screen. Port of CalculatorModel.swift, as pure functions.
// All dose logic lives in the engine; this only holds what the doctor typed and picked.
//
// Confirmation safety: acknowledgements, the edited final amount and the confirmed dose are
// each stored with the key of the outcome they were made for. If anything that changes the
// outcome changes, the keys stop matching and those values are simply not shown or used.
// Nothing has to remember to clear them.

import {
  buildRequest,
  calculate,
  confirm as engineConfirm,
  ConfirmFailure,
  fmt,
  Lookup,
  manual,
  manualDoseAllowed,
  mgPerMl,
  isLiquid,
  outcomeResult,
  patientYM,
  quantityAmount,
  searchDrugs,
  type ConfirmedDose,
  type DoseOutcome,
  type DoseRequest,
  type DoseResult,
  type DoseRule,
  type Drug,
  type DrugDataFile,
  type DrugSearchHit,
  type FrequencyOption,
  type IssueCode,
  type Patient,
  type Product,
  type ValueRange,
} from '../engine'
import { ageFromBirthDate } from '../store/age'
import { latestWeight, type Patient as PatientRecord } from '../store/types'

export interface Inputs {
  weightText: string
  yearsText: string
  monthsText: string
  heightText: string
  kidneyProblem: boolean
  query: string
  drugId: string | null
  ruleId: string | null
  productId: string | null
  chosenValueText: string
  frequency: FrequencyOption | null
  manualMgText: string
  /** Saved patient whose details filled the fields, if any. Does not affect the dose. */
  patientId: string | null
}

export interface ConfirmState {
  /** Acknowledged warning codes, valid only for outcome `key`. */
  acknowledged: { key: string; codes: IssueCode[] } | null
  /** Doctor-edited final amount, valid only for outcome `key`. */
  finalQuantity: { key: string; text: string } | null
  /** Confirmed dose, valid only while `snapshot` equals the current confirm snapshot. */
  confirmed: { snapshot: string; dose: ConfirmedDose } | null
  error: { snapshot: string; message: string } | null
}

export interface ScreenState {
  inputs: Inputs
  confirm: ConfirmState
}

export const emptyInputs: Inputs = {
  weightText: '',
  yearsText: '',
  monthsText: '',
  heightText: '',
  kidneyProblem: false,
  query: '',
  drugId: null,
  ruleId: null,
  productId: null,
  chosenValueText: '',
  frequency: null,
  manualMgText: '',
  patientId: null,
}

export const emptyConfirm: ConfirmState = { acknowledged: null, finalQuantity: null, confirmed: null, error: null }
export const emptyState: ScreenState = { inputs: emptyInputs, confirm: emptyConfirm }

// MARK: parsing

/** Decimal number; accepts a comma as the decimal mark. Empty or unreadable gives null. */
export function number(text: string): number | null {
  const t = text.trim().replace(/,/g, '.')
  if (!t || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null
  const v = Number(t)
  return Number.isFinite(v) ? v : null
}

/** Whole number; empty counts as "not entered" (null). Unreadable text (e.g. "2a") gives
 *  'invalid' so it is never silently read as 0. */
export function wholeNumber(text: string): number | null | 'invalid' {
  const t = text.trim()
  if (!t) return null
  if (!/^[+-]?\d+$/.test(t)) return 'invalid'
  return Number(t)
}

// MARK: derived

export function patientFrom(i: Inputs): Patient | null {
  const w = number(i.weightText)
  if (w == null || w <= 0) return null
  const y = wholeNumber(i.yearsText)
  const m = wholeNumber(i.monthsText)
  if (y === 'invalid' || m === 'invalid' || (y == null && m == null)) return null
  const years = y ?? 0
  const months = m ?? 0
  if (years < 0 || months < 0 || months >= 12) return null
  // Height is optional, but text that is not a number must not be dropped silently.
  const height = number(i.heightText)
  if (i.heightText.trim() && !(height != null && height > 0)) return null
  return patientYM(w, years, months, { heightCm: height, kidneyProblem: i.kidneyProblem })
}

/** True when the doctor typed something into the patient fields that cannot be read. */
export function patientHasError(i: Inputs): boolean {
  return i.weightText.trim() !== '' && patientFrom(i) == null
}

export const drugOf = (f: DrugDataFile, i: Inputs): Drug | null => (i.drugId ? Lookup.drug(f, i.drugId) : null)
export const ruleOf = (f: DrugDataFile, i: Inputs): DoseRule | null => (i.ruleId ? Lookup.rule(f, i.ruleId) : null)
export const productOf = (f: DrugDataFile, i: Inputs): Product | null =>
  i.productId ? Lookup.product(f, i.productId) : null

export const searchHits = (f: DrugDataFile, i: Inputs): DrugSearchHit[] => searchDrugs(i.query, f.drugs)
export const rulesFor = (f: DrugDataFile, i: Inputs): DoseRule[] => (i.drugId ? Lookup.rulesForDrug(f, i.drugId) : [])

/** Liquids first, then tablets; within each, by concentration. */
export function productsFor(f: DrugDataFile, i: Inputs): Product[] {
  if (!i.drugId) return []
  const key = (p: Product): [number, number] => [isLiquid(p.form) ? 0 : 1, mgPerMl(p.strength) ?? p.strength.amountMg]
  return [...Lookup.productsForDrug(f, i.drugId)].sort((a, b) => {
    const [a0, a1] = key(a)
    const [b0, b1] = key(b)
    return a0 - b0 || a1 - b1
  })
}

/** The range the doctor must pick from, if the rule has one with min < max. */
export function valueRange(rule: DoseRule | null): { range: ValueRange; unit: string } | null {
  if (!rule) return null
  const d = rule.dose
  if (d.type === 'mg_per_kg_dose' && d.mgPerKgDose.min < d.mgPerKgDose.max) return { range: d.mgPerKgDose, unit: 'mg/kg/dose' }
  if (d.type === 'mg_per_kg_day' && d.mgPerKgDay.min < d.mgPerKgDay.max) return { range: d.mgPerKgDay, unit: 'mg/kg/day' }
  if (d.type === 'bsa' && d.mgPerM2Dose.min < d.mgPerM2Dose.max) return { range: d.mgPerM2Dose, unit: 'mg/m²' }
  return null
}

export function requestFor(f: DrugDataFile, i: Inputs): DoseRequest | null {
  const p = patientFrom(i)
  if (!p || !i.ruleId || !i.productId) return null
  return buildRequest(f, p, i.ruleId, i.productId, number(i.chosenValueText), i.frequency)
}

/** Calculated outcome; switches to the doctor's manual dose only when the engine cannot
 *  calculate for a reason that allows one. */
export function outcomeFor(f: DrugDataFile, i: Inputs): DoseOutcome | null {
  const req = requestFor(f, i)
  if (!req) return null
  const base = calculate(req)
  const mg = number(i.manualMgText)
  if (manualDoseAllowed(base) && mg != null) return manual(req, mg)
  return base
}

/** Identity of an outcome. Any change to the patient, choices or data changes it. */
export function outcomeKey(o: DoseOutcome | null): string {
  return o ? JSON.stringify(o, (_k, v) => (v === Infinity ? 'Infinity' : v)) : ''
}

export const ackedCodes = (c: ConfirmState, key: string): IssueCode[] =>
  c.acknowledged && c.acknowledged.key === key ? c.acknowledged.codes : []

/** Final amount text: the doctor's edit for this outcome, else the calculated amount. */
export function finalQuantityText(c: ConfirmState, key: string, r: DoseResult | null): string {
  if (c.finalQuantity && c.finalQuantity.key === key) return c.finalQuantity.text
  return r ? fmt(quantityAmount(r.quantity)) : ''
}

export function confirmSnapshot(key: string, codes: IssueCode[], finalText: string): string {
  return JSON.stringify([key, [...codes].sort(), finalText.trim()])
}

export function allWarningsAcknowledged(r: DoseResult | null, codes: IssueCode[]): boolean {
  return r != null && r.warnings.every((w) => codes.includes(w.code))
}

/** Everything the screen shows, derived in one place. */
export function view(f: DrugDataFile, s: ScreenState) {
  const i = s.inputs
  const outcome = outcomeFor(f, i)
  const result = outcome ? outcomeResult(outcome) : null
  const key = outcomeKey(outcome)
  const codes = ackedCodes(s.confirm, key)
  const finalText = finalQuantityText(s.confirm, key, result)
  const snapshot = confirmSnapshot(key, codes, finalText)
  const confirmed = s.confirm.confirmed && s.confirm.confirmed.snapshot === snapshot ? s.confirm.confirmed.dose : null
  const error = s.confirm.error && s.confirm.error.snapshot === snapshot ? s.confirm.error.message : null
  return {
    patient: patientFrom(i),
    patientError: patientHasError(i),
    drug: drugOf(f, i),
    rule: ruleOf(f, i),
    product: productOf(f, i),
    hits: searchHits(f, i),
    rules: rulesFor(f, i),
    products: productsFor(f, i),
    range: valueRange(ruleOf(f, i)),
    outcome,
    result,
    key,
    acknowledged: codes,
    finalText,
    canConfirm: allWarningsAcknowledged(result, codes),
    confirmed,
    error,
    missingHint: missingHint(f, i),
  }
}
export type ScreenView = ReturnType<typeof view>

function missingHint(f: DrugDataFile, i: Inputs): string {
  if (!patientFrom(i)) return 'Enter weight and age.'
  if (!drugOf(f, i)) return 'Search and choose a drug.'
  if (!ruleOf(f, i)) return 'Choose the indication.'
  return 'Choose the product strength.'
}

// MARK: actions (pure: state in, state out)

export function setInput<K extends keyof Inputs>(s: ScreenState, k: K, v: Inputs[K]): ScreenState {
  return { ...s, inputs: { ...s.inputs, [k]: v } }
}

/**
 * The one rule for the child's age when a drug's rules are split by age: every rule has an age
 * limit and the ranges do not overlap (the doctor's own medicine that switches to a fixed dose
 * from an age). Otherwise null, and the doctor picks the rule.
 */
export function ruleForAge(rules: readonly DoseRule[], ageMonths: number): DoseRule | null {
  if (rules.length < 2 || !rules.every((r) => r.minAgeMonths != null || r.maxAgeMonths != null)) return null
  const sorted = [...rules].sort((a, b) => (a.minAgeMonths ?? 0) - (b.minAgeMonths ?? 0))
  for (let k = 1; k < sorted.length; k++) {
    const prevMax = sorted[k - 1].maxAgeMonths
    if (prevMax == null || (sorted[k].minAgeMonths ?? 0) < prevMax) return null
  }
  const fit = sorted.filter((r) => (r.minAgeMonths == null || ageMonths >= r.minAgeMonths) && (r.maxAgeMonths == null || ageMonths < r.maxAgeMonths))
  return fit.length === 1 ? fit[0] : null
}

export function chooseDrug(f: DrugDataFile, s: ScreenState, drugId: string | null): ScreenState {
  if (drugId === s.inputs.drugId) return { ...s, inputs: { ...s.inputs, query: '' } }
  const rules = drugId ? Lookup.rulesForDrug(f, drugId) : []
  const next = { ...s.inputs, drugId, query: '', productId: null, manualMgText: '' }
  const age = patientFrom(next)?.ageMonths
  const auto = rules.length === 1 ? rules[0] : age != null ? ruleForAge(rules, age) : null
  return chooseRule(f, { ...s, inputs: next }, auto?.id ?? null, true)
}

export function chooseRule(f: DrugDataFile, s: ScreenState, ruleId: string | null, force = false): ScreenState {
  if (!force && ruleId === s.inputs.ruleId) return s
  const rule = ruleId ? Lookup.rule(f, ruleId) : null
  const opts = rule?.frequencyOptions ?? []
  // Starting values from the data (redesign, 2026-12-08): the rule's default mg/kg and its first
  // frequency. The doctor can still change them on the dose screen.
  return {
    ...s,
    inputs: {
      ...s.inputs,
      ruleId,
      chosenValueText: rule?.defaultValue != null && valueRange(rule) ? fmt(rule.defaultValue) : '',
      frequency: opts.length ? opts[0] : null,
    },
  }
}

/** Confirms the calculated dose in one step: the step-by-step screens show no warning taps, so
 *  every warning is recorded as seen (it stays in the prescription record). */
export function autoConfirm(f: DrugDataFile, s: ScreenState): ScreenState {
  const v = view(f, s)
  if (!v.result) return s
  const key = v.key
  const codes = v.result.warnings.map((w) => w.code)
  return confirmDose(f, { ...s, confirm: { ...s.confirm, acknowledged: { key, codes } } })
}

export function toggleAck(f: DrugDataFile, s: ScreenState, code: IssueCode): ScreenState {
  const key = outcomeKey(outcomeFor(f, s.inputs))
  const codes = ackedCodes(s.confirm, key)
  const next = codes.includes(code) ? codes.filter((c) => c !== code) : [...codes, code]
  return { ...s, confirm: { ...s.confirm, acknowledged: { key, codes: next } } }
}

export function setFinalQuantity(f: DrugDataFile, s: ScreenState, text: string): ScreenState {
  const key = outcomeKey(outcomeFor(f, s.inputs))
  return { ...s, confirm: { ...s.confirm, finalQuantity: { key, text } } }
}

export function confirmDose(f: DrugDataFile, s: ScreenState): ScreenState {
  const v = view(f, s)
  if (!v.result) return s
  const snapshot = confirmSnapshot(v.key, v.acknowledged, v.finalText)
  try {
    // An empty or unreadable amount is refused (0), never replaced by the calculated amount.
    const dose = engineConfirm(v.result, new Set(v.acknowledged), number(v.finalText) ?? 0)
    return { ...s, confirm: { ...s.confirm, confirmed: { snapshot, dose }, error: null } }
  } catch (e) {
    let message = String(e)
    if (e instanceof ConfirmFailure) {
      const err = e.error
      if (err.kind === 'unacknowledgedWarnings') message = 'Tap every warning to acknowledge it first.'
      else if (err.kind === 'invalidFinalQuantity') message = 'Enter a final amount above 0.'
      else
        message = `Refused: ${fmt(err.clavulanateMgPerDay)} mg/day clavulanic acid is above the limit of ${fmt(err.limitMgPerDay)} mg/day.`
    }
    return { ...s, confirm: { ...s.confirm, confirmed: null, error: { snapshot, message } } }
  }
}

export const reset = (): ScreenState => emptyState

/**
 * Starts a dose for a saved patient: their latest weight and their age from the birth date.
 * Everything that belongs to the previous child is cleared (height, kidney flag, chosen
 * mg/kg, manual dose, frequency, acknowledgements, confirmation); the rule's starting values
 * are set again. Only the drug, indication and product stay, as those are not about the child.
 */
export function withPatient(f: DrugDataFile, s: ScreenState, p: PatientRecord, today: string): ScreenState {
  const a = ageFromBirthDate(p.birthDate, today)
  const w = latestWeight(p)
  const inputs: Inputs = {
    ...emptyInputs,
    drugId: s.inputs.drugId,
    productId: s.inputs.productId,
    patientId: p.id,
    weightText: w ? String(w.kg) : '',
    yearsText: a ? String(a.years) : '',
    monthsText: a ? String(a.months) : '',
  }
  return chooseRule(f, { inputs, confirm: emptyConfirm }, s.inputs.ruleId, true)
}
