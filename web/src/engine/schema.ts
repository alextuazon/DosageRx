// Models for the versioned drug data file (data/drugs.json), decoded strictly with zod.
// Port of DrugData.swift. Field names are camelCase (the JSON is snake_case; keys are
// converted before parsing, like Swift's convertFromSnakeCase). Enum values are not converted.
//
// Units, everywhere:
//   - mass in mg (zinc: mg of ELEMENTAL zinc; co-amoxiclav: mg of AMOXICILLIN)
//   - volume in mL
//   - age in whole months
//   - weight in kg
//
// Swift Optionals are `.nullish()` here; null and a missing key mean the same thing.

import { z } from 'zod'

const num = z.number().refine(Number.isFinite, 'must be a finite number')
const int = z.number().int()
const optStr = z.string().nullish()
const optNum = num.nullish()
const optInt = int.nullish()

/** A min...max range. min == max means a single value. */
export const ValueRangeSchema = z.object({ min: num, max: num })
export type ValueRange = z.infer<typeof ValueRangeSchema>

/** Where a value came from. `url` is null when the source has no public link (needs a TODO). */
export const ReferenceSchema = z.object({ name: z.string(), url: optStr, section: optStr })
export type Reference = z.infer<typeof ReferenceSchema>

/** Physician verification. `valuesHash` ties verification to the item's current values. */
export const VerificationSchema = z.object({
  verified: z.boolean(),
  verifiedBy: optStr,
  verifiedOn: optStr,
  valuesHash: optStr,
})
export type Verification = z.infer<typeof VerificationSchema>
export const UNVERIFIED: Verification = { verified: false, verifiedBy: null, verifiedOn: null, valuesHash: null }

// MARK: drugs

/**
 * RA 9165 class, using the PNF 8th ed. legend. Anything other than "none" can NEVER be
 * issued as an e-prescription. A1 = Yellow Rx; S2_personalized and A2 = personalized Rx with S2.
 */
export const ControlledClassSchema = z.enum(['none', 'A1', 'S2_personalized', 'A2'])
export type ControlledClass = z.infer<typeof ControlledClassSchema>

export const DrugSchema = z.object({
  id: z.string(),
  genericName: z.string(),
  brandNames: z.array(z.string()),
  synonyms: z.array(z.string()),
  drugClass: z.string(),
  /** Antibiotic, anti-infective or antiviral: one drug per e-Rx, valid 7 days. */
  isAntiInfective: z.boolean(),
  controlled: ControlledClassSchema,
  /** null = not yet set (TODO). The kidney warning treats null as "unknown, check". */
  renallyCleared: z.boolean().nullish(),
  verification: VerificationSchema,
  inPnf: z.boolean(),
  pnfFlags: z.array(z.string()),
  notes: z.array(z.string()),
  todos: z.array(z.string()),
})
export type Drug = z.infer<typeof DrugSchema>

// MARK: products

export const ProductFormSchema = z.enum([
  'suspension', 'syrup', 'drops', 'solution', 'tablet', 'capsule', 'chewable_tablet', 'dispersible_tablet',
])
export type ProductForm = z.infer<typeof ProductFormSchema>
export const isLiquid = (f: ProductForm): boolean =>
  f === 'suspension' || f === 'syrup' || f === 'drops' || f === 'solution'

export const StrengthSchema = z.discriminatedUnion('kind', [
  /** `amountMg` of the strength basis in `perMl` mL (e.g. 120 mg per 5 mL). */
  z.object({ kind: z.literal('per_volume'), amountMg: num, perMl: num }),
  /** `amountMg` in one tablet or capsule. */
  z.object({ kind: z.literal('per_unit'), amountMg: num }),
])
export type Strength = z.infer<typeof StrengthSchema>
/** mg per mL for liquids; null for tablets/capsules. */
export const mgPerMl = (s: Strength): number | null => (s.kind === 'per_volume' ? s.amountMg / s.perMl : null)

export const ProductSchema = z.object({
  id: z.string(),
  drugId: z.string(),
  form: ProductFormSchema,
  /** Strength exactly as written on the label / in the PNF. */
  labelText: z.string(),
  /** What `strength.amountMg` measures: "paracetamol", "amoxicillin", "elemental zinc", ... */
  strengthBasis: z.string(),
  strength: StrengthSchema,
  /** Co-amoxiclav only: mg of clavulanic acid in the same amount (perMl mL or one unit). */
  clavulanateMg: optNum,
  /** Tablets only: true if scored so it can be halved. null for liquids. */
  scored: z.boolean().nullish(),
  inPnf: z.boolean(),
  pnfEdition: optStr,
  fdaRegistration: optStr,
  roundingProfileId: z.string(),
  verification: VerificationSchema,
  todos: z.array(z.string()),
})
export type Product = z.infer<typeof ProductSchema>
/** Amoxicillin : clavulanate ratio (e.g. 7 for 7:1). null if not a clavulanate product. */
export const clavulanateRatio = (p: Product): number | null =>
  p.clavulanateMg != null && p.clavulanateMg > 0 ? p.strength.amountMg / p.clavulanateMg : null

// MARK: rounding

/** First tier whose upper bound contains the raw volume; maxMl null = no upper bound. */
export const VolumeTierSchema = z.object({ maxMl: optNum, maxInclusive: z.boolean(), stepMl: num })
export type VolumeTier = z.infer<typeof VolumeTierSchema>

export const VolumeRoundingSchema = z.object({
  kind: z.literal('volume'),
  id: z.string(),
  name: z.string(),
  tiers: z.array(VolumeTierSchema),
  reference: ReferenceSchema,
  verification: VerificationSchema,
  todos: z.array(z.string()),
})
export type VolumeRounding = z.infer<typeof VolumeRoundingSchema>

export const UnitRoundingSchema = z.object({
  kind: z.literal('unit'),
  id: z.string(),
  name: z.string(),
  /** Smallest fraction of a tablet allowed when the product is scored (e.g. 0.5). */
  scoredStep: num,
  /** Step when not scored (normally 1 = whole tablets only). */
  unscoredStep: num,
  reference: ReferenceSchema,
  verification: VerificationSchema,
  todos: z.array(z.string()),
})
export type UnitRounding = z.infer<typeof UnitRoundingSchema>

export const RoundingProfileSchema = z.discriminatedUnion('kind', [VolumeRoundingSchema, UnitRoundingSchema])
export type RoundingProfile = z.infer<typeof RoundingProfileSchema>

// MARK: dose rules

export const FrequencyOptionSchema = z.object({
  label: z.string(),
  dosesPerDay: int,
  intervalHours: ValueRangeSchema,
})
export type FrequencyOption = z.infer<typeof FrequencyOptionSchema>

export const AgeBandSchema = z.object({
  minAgeMonths: int,
  /** Exclusive upper bound. null = no upper bound. */
  maxAgeMonths: optInt,
  doseMg: num,
})
export type AgeBand = z.infer<typeof AgeBandSchema>

/**
 * The four rule types are kept strictly apart so mg/kg/dose and mg/kg/day can never be
 * mixed up: each carries its own, differently named value.
 */
export const RuleDoseSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mg_per_kg_dose'), mgPerKgDose: ValueRangeSchema }),
  z.object({ type: z.literal('mg_per_kg_day'), mgPerKgDay: ValueRangeSchema }),
  z.object({ type: z.literal('fixed_age_band'), bands: z.array(AgeBandSchema) }),
  /** Body-surface-area based (Mosteller). No v1 drug uses it. */
  z.object({ type: z.literal('bsa'), mgPerM2Dose: ValueRangeSchema }),
])
export type RuleDose = z.infer<typeof RuleDoseSchema>

export const ClavulanateLimitSchema = z.object({ maxMgPerKgDay: num, maxMgDay: num })
export type ClavulanateLimit = z.infer<typeof ClavulanateLimitSchema>

export const AgeWarningSchema = z.object({ belowAgeMonths: int, message: z.string() })
export type AgeWarning = z.infer<typeof AgeWarningSchema>

export const DoseRuleSchema = z.object({
  id: z.string(),
  drugId: z.string(),
  indication: z.string(),
  dose: RuleDoseSchema,
  frequencyOptions: z.array(FrequencyOptionSchema),
  // Caps. null = not known yet; the data file must carry a TODO naming the field.
  maxDoseMg: optNum,
  maxDailyMg: optNum,
  maxMgPerKgDay: optNum,
  adultMaxDoseMg: optNum,
  adultMaxDailyMg: optNum,
  /** Co-amoxiclav: clavulanic acid limit (both apply; the lower wins). */
  clavulanateLimit: ClavulanateLimitSchema.nullish(),
  // Who may receive it. minAgeMonths and minWeightKg are HARD blocks.
  minAgeMonths: optInt,
  maxAgeMonths: optInt,
  minWeightKg: optNum,
  /** Above this weight the rule does not apply (warning). */
  maxWeightKg: optNum,
  ageWarnings: z.array(AgeWarningSchema),
  durationDays: ValueRangeSchema.nullish(),
  /** Starting mg/kg (or mg/m²) value used when the dose has a range. Must lie inside the range.
   *  Placeholder picks until the teacher's / Doc Yee's values replace them. */
  defaultValue: optNum,
  /** Starting number of days when duration_days is a range. Must lie inside it. */
  defaultDurationDays: optInt,
  reference: ReferenceSchema,
  notes: z.array(z.string()),
  todos: z.array(z.string()),
  verification: VerificationSchema,
})
export type DoseRule = z.infer<typeof DoseRuleSchema>

// MARK: weight-for-age plausibility check

/** ratio = actual weight / expected weight for age. APLS: <12 m 0.5×m+4; 1–5 y 2×y+8; 6–12 y 3×y+7. */
export const WeightCheckConfigSchema = z.object({
  method: z.enum(['apls_age_formula']),
  minAgeMonths: int,
  /** Exclusive. Above this age the check is skipped. */
  maxAgeMonths: int,
  implausibleLowRatio: num,
  implausibleHighRatio: num,
  heavyRatio: num,
  reference: ReferenceSchema,
  verification: VerificationSchema,
  todos: z.array(z.string()),
})
export type WeightCheckConfig = z.infer<typeof WeightCheckConfigSchema>

// MARK: the whole file

export const DrugDataFileSchema = z.object({
  schemaVersion: int,
  dataVersion: z.string(),
  generatedOn: z.string(),
  disclaimer: z.string(),
  weightCheck: WeightCheckConfigSchema,
  drugs: z.array(DrugSchema),
  products: z.array(ProductSchema),
  roundingProfiles: z.array(RoundingProfileSchema),
  rules: z.array(DoseRuleSchema),
})
export type DrugDataFile = z.infer<typeof DrugDataFileSchema>

/** snake_case -> camelCase for object keys only (values untouched), recursively. */
export function camelKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(camelKeys)
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      out[k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase())] = camelKeys(v)
    }
    return out
  }
  return value
}

/** Strict decode of the raw parsed JSON (snake_case). Throws a zod error on any mismatch. */
export function decodeDrugData(raw: unknown): DrugDataFile {
  return DrugDataFileSchema.parse(camelKeys(raw))
}
