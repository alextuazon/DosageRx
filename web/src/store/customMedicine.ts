// The doctor's own medicines: something they prescribe often that is not in the bundled data.
// Every number comes from the doctor; the app proposes none. The medicine is turned into the
// same drug + product + dose rule records as the bundled data, so the calculator, the data
// check and the prescription treat it exactly like any other medicine. It is stored in the
// overlay (encrypted in the vault) and counts as checked by the doctor who entered it.
//
// Dangerous drugs (RA 9165) can never be e-prescribed: names on the list below are refused, and
// the doctor must also confirm the medicine is not a dangerous drug.

import { ValuesHash, type DoseRule, type Drug, type Product } from '../engine'

export type CustomForm = 'liquid' | 'tablet' | 'capsule'
/** mg/kg per dose, mg/kg per day, or a fixed mg dose that does not depend on weight */
export type CustomBasis = 'dose' | 'day' | 'fixed'
export const INTERVALS = [4, 6, 8, 12, 24] as const

export interface CustomMedicineInput {
  genericName: string
  brandNames: string
  isAntiInfective: boolean
  form: CustomForm
  /** mg in perMl mL (liquid) or in one tablet/capsule */
  strengthMg: number | null
  perMl: number | null
  scored: boolean
  basis: CustomBasis
  /** mg/kg per dose or per day, as typed by the doctor (basis 'dose' or 'day') */
  mgPerKg: number | null
  /** mg per dose, the same for every weight (basis 'fixed') */
  fixedMg: number | null
  /** Weight-based dose only: switch to a fixed mg dose from an age (two rules, split by age) */
  switchToFixed: boolean
  /** whole years, 1 to 17: the fixed dose applies from this age */
  switchAgeYears: number | null
  /** mg per dose from that age */
  switchFixedMg: number | null
  intervalHours: number
  maxDoseMg: number | null
  maxDailyMg: number | null
  days: number | null
  notDangerous: boolean
}

/** One rule, or two split by age when the dose switches to a fixed mg dose from an age. */
export interface CustomMedicine { drug: Drug; product: Product; rules: DoseRule[] }

/** Dangerous drugs under RA 9165 (and their salts) a doctor might type. Matching is by word. */
const DANGEROUS = [
  'alprazolam', 'amphetamine', 'bromazepam', 'buprenorphine', 'butorphanol', 'cannabis', 'chlordiazepoxide', 'clobazam',
  'clonazepam', 'clorazepate', 'cocaine', 'codeine', 'dexamfetamine', 'dexmethylphenidate', 'dextroamphetamine',
  'dextropropoxyphene', 'diazepam', 'dihydrocodeine', 'estazolam', 'fentanyl', 'flunitrazepam', 'flurazepam',
  'hydrocodone', 'hydromorphone', 'ketamine', 'lisdexamfetamine', 'lorazepam', 'meperidine', 'methadone',
  'methamphetamine', 'methylphenidate', 'midazolam', 'morphine', 'nalbuphine', 'nitrazepam', 'oxazepam', 'oxycodone',
  'pentazocine', 'pethidine', 'phenobarbital', 'phenobarbitone', 'phentermine', 'remifentanil', 'sufentanil',
  'tapentadol', 'temazepam', 'triazolam', 'zolpidem',
]

export function dangerousMatch(...names: string[]): string | null {
  const words = new Set(names.join(' ').toLowerCase().split(/[^a-z]+/).filter(Boolean))
  return DANGEROUS.find((d) => words.has(d)) ?? null
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'medicine'
const pos = (v: number | null): v is number => v != null && Number.isFinite(v) && v > 0
const num = (v: number) => String(Math.round(v * 1000) / 1000)
/** The age switch only applies to a weight-based dose. */
const switches = (i: CustomMedicineInput) => i.basis !== 'fixed' && i.switchToFixed
const years = (n: number) => `${n} year${n === 1 ? '' : 's'}`

/** Plain-language problems with the form, in screen order; empty when it can be saved. */
export function customProblems(i: CustomMedicineInput): string[] {
  const out: string[] = []
  if (!i.genericName.trim()) out.push('Enter the generic name.')
  const bad = dangerousMatch(i.genericName, i.brandNames)
  if (bad) out.push(`${bad[0].toUpperCase()}${bad.slice(1)} is a dangerous drug (RA 9165) and cannot be e-prescribed.`)
  if (!pos(i.strengthMg)) out.push(i.form === 'liquid' ? 'Enter the mg in the bottle strength.' : `Enter the mg in one ${i.form}.`)
  if (i.form === 'liquid' && !pos(i.perMl)) out.push('Enter the mL in the bottle strength.')
  if (i.basis === 'fixed' ? !pos(i.fixedMg) : !pos(i.mgPerKg)) out.push(i.basis === 'fixed' ? 'Enter the dose in mg.' : 'Enter the dose in mg/kg.')
  const often = (INTERVALS as readonly number[]).includes(i.intervalHours)
  if (!often) out.push('Choose how often.')
  if (i.maxDoseMg != null && !pos(i.maxDoseMg)) out.push('The most per dose must be a positive number.')
  if (i.maxDailyMg != null && !pos(i.maxDailyMg)) out.push('The most per day must be a positive number.')
  if (pos(i.maxDoseMg) && pos(i.maxDailyMg) && i.maxDoseMg > i.maxDailyMg) out.push('The most per dose cannot be more than the most per day.')
  const fixedLimits = (mg: number, what: string) => {
    if (pos(i.maxDoseMg) && mg > i.maxDoseMg) out.push(`${what} is more than the most per dose.`)
    if (often && pos(i.maxDailyMg) && mg * (24 / i.intervalHours) > i.maxDailyMg) out.push(`${what} times the doses a day is more than the most per day.`)
  }
  if (i.basis === 'fixed' && pos(i.fixedMg)) fixedLimits(i.fixedMg, 'The dose')
  if (switches(i)) {
    const y = i.switchAgeYears
    if (!(y != null && Number.isInteger(y) && y >= 1 && y <= 17)) out.push('Enter the age the fixed dose starts, in whole years from 1 to 17.')
    if (!pos(i.switchFixedMg)) out.push('Enter the fixed dose in mg.')
    else fixedLimits(i.switchFixedMg, 'The fixed dose')
  }
  if (i.days != null && !(Number.isInteger(i.days) && i.days > 0 && i.days <= 90)) out.push('Days must be a whole number from 1 to 90.')
  if (!i.notDangerous) out.push('Confirm it is not a dangerous drug.')
  return out
}

export function buildCustomMedicine(i: CustomMedicineInput, doctorName: string, today: string, rand: () => string): CustomMedicine {
  const problems = customProblems(i)
  if (problems.length) throw new Error(problems[0])
  const name = i.genericName.trim()
  const by = doctorName.trim() || 'the doctor'
  const id = `my-${slug(name)}-${rand()}`
  const verified = (valuesHash: string) => ({ verified: true, verifiedBy: by, verifiedOn: today, valuesHash })
  const entered = `Entered by ${by} on ${today}`

  const drug: Drug = {
    id, genericName: name,
    brandNames: i.brandNames.split(',').map((s) => s.trim()).filter(Boolean),
    synonyms: [], drugClass: 'Your medicine', isAntiInfective: i.isAntiInfective, controlled: 'none', renallyCleared: null,
    verification: { verified: false, verifiedBy: null, verifiedOn: null, valuesHash: null },
    inPnf: false, pnfFlags: [], notes: [entered], todos: ["TODO(renally_cleared): not asked for the doctor's own medicine"],
  }
  drug.verification = verified(ValuesHash.drug(drug))

  const strengthMg = i.strengthMg as number
  const liquid = i.form === 'liquid'
  const product: Product = {
    id: `${id}-product`, drugId: id,
    form: i.form === 'liquid' ? 'suspension' : i.form,
    labelText: liquid ? `${num(strengthMg)} mg/${num(i.perMl as number)} mL oral liquid` : `${num(strengthMg)} mg ${i.form}`,
    strengthBasis: name.toLowerCase(),
    strength: liquid ? { kind: 'per_volume', amountMg: strengthMg, perMl: i.perMl as number } : { kind: 'per_unit', amountMg: strengthMg },
    clavulanateMg: null,
    scored: liquid ? null : i.form === 'tablet' ? i.scored : false,
    inPnf: false, pnfEdition: null, fdaRegistration: null,
    roundingProfileId: liquid ? 'oral-liquid-tiered' : 'tablet-halves',
    verification: { verified: false, verifiedBy: null, verifiedOn: null, valuesHash: null },
    todos: ["TODO(fda_registration): the doctor's own medicine"],
  }
  product.verification = verified(ValuesHash.product(product))

  const h = i.intervalHours
  const maxDoseMg = pos(i.maxDoseMg) ? i.maxDoseMg : null
  const maxDailyMg = pos(i.maxDailyMg) ? i.maxDailyMg : null
  const rule = (suffix: string, indication: string, dose: DoseRule['dose'], minAgeMonths: number | null, maxAgeMonths: number | null): DoseRule => {
    const missing = [
      ...(maxDoseMg == null ? ['max_dose_mg'] : []), ...(maxDailyMg == null ? ['max_daily_mg'] : []),
      'max_mg_per_kg_day', 'adult_max_dose_mg', 'adult_max_daily_mg', ...(minAgeMonths == null ? ['min_age_months'] : []), 'reference.url',
    ]
    const r: DoseRule = {
      id: `${id}-${suffix}`, drugId: id, indication, dose,
      frequencyOptions: [{ label: h === 24 ? 'once a day' : `every ${h} hours`, dosesPerDay: 24 / h, intervalHours: { min: h, max: h } }],
      maxDoseMg, maxDailyMg, maxMgPerKgDay: null, adultMaxDoseMg: null, adultMaxDailyMg: null, clavulanateLimit: null,
      minAgeMonths, maxAgeMonths, minWeightKg: null, maxWeightKg: null, ageWarnings: [],
      durationDays: i.days != null ? { min: i.days, max: i.days } : null, defaultValue: null, defaultDurationDays: null,
      reference: { name: entered, url: null, section: null },
      notes: [], todos: [`TODO(${missing.join(', ')}): not set; the doctor's own medicine`],
      verification: { verified: false, verifiedBy: null, verifiedOn: null, valuesHash: null },
    }
    r.verification = verified(ValuesHash.rule(r))
    return r
  }
  const fixed = (mg: number, fromMonths: number): DoseRule['dose'] =>
    // a fixed dose is one age band from that age on
    ({ type: 'fixed_age_band', bands: [{ minAgeMonths: fromMonths, maxAgeMonths: null, doseMg: mg }] })
  if (i.basis === 'fixed') return { drug, product, rules: [rule('usual', 'Usual dose', fixed(i.fixedMg as number, 0), null, null)] }
  const v = i.mgPerKg as number
  const byWeight: DoseRule['dose'] = i.basis === 'dose'
    ? { type: 'mg_per_kg_dose', mgPerKgDose: { min: v, max: v } }
    : { type: 'mg_per_kg_day', mgPerKgDay: { min: v, max: v } }
  if (!switches(i)) return { drug, product, rules: [rule('usual', 'Usual dose', byWeight, null, null)] }
  // Split by age: by weight under the age, the fixed dose from it. The wizard picks the one for
  // the child's age (ruleForAge in screen/state.ts).
  const y = i.switchAgeYears as number
  return {
    drug, product,
    rules: [
      rule('under', `Under ${years(y)}`, byWeight, null, y * 12),
      rule('from', `${years(y)} and over`, fixed(i.switchFixedMg as number, y * 12), y * 12, null),
    ],
  }
}

export const emptyCustomInput = (): CustomMedicineInput => ({
  genericName: '', brandNames: '', isAntiInfective: false, form: 'liquid', strengthMg: null, perMl: null, scored: false,
  basis: 'dose', mgPerKg: null, fixedMg: null, switchToFixed: false, switchAgeYears: null, switchFixedMg: null, intervalHours: 0, maxDoseMg: null, maxDailyMg: null, days: null, notDangerous: false,
})
