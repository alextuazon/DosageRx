// Prescription rules, as pure functions: turning a confirmed dose into a frozen item, the
// "right child" check, generated directions, suggested totals and the finalize checks.
// None of these ever suggests a drug.

import {
  electronicRxCheck,
  fmt,
  isLiquid,
  isVerified,
  Lookup,
  unitName,
  type ConfirmedDose,
  type DrugDataFile,
  type ProductForm,
} from '../engine'
import { number, valueRange, wholeNumber, type Inputs } from '../screen/state'
import { ageFromBirthDate, isValidDate } from '../store/age'
import { latestWeight, type Doctor, type Patient } from '../store/types'
import type { Draft, Rx, RxItem, RxPatient } from './types'

/** Anti-infective e-prescriptions are valid 1 week (FDA Circular 2020-007, COVID-era; current
 *  status unconfirmed, applied as the cautious choice). Counted inclusive of the issue day:
 *  issued 8 Dec, valid until 14 Dec. */
export const ANTI_INFECTIVE_VALID_DAYS = 7

/** True when the doctor must write a reason before this dose goes on a prescription. */
export const needsOverrideReason = (c: ConfirmedDose): boolean =>
  c.finalExceedsCap || c.finalExceedsRuleMaximum || c.calculated.isManual || c.editedByDoctor

// MARK: right child

export type PatientMatch =
  | { ok: true; weightKg: number; weightDate: string; ageYears: number; ageMonths: number }
  | { ok: false; kind: 'noPatient' | 'noWeight' | 'badBirthDate' | 'weight' | 'age'; message: string; typedKg?: number }

/** The dose may only go on this patient's prescription if it was calculated with their latest
 *  weight and their age today. Otherwise a retyped weight or age would be issued under their name. */
export function patientMatch(i: Inputs, p: Patient | null | undefined, today: string): PatientMatch {
  if (!i.patientId || !p || p.id !== i.patientId) return { ok: false, kind: 'noPatient', message: 'Choose the saved patient this dose is for.' }
  const w = latestWeight(p)
  const typedKg = number(i.weightText)
  if (!w) return { ok: false, kind: 'noWeight', message: `${p.firstName} has no saved weight. Save today's weight first.`, typedKg: typedKg ?? undefined }
  const age = ageFromBirthDate(p.birthDate, today)
  if (!age) return { ok: false, kind: 'badBirthDate', message: `${p.firstName}'s birth date is not valid. Fix it in Patients.` }
  if (typedKg == null || Math.abs(typedKg - w.kg) > 1e-9)
    return {
      ok: false,
      kind: 'weight',
      message: `The dose used ${typedKg == null ? 'no' : fmt(typedKg)} kg but ${p.firstName}'s latest weight is ${fmt(w.kg)} kg (${w.date}).`,
      typedKg: typedKg ?? undefined,
    }
  const y = wholeNumber(i.yearsText), m = wholeNumber(i.monthsText)
  const years = y === 'invalid' ? -1 : (y ?? 0), months = m === 'invalid' ? -1 : (m ?? 0)
  if (years !== age.years || months !== age.months)
    return { ok: false, kind: 'age', message: `The dose used age ${years} y ${months} mo but ${p.firstName} is ${age.years} y ${age.months} mo today. Use the patient's age.` }
  return { ok: true, weightKg: w.kg, weightDate: w.date, ageYears: age.years, ageMonths: age.months }
}

// MARK: building an item

export type AddResult = { ok: true; item: RxItem } | { ok: false; message: string }

export function makeItem(
  f: DrugDataFile,
  i: Inputs,
  c: ConfirmedDose,
  match: Extract<PatientMatch, { ok: true }>,
  overrideReason: string | null,
  now: Date,
  id: string,
  overrides: RxItem['overrides'] = [],
): AddResult {
  const r = c.calculated
  const drug = i.drugId ? Lookup.drug(f, i.drugId) : null
  const rule = Lookup.rule(f, r.ruleId)
  const product = Lookup.product(f, r.productId)
  if (!drug || !rule || !product || rule.drugId !== drug.id || product.drugId !== drug.id) return { ok: false, message: 'The dose does not match the chosen drug. Recalculate.' }
  const rx = electronicRxCheck(drug)
  if (rx.kind === 'blocked') return { ok: false, message: rx.message }
  const reason = overrideReason?.trim() ?? ''
  if (needsOverrideReason(c) && reason.length < 3) return { ok: false, message: 'Write a short reason for this dose first.' }
  const profile = Lookup.roundingProfile(f, product.roundingProfileId)
  const unverified =
    !isVerified.drug(drug) || !isVerified.rule(rule) || !isVerified.product(product) || !profile || !isVerified.profile(profile) || !isVerified.config(f.weightCheck)
  const durationDays = r.durationDays && r.durationDays.min === r.durationDays.max ? r.durationDays.min : null
  const vr = valueRange(rule)
  const item: RxItem = {
    id,
    drugId: drug.id,
    genericName: drug.genericName,
    controlled: drug.controlled,
    isAntiInfective: drug.isAntiInfective,
    productId: product.id,
    productLabel: product.labelText,
    liquid: isLiquid(product.form),
    ruleId: rule.id,
    indication: rule.indication,
    doseAmount: c.finalQuantity,
    doseMg: c.finalMgPerDose,
    strengthBasis: r.strengthBasis,
    dosesPerDay: r.dosesPerDay,
    frequencyLabel: r.frequencyLabel,
    durationDays,
    totalQuantity: null,
    note: '',
    calc: {
      weightKg: match.weightKg,
      ageYears: match.ageYears,
      ageMonths: match.ageMonths,
      chosenValue: r.isManual ? null : number(i.chosenValueText),
      chosenUnit: r.isManual ? null : (vr?.unit ?? null),
      isManual: r.isManual,
      editedByDoctor: c.editedByDoctor,
      calculatedQuantity: r.quantity.kind === 'volume' ? r.quantity.ml : r.quantity.count,
      exceedsCap: c.finalExceedsCap,
      exceedsRuleMaximum: c.finalExceedsRuleMaximum,
      acknowledgedWarnings: [...c.acknowledgedWarnings].sort(),
      formula: [...r.formula],
      overrideReason: needsOverrideReason(c) ? reason : null,
    },
    unverified,
    overrides: overrides.filter((o) => [`drug:${drug.id}`, `rule:${rule.id}`, `product:${product.id}`, `profile:${product.roundingProfileId}`, 'config:weight_check'].includes(o.key)),
    dataVersion: f.dataVersion,
    addedAt: now.toISOString(),
  }
  item.totalQuantity = suggestedTotal(item)
  return { ok: true, item }
}

/** Can this item join the draft? One drug once; an anti-infective must be alone. */
export function canAddToDraft(d: Draft, item: RxItem): { ok: true } | { ok: false; message: string; separate: boolean } {
  if (d.items.some((x) => x.drugId === item.drugId)) return { ok: false, message: `${item.genericName} is already on this prescription. Remove it first to change the dose.`, separate: false }
  if (d.items.length && (item.isAntiInfective || d.items.some((x) => x.isAntiInfective)))
    return {
      ok: false,
      message: 'An antibiotic, anti-infective or antiviral must be the only drug on its prescription. Start a separate prescription for it.',
      separate: true,
    }
  return { ok: true }
}

// MARK: wording

function amountWords(amount: number, liquid: boolean, form: ProductForm | null): string {
  if (liquid) return `${fmt(amount)} mL`
  const name = form ? unitName(form) : 'tablet'
  return `${fmt(amount)} ${amount <= 1 ? name : `${name}s`}`
}

export const doseWords = (i: RxItem, f?: DrugDataFile): string => {
  const form = f ? (Lookup.product(f, i.productId)?.form ?? null) : null
  return `${amountWords(i.doseAmount, i.liquid, form)} (${fmt(i.doseMg)} mg${i.strengthBasis && i.strengthBasis.toLowerCase() !== i.genericName.toLowerCase() ? ` ${i.strengthBasis}` : ''})`
}

/** Directions generated only from the frozen dose. The doctor's note is added after, never mixed in. */
export function directions(i: RxItem, f?: DrugDataFile): string {
  const days = i.durationDays ? ` for ${i.durationDays} day${i.durationDays === 1 ? '' : 's'}` : ''
  return `Give ${doseWords(i, f)} by mouth ${i.frequencyLabel}${days}.`
}

export const totalWords = (i: RxItem, f?: DrugDataFile): string => {
  if (i.totalQuantity == null) return '—'
  const form = f ? (Lookup.product(f, i.productId)?.form ?? null) : null
  return amountWords(i.totalQuantity, i.liquid, form)
}

/** Dose × doses per day × days, rounded UP (whole mL, whole tablets). null without a duration. */
export function suggestedTotal(i: Pick<RxItem, 'doseAmount' | 'dosesPerDay' | 'durationDays' | 'liquid'>): number | null {
  if (!i.durationDays) return null
  const raw = i.doseAmount * i.dosesPerDay * i.durationDays
  return Math.ceil(raw - 1e-9)
}

// MARK: finalize

export interface FinalizeCheck {
  blocking: string[]
  warnings: string[]
}

const MAX_AGE_YEARS = 18

export function finalizeCheck(f: DrugDataFile, d: Draft, doctor: Doctor | null, p: Patient | null, today: string): FinalizeCheck {
  const blocking: string[] = []
  const warnings: string[] = []
  // Doctor
  if (!doctor) blocking.push('Fill in your details in Profile.')
  else {
    if (!doctor.fullName.trim()) blocking.push('Profile: your full name is missing.')
    if (!doctor.prcLicenseNo.trim()) blocking.push('Profile: your PRC license number is missing.')
    if (!doctor.clinicAddress.trim()) blocking.push('Profile: the clinic address is missing.')
    if (!doctor.contact.trim()) blocking.push('Profile: the clinic contact number is missing (pharmacies call it to check).')
    if (!doctor.signaturePng) blocking.push('Profile: draw your signature.')
    if (!doctor.ptrNo.trim()) warnings.push('Your PTR number is empty. Add it in Profile if it applies to you.')
  }
  // Patient
  if (!p) blocking.push('The patient for this prescription was deleted.')
  else {
    if (!p.lastName.trim() || !p.firstName.trim()) blocking.push("The patient's full name is missing.")
    if (!p.address.trim()) blocking.push("The patient's address is missing.")
    const age = isValidDate(p.birthDate) ? ageFromBirthDate(p.birthDate, today) : null
    if (!age) blocking.push("The patient's birth date is not valid.")
    else if (age.years > MAX_AGE_YEARS) blocking.push(`DosageRx is for children (0 to 18). This patient is ${age.years}.`)
    const w = latestWeight(p)
    if (!w) blocking.push('The patient has no saved weight.')
    // Every dose must have been calculated with today's patient details.
    for (const it of d.items) {
      if (w && Math.abs(it.calc.weightKg - w.kg) > 1e-9)
        blocking.push(`${it.genericName}: calculated for ${fmt(it.calc.weightKg)} kg, but the latest weight is ${fmt(w.kg)} kg. Remove it and recalculate.`)
      if (age && (it.calc.ageYears !== age.years || it.calc.ageMonths !== age.months))
        blocking.push(`${it.genericName}: calculated for age ${it.calc.ageYears} y ${it.calc.ageMonths} mo, but the patient is now ${age.years} y ${age.months} mo. Remove it and recalculate.`)
    }
  }
  // Items
  if (!d.items.length) blocking.push('Add at least one medicine.')
  if (d.items.some((i) => i.isAntiInfective) && d.items.length > 1)
    blocking.push('An antibiotic, anti-infective or antiviral must be the only drug on its prescription.')
  for (const it of d.items) {
    const drug = Lookup.drug(f, it.drugId)
    // Check against the current data too, in case a drug was reclassified after it was added.
    if (it.controlled !== 'none' || (drug && drug.controlled !== 'none'))
      blocking.push(`${it.genericName} is a dangerous drug (RA 9165) and cannot be e-prescribed. Use the DOH special prescription form.`)
    if (it.totalQuantity == null || !(it.totalQuantity > 0)) blocking.push(`${it.genericName}: enter the total quantity to dispense.`)
    if (it.isAntiInfective && !it.durationDays) blocking.push(`${it.genericName}: enter the number of days.`)
    if (it.durationDays != null) {
      const rule = Lookup.rule(f, it.ruleId)
      const r = rule?.durationDays
      if (r && (it.durationDays < r.min || it.durationDays > r.max))
        warnings.push(`${it.genericName}: ${it.durationDays} days is outside the reference's ${r.min === r.max ? r.min : `${r.min} to ${r.max}`} days.`)
      const min = it.doseAmount * it.dosesPerDay * it.durationDays
      if (it.totalQuantity != null && it.totalQuantity + 1e-9 < min)
        warnings.push(`${it.genericName}: ${fmt(it.totalQuantity)} is less than the ${fmt(min)} the full course needs.`)
    }
    if (it.unverified) warnings.push(`${it.genericName}: the reference values are not yet verified by you. The prescription will be marked as using unverified data.`)
  }
  return { blocking: [...new Set(blocking)], warnings: [...new Set(warnings)] }
}

// MARK: building the prescription

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 32 symbols: no I, O, 0, 1

/** 8 random symbols as XXXX-XXXX. 32 divides 256, so taking the low 5 bits is unbiased. */
export function verificationCode(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const b = rand(8)
  const s = [...b].map((x) => CODE_ALPHABET[x & 31]).join('')
  return `${s.slice(0, 4)}-${s.slice(4)}`
}

export const addDays = (iso: string, days: number): string => {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + days))
  return t.toISOString().slice(0, 10)
}

export function buildRx(args: {
  f: DrugDataFile
  draft: Draft
  doctor: Doctor
  patient: Patient
  today: string
  now: Date
  id: string
  serialNo: number
  code: string
}): Rx {
  const { draft, doctor, patient: p, today, now } = args
  const w = latestWeight(p)!
  const age = ageFromBirthDate(p.birthDate, today)!
  const patient: RxPatient = {
    id: p.id,
    lastName: p.lastName.trim(),
    firstName: p.firstName.trim(),
    middleName: p.middleName.trim(),
    birthDate: p.birthDate,
    sex: p.sex,
    address: p.address.trim(),
    ageYears: age.years,
    ageMonths: age.months,
    weightKg: w.kg,
    weightDate: w.date,
  }
  const anti = draft.items.some((i) => i.isAntiInfective)
  return {
    id: args.id,
    serial: `${today.slice(0, 4)}-${String(args.serialNo).padStart(6, '0')}`,
    verificationCode: args.code,
    issuedAt: now.toISOString(),
    issuedOn: today,
    validUntil: anti ? addDays(today, ANTI_INFECTIVE_VALID_DAYS - 1) : null,
    doctor: {
      fullName: doctor.fullName.trim(),
      credentials: doctor.credentials.trim(),
      prcLicenseNo: doctor.prcLicenseNo.trim(),
      ptrNo: doctor.ptrNo.trim(),
      s2LicenseNo: doctor.s2LicenseNo.trim(),
      clinicName: doctor.clinicName.trim(),
      clinicAddress: doctor.clinicAddress.trim(),
      contact: doctor.contact.trim(),
      signaturePng: doctor.signaturePng!,
    },
    patient,
    items: draft.items.map((i) => ({ ...i })),
    usedUnverifiedData: draft.items.some((i) => i.unverified),
    dataVersion: args.f.dataVersion,
  }
}
