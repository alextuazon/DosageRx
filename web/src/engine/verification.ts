// Values hash, verification status and lookups. Port of Verification.swift.
//
// An item counts as verified only if `verified` is true AND the stored valuesHash equals
// the hash of its current values. Any edit to a value makes the hashes differ, so the item
// silently drops back to unverified. Notes, TODOs and the verification block itself are left
// out of the hash, so editing a note does not reset verification.
//
// Canonical form (this is what M7 will write into values_hash):
//   SHA-256, lowercase hex, of the UTF-8 JSON of the decoded item (camelCase keys) with
//   - verification replaced by the unverified block, todos [] and notes [] (where present)
//   - object keys sorted at every level
//   - null / undefined fields dropped (as Swift's encoder omits nil optionals)
//   - numbers as JavaScript prints them (JSON.stringify)
// It is NOT the same as the Swift app's hash; nothing was ever verified with that one.

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import type { Patient } from './measurement'
import type { DoseRequest } from './calculator'
import {
  UNVERIFIED,
  type DoseRule,
  type Drug,
  type DrugDataFile,
  type FrequencyOption,
  type Product,
  type RoundingProfile,
  type Verification,
  type WeightCheckConfig,
} from './schema'

export function canonicalJSON(value: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm)
    if (v !== null && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const k of Object.keys(v).sort()) {
        const x = (v as Record<string, unknown>)[k]
        if (x === null || x === undefined) continue
        out[k] = norm(x)
      }
      return out
    }
    return v
  }
  return JSON.stringify(norm(value))
}

function hash(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(canonicalJSON(value))))
}

export const ValuesHash = {
  drug: (d: Drug) => hash({ ...d, verification: UNVERIFIED, todos: [], notes: [] }),
  product: (p: Product) => hash({ ...p, verification: UNVERIFIED, todos: [] }),
  rule: (r: DoseRule) => hash({ ...r, verification: UNVERIFIED, todos: [], notes: [] }),
  profile: (p: RoundingProfile) => hash({ ...p, verification: UNVERIFIED, todos: [] }),
  config: (c: WeightCheckConfig) => hash({ ...c, verification: UNVERIFIED, todos: [] }),
}

/** True only if marked verified and the hash matches the item's current values. */
export function verificationIsValid(v: Verification, currentHash: string): boolean {
  return v.verified && v.verifiedBy != null && v.verifiedOn != null && v.valuesHash === currentHash
}

export const isVerified = {
  drug: (d: Drug) => verificationIsValid(d.verification, ValuesHash.drug(d)),
  product: (p: Product) => verificationIsValid(p.verification, ValuesHash.product(p)),
  rule: (r: DoseRule) => verificationIsValid(r.verification, ValuesHash.rule(r)),
  profile: (p: RoundingProfile) => verificationIsValid(p.verification, ValuesHash.profile(p)),
  config: (c: WeightCheckConfig) => verificationIsValid(c.verification, ValuesHash.config(c)),
}

// MARK: lookups

export const Lookup = {
  drug: (f: DrugDataFile, id: string) => f.drugs.find((d) => d.id === id) ?? null,
  product: (f: DrugDataFile, id: string) => f.products.find((p) => p.id === id) ?? null,
  rule: (f: DrugDataFile, id: string) => f.rules.find((r) => r.id === id) ?? null,
  roundingProfile: (f: DrugDataFile, id: string) => f.roundingProfiles.find((p) => p.id === id) ?? null,
  productsForDrug: (f: DrugDataFile, id: string) => f.products.filter((p) => p.drugId === id),
  rulesForDrug: (f: DrugDataFile, id: string) => f.rules.filter((r) => r.drugId === id),
}

/** Builds a dose request from ids. Returns null if any id is unknown. */
export function buildRequest(
  f: DrugDataFile,
  p: Patient,
  ruleId: string,
  productId: string,
  chosenValue: number | null = null,
  frequency: FrequencyOption | null = null,
): DoseRequest | null {
  const rule = Lookup.rule(f, ruleId)
  const drug = rule && Lookup.drug(f, rule.drugId)
  const product = Lookup.product(f, productId)
  const rounding = product && Lookup.roundingProfile(f, product.roundingProfileId)
  if (!rule || !drug || !product || !rounding) return null
  return {
    patient: p,
    drug,
    rule,
    product,
    rounding,
    chosenValue,
    frequency,
    siblingProducts: Lookup.productsForDrug(f, drug.id),
    weightCheck: f.weightCheck,
  }
}
