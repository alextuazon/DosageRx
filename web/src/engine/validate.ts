// Validation of the drug data file: value checks per item plus cross-reference checks.
// Returns human-readable problems; an empty list means the file is consistent.
// Port of DataValidation.swift. Pure functions: no UI, no storage.

import { decodeDrugData, isLiquid, type DoseRule, type Drug, type DrugDataFile, type Product, type Reference, type RoundingProfile, type ValueRange, type Verification, type WeightCheckConfig } from './schema'

export class DrugDataLoadError extends Error {
  readonly kind: 'decoding' | 'invalid'
  readonly issues: string[]
  constructor(kind: 'decoding' | 'invalid', issues: string[]) {
    super(kind === 'decoding'
      ? `drug data could not be read: ${issues.join('; ')}`
      : `drug data has ${issues.length} problem(s):\n${issues.join('\n')}`)
    this.kind = kind
    this.issues = issues
  }
}

/** Decode and validate. Throws if the file cannot be read or has any problem. The app must refuse to calculate with data that fails here. */
export function loadDrugData(raw: unknown): DrugDataFile {
  let file: DrugDataFile
  try {
    file = decodeDrugData(raw)
  } catch (e) {
    throw new DrugDataLoadError('decoding', [String(e instanceof Error ? e.message : e)])
  }
  const issues = validate(file)
  if (issues.length) throw new DrugDataLoadError('invalid', issues)
  return file
}

/** Every problem found in the file. Empty = valid. */
export function validate(d: DrugDataFile): string[] {
  const v = new Validator()
  v.checkFile(d)
  return v.issues
}

/** Fields of a rule that may be null only if a TODO names them: (JSON field name, is null). */
function nullableFields(r: DoseRule): [string, boolean][] {
  return [
    ['max_dose_mg', r.maxDoseMg == null],
    ['max_daily_mg', r.maxDailyMg == null],
    ['max_mg_per_kg_day', r.maxMgPerKgDay == null],
    ['adult_max_dose_mg', r.adultMaxDoseMg == null],
    ['adult_max_daily_mg', r.adultMaxDailyMg == null],
    ['min_age_months', r.minAgeMonths == null],
  ]
}

/** Field names tagged in "TODO(a, b, c): ..." notes. */
export function todoFields(todos: string[]): Set<string> {
  const fields = new Set<string>()
  for (const todo of todos) {
    if (!todo.startsWith('TODO(')) continue
    const close = todo.indexOf(')')
    if (close < 0) continue
    for (const part of todo.slice(5, close).split(',')) {
      const t = part.trim()
      if (t) fields.add(t)
    }
  }
  return fields
}

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const SEMVER_RE = /^\d+\.\d+\.\d+$/

class Validator {
  issues: string[] = []

  fail(where: string, msg: string) {
    this.issues.push(`${where}: ${msg}`)
  }

  // primitives

  id(where: string, id: string) {
    if (!ID_RE.test(id)) this.fail(where, `id "${id}" must be lowercase-kebab-case`)
  }

  positive(where: string, field: string, value: number | null | undefined) {
    if (value == null) return
    if (!Number.isFinite(value) || value <= 0) this.fail(where, `${field} must be a positive number, got ${value}`)
  }

  range(where: string, field: string, r: ValueRange | null | undefined) {
    if (!r) return
    this.positive(where, `${field}.min`, r.min)
    this.positive(where, `${field}.max`, r.max)
    if (r.min > r.max) this.fail(where, `${field} min ${r.min} > max ${r.max}`)
  }

  isoDate(where: string, field: string, s: string | null | undefined) {
    if (s == null) return
    if (!DATE_RE.test(s)) this.fail(where, `${field} must be YYYY-MM-DD, got "${s}"`)
  }

  reference(where: string, r: Reference) {
    if (!r.name.trim()) this.fail(where, 'reference.name is empty')
    if (r.url != null) {
      let ok = false
      try {
        ok = new URL(r.url).protocol.startsWith('http')
      } catch {
        ok = false
      }
      if (!ok) this.fail(where, `reference.url "${r.url}" is not an http(s) URL`)
    }
  }

  verification(where: string, v: Verification) {
    this.isoDate(where, 'verification.verified_on', v.verifiedOn)
    if (v.verified && (v.verifiedBy == null || v.verifiedOn == null || v.valuesHash == null)) {
      this.fail(where, 'verified item needs verified_by, verified_on and values_hash')
    }
  }

  /** A null value must carry a TODO naming the field as an exact token in "TODO(a, b): ...". */
  requireTodo(where: string, todos: string[], field: string) {
    if (!todoFields(todos).has(field)) this.fail(where, `${field} is null but no TODO mentions "${field}"`)
  }

  duplicates(name: string, ids: string[]) {
    const seen = new Set<string>()
    for (const id of ids) {
      if (seen.has(id)) this.fail(name, `duplicate id "${id}"`)
      seen.add(id)
    }
  }

  // file

  checkFile(d: DrugDataFile) {
    if (d.schemaVersion !== 1) this.fail('file', `unsupported schema_version ${d.schemaVersion}`)
    if (!SEMVER_RE.test(d.dataVersion)) this.fail('file', 'data_version must be MAJOR.MINOR.PATCH')
    this.isoDate('file', 'generated_on', d.generatedOn)
    if (!d.disclaimer) this.fail('file', 'disclaimer is empty')
    for (const [name, count] of [['drugs', d.drugs.length], ['products', d.products.length],
      ['rounding_profiles', d.roundingProfiles.length], ['rules', d.rules.length]] as const) {
      if (count === 0) this.fail('file', `${name} is empty`)
    }

    this.checkWeight(d.weightCheck)
    this.duplicates('drugs', d.drugs.map((x) => x.id))
    this.duplicates('products', d.products.map((x) => x.id))
    this.duplicates('rounding_profiles', d.roundingProfiles.map((x) => x.id))
    this.duplicates('rules', d.rules.map((x) => x.id))

    const drugIds = new Set(d.drugs.map((x) => x.id))
    const profiles = new Map<string, RoundingProfile>()
    for (const p of d.roundingProfiles) if (!profiles.has(p.id)) profiles.set(p.id, p)
    const clavDrugs = new Set(d.rules.filter((r) => r.clavulanateLimit != null).map((r) => r.drugId))

    for (const drug of d.drugs) this.checkDrug(drug, d)
    for (const p of d.roundingProfiles) this.checkProfile(p)
    for (const p of d.products) this.checkProduct(p, drugIds, profiles, clavDrugs)
    for (const r of d.rules) this.checkRule(r, drugIds)
  }

  checkWeight(c: WeightCheckConfig) {
    const w = 'weight_check'
    this.reference(w, c.reference)
    this.verification(w, c.verification)
    if (c.reference.url == null) this.requireTodo(w, c.todos, 'reference.url')
    if (c.minAgeMonths < 0 || c.minAgeMonths >= c.maxAgeMonths) this.fail(w, 'age range must be 0 <= min < max')
    this.positive(w, 'implausible_low_ratio', c.implausibleLowRatio)
    if (!(c.implausibleLowRatio < 1 && 1 < c.heavyRatio && c.heavyRatio <= c.implausibleHighRatio)) {
      this.fail(w, 'ratios must satisfy implausible_low < 1 < heavy <= implausible_high')
    }
  }

  checkDrug(drug: Drug, d: DrugDataFile) {
    const w = `drug ${drug.id}`
    this.id(w, drug.id)
    this.verification(w, drug.verification)
    if (!drug.genericName) this.fail(w, 'generic_name is empty')
    if (drug.renallyCleared == null) this.requireTodo(w, drug.todos, 'renally_cleared')
    if (!d.rules.some((r) => r.drugId === drug.id)) this.fail(w, 'has no dose rule')
    if (!d.products.some((p) => p.drugId === drug.id)) this.fail(w, 'has no product')
  }

  checkProfile(profile: RoundingProfile) {
    const w = `rounding_profile ${profile.id}`
    this.id(w, profile.id)
    this.reference(w, profile.reference)
    this.verification(w, profile.verification)
    if (profile.kind === 'volume') {
      const tiers = profile.tiers
      if (tiers.length === 0) {
        this.fail(w, 'needs at least one tier')
        return
      }
      for (const t of tiers) {
        this.positive(w, 'tier.step_ml', t.stepMl)
        this.positive(w, 'tier.max_ml', t.maxMl)
      }
      if (tiers[tiers.length - 1].maxMl != null) this.fail(w, 'last tier must have max_ml null (no upper bound)')
      for (let i = 1; i < tiers.length; i++) {
        const prev = tiers[i - 1].maxMl
        if (prev == null) {
          this.fail(w, 'only the last tier may have max_ml null')
          continue
        }
        const cur = tiers[i].maxMl
        if (cur != null && cur <= prev) this.fail(w, 'tier max_ml must increase')
      }
    } else {
      this.positive(w, 'scored_step', profile.scoredStep)
      this.positive(w, 'unscored_step', profile.unscoredStep)
    }
  }

  checkProduct(p: Product, drugIds: Set<string>, profiles: Map<string, RoundingProfile>, clavDrugs: Set<string>) {
    const w = `product ${p.id}`
    this.id(w, p.id)
    this.verification(w, p.verification)
    if (!drugIds.has(p.drugId)) this.fail(w, `unknown drug_id "${p.drugId}"`)
    if (!p.labelText) this.fail(w, 'label_text is empty')
    if (!p.strengthBasis) this.fail(w, 'strength_basis is empty')

    if (p.strength.kind === 'per_volume') {
      this.positive(w, 'strength.amount_mg', p.strength.amountMg)
      this.positive(w, 'strength.per_ml', p.strength.perMl)
      if (!isLiquid(p.form)) this.fail(w, 'tablet/capsule form needs per_unit strength')
      if (p.scored != null) this.fail(w, 'scored must be null for liquids')
    } else {
      this.positive(w, 'strength.amount_mg', p.strength.amountMg)
      if (isLiquid(p.form)) this.fail(w, 'liquid form needs per_volume strength')
      if (p.scored == null) this.fail(w, 'scored must be true/false for tablets/capsules')
    }

    const profile = profiles.get(p.roundingProfileId)
    if (profile) {
      const ok = (p.strength.kind === 'per_volume' && profile.kind === 'volume') || (p.strength.kind === 'per_unit' && profile.kind === 'unit')
      if (!ok) this.fail(w, `rounding profile "${p.roundingProfileId}" is the wrong kind for this form`)
    } else {
      this.fail(w, `unknown rounding_profile_id "${p.roundingProfileId}"`)
    }

    this.positive(w, 'clavulanate_mg', p.clavulanateMg)
    if (clavDrugs.has(p.drugId) && p.clavulanateMg == null) this.fail(w, 'drug has a clavulanate limit, so clavulanate_mg is required')
    if (!clavDrugs.has(p.drugId) && p.clavulanateMg != null) this.fail(w, 'clavulanate_mg set on a drug with no clavulanate limit')
    if (p.fdaRegistration == null) this.requireTodo(w, p.todos, 'fda_registration')
  }

  checkRule(r: DoseRule, drugIds: Set<string>) {
    const w = `rule ${r.id}`
    this.id(w, r.id)
    this.verification(w, r.verification)
    this.reference(w, r.reference)
    if (!drugIds.has(r.drugId)) this.fail(w, `unknown drug_id "${r.drugId}"`)
    if (!r.indication) this.fail(w, 'indication is empty')
    if (r.frequencyOptions.length === 0) this.fail(w, 'needs at least one frequency option')
    for (const f of r.frequencyOptions) {
      if (f.dosesPerDay < 1) this.fail(w, 'doses_per_day must be >= 1')
      this.range(w, 'interval_hours', f.intervalHours)
    }

    for (const [field, value] of [['max_dose_mg', r.maxDoseMg], ['max_daily_mg', r.maxDailyMg],
      ['max_mg_per_kg_day', r.maxMgPerKgDay], ['adult_max_dose_mg', r.adultMaxDoseMg],
      ['adult_max_daily_mg', r.adultMaxDailyMg], ['min_weight_kg', r.minWeightKg],
      ['max_weight_kg', r.maxWeightKg]] as const) {
      this.positive(w, field, value)
    }
    this.range(w, 'duration_days', r.durationDays)
    {
      const d = r.dose
      const range = d.type === 'mg_per_kg_dose' ? d.mgPerKgDose : d.type === 'mg_per_kg_day' ? d.mgPerKgDay : d.type === 'bsa' ? d.mgPerM2Dose : null
      if (r.defaultValue != null && (!range || r.defaultValue < range.min || r.defaultValue > range.max))
        this.fail(w, `default_value ${r.defaultValue} is outside the dose range`)
      if (range && range.min < range.max && r.defaultValue == null) this.fail(w, 'needs a default_value (the dose has a range)')
      const dd = r.durationDays
      if (r.defaultDurationDays != null && (!dd || r.defaultDurationDays < dd.min || r.defaultDurationDays > dd.max))
        this.fail(w, `default_duration_days ${r.defaultDurationDays} is outside duration_days`)
    }
    if (r.clavulanateLimit) {
      this.positive(w, 'clavulanate_limit.max_mg_per_kg_day', r.clavulanateLimit.maxMgPerKgDay)
      this.positive(w, 'clavulanate_limit.max_mg_day', r.clavulanateLimit.maxMgDay)
    }

    for (const [field, isNull] of nullableFields(r)) if (isNull) this.requireTodo(w, r.todos, field)
    if (r.reference.url == null) this.requireTodo(w, r.todos, 'reference.url')

    if (r.minAgeMonths != null && r.minAgeMonths < 0) this.fail(w, 'min_age_months must be >= 0')
    if (r.minAgeMonths != null && r.maxAgeMonths != null && r.minAgeMonths >= r.maxAgeMonths) this.fail(w, 'min_age_months must be < max_age_months')
    if (r.minWeightKg != null && r.maxWeightKg != null && r.minWeightKg >= r.maxWeightKg) this.fail(w, 'min_weight_kg must be < max_weight_kg')

    const d = r.dose
    switch (d.type) {
      case 'mg_per_kg_dose': {
        const rg = d.mgPerKgDose
        this.range(w, 'mg_per_kg_dose', rg)
        // mg/kg/dose x doses/day must not exceed the mg/kg/day cap (catches dose/day mix-ups in the data).
        if (r.maxMgPerKgDay != null) {
          for (const f of r.frequencyOptions) {
            if (rg.max * f.dosesPerDay > r.maxMgPerKgDay) {
              this.fail(w, `${rg.max} mg/kg/dose x ${f.dosesPerDay} = ${rg.max * f.dosesPerDay} mg/kg/day exceeds max_mg_per_kg_day ${r.maxMgPerKgDay}`)
            }
          }
        }
        break
      }
      case 'mg_per_kg_day':
        this.range(w, 'mg_per_kg_day', d.mgPerKgDay)
        if (r.maxMgPerKgDay != null && d.mgPerKgDay.max > r.maxMgPerKgDay) this.fail(w, 'mg_per_kg_day max exceeds max_mg_per_kg_day')
        break
      case 'bsa':
        this.range(w, 'mg_per_m2_dose', d.mgPerM2Dose)
        break
      case 'fixed_age_band': {
        const bands = d.bands
        if (bands.length === 0) this.fail(w, 'fixed_age_band needs at least one band')
        for (const b of bands) {
          this.positive(w, 'band.dose_mg', b.doseMg)
          if (b.minAgeMonths < 0) this.fail(w, 'band min_age_months must be >= 0')
          if (b.maxAgeMonths != null && b.minAgeMonths >= b.maxAgeMonths) this.fail(w, 'band min_age_months must be < max_age_months')
        }
        for (let i = 1; i < bands.length; i++) {
          const prevMax = bands[i - 1].maxAgeMonths
          if (prevMax == null || bands[i].minAgeMonths < prevMax) this.fail(w, 'age bands must be sorted and must not overlap')
        }
        if (r.maxDailyMg != null) {
          for (const b of bands) {
            for (const f of r.frequencyOptions) {
              if (b.doseMg * f.dosesPerDay > r.maxDailyMg) {
                this.fail(w, `band from ${b.minAgeMonths} months: ${b.doseMg} mg x ${f.dosesPerDay}/day exceeds max_daily_mg ${r.maxDailyMg}`)
              }
            }
          }
        }
        break
      }
    }
  }
}
