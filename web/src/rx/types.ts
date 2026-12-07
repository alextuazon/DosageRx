// Prescription records: drafts (editable), finalized prescriptions (frozen), voids and the
// hash-chained log. Everything here is stored encrypted in the vault.
//
// A dangerous drug (RA 9165, `controlled` other than "none") can never be on an e-prescription.
// The schemas refuse it, so a restored or edited record cannot get round the block either.

import { z } from 'zod'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** The calculation an item came from, frozen when it was added. Kept for the record. */
export const RxCalcSchema = z.object({
  weightKg: z.number().positive(),
  ageYears: z.number().int().min(0),
  ageMonths: z.number().int().min(0).max(11),
  chosenValue: z.number().nullable(),
  chosenUnit: z.string().nullable(),
  isManual: z.boolean(),
  editedByDoctor: z.boolean(),
  calculatedQuantity: z.number(),
  exceedsCap: z.boolean(),
  exceedsRuleMaximum: z.boolean(),
  acknowledgedWarnings: z.array(z.string()),
  formula: z.array(z.string()),
  /** Written reason for an over-maximum, manual or edited dose. Logged, never printed. */
  overrideReason: z.string().nullable(),
})
export type RxCalc = z.infer<typeof RxCalcSchema>

export const RxItemSchema = z
  .object({
    id: z.string(),
    drugId: z.string(),
    genericName: z.string().min(1),
    controlled: z.string(),
    isAntiInfective: z.boolean(),
    productId: z.string(),
    /** Strength and dosage form as on the label, e.g. "250 mg/5 mL suspension". */
    productLabel: z.string().min(1),
    liquid: z.boolean(),
    ruleId: z.string(),
    indication: z.string(),
    /** Amount per dose: mL for liquids, tablets/capsules otherwise. */
    doseAmount: z.number().positive(),
    doseMg: z.number().positive(),
    strengthBasis: z.string(),
    dosesPerDay: z.number().int().positive(),
    frequencyLabel: z.string().min(1),
    durationDays: z.number().int().positive().nullable(),
    /** Total to dispense, confirmed by the doctor (mL or tablets). */
    totalQuantity: z.number().positive().nullable(),
    /** Doctor's extra instruction; never replaces the dose wording. */
    note: z.string(),
    calc: RxCalcSchema,
    /** True if any value it came from (drug, rule, product, rounding) is not physician-verified. */
    unverified: z.boolean(),
    /** Reference values the doctor had overridden when this was added (M7), for traceability. */
    overrides: z.array(z.object({ key: z.string(), path: z.string(), value: z.number(), source: z.string() })).default([]),
    dataVersion: z.string(),
    addedAt: z.string(),
  })
  .refine((i) => i.controlled === 'none', { message: 'Dangerous drugs (RA 9165) cannot be e-prescribed.' })
export type RxItem = z.infer<typeof RxItemSchema>

export const DraftSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  items: z.array(RxItemSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Draft = z.infer<typeof DraftSchema>

export const RxDoctorSchema = z.object({
  fullName: z.string().min(1),
  credentials: z.string(),
  prcLicenseNo: z.string().min(1),
  ptrNo: z.string(),
  s2LicenseNo: z.string(),
  clinicName: z.string(),
  clinicAddress: z.string().min(1),
  contact: z.string().min(1),
  signaturePng: z.string().regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
})
export type RxDoctor = z.infer<typeof RxDoctorSchema>

export const RxPatientSchema = z.object({
  id: z.string(),
  lastName: z.string().min(1),
  firstName: z.string().min(1),
  middleName: z.string(),
  birthDate: isoDate,
  sex: z.enum(['female', 'male']),
  address: z.string().min(1),
  ageYears: z.number().int().min(0),
  ageMonths: z.number().int().min(0).max(11),
  weightKg: z.number().positive(),
  weightDate: isoDate,
})
export type RxPatient = z.infer<typeof RxPatientSchema>

export const RxSchema = z
  .object({
    id: z.string(),
    /** Human serial, e.g. "2026-000042". */
    serial: z.string(),
    /** Random code a pharmacist can quote back to the clinic (and the QR in M6). */
    verificationCode: z.string().regex(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/),
    issuedAt: z.string(),
    issuedOn: isoDate,
    /** Anti-infective prescriptions are valid 7 days. null = no stated limit. */
    validUntil: isoDate.nullable(),
    doctor: RxDoctorSchema,
    patient: RxPatientSchema,
    items: z.array(RxItemSchema).min(1),
    usedUnverifiedData: z.boolean(),
    dataVersion: z.string(),
  })
  .refine((r) => r.items.every((i) => i.controlled === 'none'), { message: 'Dangerous drugs (RA 9165) cannot be e-prescribed.' })
  .refine((r) => !r.items.some((i) => i.isAntiInfective) || r.items.length === 1, {
    message: 'An antibiotic, anti-infective or antiviral must be the only drug on its prescription.',
  })
export type Rx = z.infer<typeof RxSchema>

export const VoidSchema = z.object({ rxId: z.string(), reason: z.string().min(3), at: z.string() })
export type Void = z.infer<typeof VoidSchema>

export const LogEntrySchema = z.object({
  seq: z.number().int().min(1),
  at: z.string(),
  type: z.enum(['finalize', 'void']),
  rxId: z.string(),
  /** SHA-256 of the canonical prescription (finalize) or void record (void). */
  recordHash: z.string().regex(/^[0-9a-f]{64}$/),
  prevHash: z.string().regex(/^[0-9a-f]{64}$/),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
})
export type LogEntry = z.infer<typeof LogEntrySchema>
