// The doctor's verifications and overrides of the reference data (M7).
//
// drugs.json is bundled and read-only on the phone, so these live in the vault as an overlay
// that is merged over the bundled data. The merged data is checked with the same validator as
// the bundle; if it fails, the overlay is ignored and the error is shown.
//
// - A verification stores the values hash at the time. If any value later changes (an
//   override, or a new bundled data version), the hash no longer matches and the item is
//   unverified again automatically (engine/verification.ts).
// - An override is a number the doctor types, with its source and reason. The app never
//   proposes a value.
// - Prescriptions already issued are frozen copies and are not affected.

import { z } from 'zod'
import { DoseRuleSchema, DrugSchema, ProductSchema, validate, ValuesHash, type DrugDataFile } from '../engine'
import type { CustomMedicine } from './customMedicine'

export type ItemKind = 'drug' | 'product' | 'rule' | 'profile' | 'config'
const CONFIG_ID = 'weight_check'

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const OverrideSchema = z.object({
  value: z.number().finite(),
  original: z.number().nullable(),
  source: z.string().min(3),
  reason: z.string().min(3),
  by: z.string(),
  at: z.string(),
})
export type Override = z.infer<typeof OverrideSchema>

export const OverlaySchema = z.object({
  verifications: z.record(z.string(), z.object({ verifiedBy: z.string().min(1), verifiedOn: isoDate, valuesHash: z.string().regex(/^[0-9a-f]{64}$/) })),
  overrides: z.record(z.string(), z.record(z.string(), OverrideSchema)),
  history: z.array(z.object({
    at: z.string(),
    by: z.string(),
    action: z.enum(['verify', 'unverify', 'override', 'undo_override', 'add_medicine', 'remove_medicine']),
    key: z.string(),
    detail: z.string(),
  })),
  /** The doctor's own medicines (customMedicine.ts). Optional so older overlays still read. */
  custom: z.object({ drugs: z.array(DrugSchema), products: z.array(ProductSchema), rules: z.array(DoseRuleSchema) }).optional(),
})
export type Overlay = z.infer<typeof OverlaySchema>
export const emptyOverlay = (): Overlay => ({ verifications: {}, overrides: {}, history: [] })

export interface RefItem {
  kind: ItemKind
  key: string
  id: string
  label: string
  /** Drug this belongs to (for grouping), if any. */
  drugId: string | null
  item: Record<string, unknown>
}

export function refItems(f: DrugDataFile): RefItem[] {
  const drugName = (id: string) => f.drugs.find((d) => d.id === id)?.genericName ?? id
  return [
    ...f.drugs.map((d) => ({ kind: 'drug' as const, key: `drug:${d.id}`, id: d.id, label: d.genericName, drugId: d.id, item: d })),
    ...f.rules.map((r) => ({ kind: 'rule' as const, key: `rule:${r.id}`, id: r.id, label: `${drugName(r.drugId)}: ${r.indication}`, drugId: r.drugId, item: r })),
    ...f.products.map((p) => ({ kind: 'product' as const, key: `product:${p.id}`, id: p.id, label: `${drugName(p.drugId)} ${p.labelText}`, drugId: p.drugId, item: p })),
    ...f.roundingProfiles.map((p) => ({ kind: 'profile' as const, key: `profile:${p.id}`, id: p.id, label: `Rounding: ${p.name}`, drugId: null, item: p })),
    { kind: 'config' as const, key: `config:${CONFIG_ID}`, id: CONFIG_ID, label: 'Weight-for-age check', drugId: null, item: f.weightCheck },
  ] as RefItem[]
}

export function hashOfItem(kind: ItemKind, item: unknown): string {
  switch (kind) {
    case 'drug': return ValuesHash.drug(item as never)
    case 'product': return ValuesHash.product(item as never)
    case 'rule': return ValuesHash.rule(item as never)
    case 'profile': return ValuesHash.profile(item as never)
    case 'config': return ValuesHash.config(item as never)
  }
}

const SKIP = new Set(['verification', 'todos', 'notes', 'reference', 'id', 'drugId', 'roundingProfileId'])
/** Rule fields that may be null in the bundle but can be filled in by an override. */
const RULE_NULLABLE = ['maxDoseMg', 'maxDailyMg', 'maxMgPerKgDay', 'adultMaxDoseMg', 'adultMaxDailyMg', 'minAgeMonths', 'maxAgeMonths', 'minWeightKg', 'maxWeightKg']

/** Every number the doctor may override, as dotted paths. */
export function editableFields(kind: ItemKind, item: Record<string, unknown>): { path: string; value: number | null }[] {
  const out: { path: string; value: number | null }[] = []
  const walk = (v: unknown, path: string[]) => {
    if (typeof v === 'number') out.push({ path: path.join('.'), value: v })
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, String(i)]))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (!(path.length === 0 && SKIP.has(k))) walk(x, [...path, k])
  }
  walk(item, [])
  if (kind === 'rule') for (const k of RULE_NULLABLE) if (item[k] == null) out.push({ path: k, value: null })
  return out
}

export function getPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o != null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj)
}

function setPath(obj: Record<string, unknown>, path: string, value: number): boolean {
  const keys = path.split('.')
  let o: unknown = obj
  for (const k of keys.slice(0, -1)) {
    if (o == null || typeof o !== 'object') return false
    o = (o as Record<string, unknown>)[k]
  }
  if (o == null || typeof o !== 'object') return false
  const last = keys.at(-1)!
  const cur = (o as Record<string, unknown>)[last]
  if (cur !== undefined && cur !== null && typeof cur !== 'number') return false
  ;(o as Record<string, unknown>)[last] = value
  return true
}

const findItem = (f: DrugDataFile, key: string): Record<string, unknown> | null => {
  const [kind, ...rest] = key.split(':')
  const id = rest.join(':')
  switch (kind) {
    case 'drug': return f.drugs.find((x) => x.id === id) ?? null
    case 'product': return f.products.find((x) => x.id === id) ?? null
    case 'rule': return f.rules.find((x) => x.id === id) ?? null
    case 'profile': return (f.roundingProfiles.find((x) => x.id === id) as Record<string, unknown> | undefined) ?? null
    case 'config': return id === CONFIG_ID ? (f.weightCheck as unknown as Record<string, unknown>) : null
    default: return null
  }
}

export type MergeResult = { data: DrugDataFile; issues: string[]; applied: boolean }

/** Bundled data with the overlay applied, or the bundled data unchanged (with the reasons) if
 *  the result would not pass validation. */
export function applyOverlay(base: DrugDataFile, overlay: Overlay | null): MergeResult {
  if (!overlay || (!Object.keys(overlay.overrides).length && !Object.keys(overlay.verifications).length && !overlay.custom?.drugs.length)) return { data: base, issues: [], applied: false }
  const f = structuredClone(base)
  const issues: string[] = []
  if (overlay.custom) {
    f.drugs.push(...structuredClone(overlay.custom.drugs))
    f.products.push(...structuredClone(overlay.custom.products))
    f.rules.push(...structuredClone(overlay.custom.rules))
  }
  for (const [key, fields] of Object.entries(overlay.overrides)) {
    const item = findItem(f, key)
    if (!item) {
      issues.push(`Override for ${key}: that item is no longer in the reference data.`)
      continue
    }
    for (const [path, o] of Object.entries(fields)) if (!setPath(item, path, o.value)) issues.push(`Override ${key} ${path}: that value cannot be set.`)
  }
  for (const [key, v] of Object.entries(overlay.verifications)) {
    const item = findItem(f, key)
    // An item that disappeared from a new bundle simply has nothing to verify.
    if (item) item.verification = { verified: true, verifiedBy: v.verifiedBy, verifiedOn: v.verifiedOn, valuesHash: v.valuesHash }
  }
  issues.push(...validate(f))
  return issues.length ? { data: base, issues, applied: false } : { data: f, issues: [], applied: true }
}

/** Status of one item in the merged data. */
export function itemStatus(overlay: Overlay | null, it: RefItem): 'verified' | 'stale' | 'unverified' {
  const v = overlay?.verifications[it.key]
  if (!v) return 'unverified'
  return v.valuesHash === hashOfItem(it.kind, it.item) ? 'verified' : 'stale'
}

// MARK: edits (pure: overlay in, overlay out)

const log = (o: Overlay, by: string, action: Overlay['history'][number]['action'], key: string, detail: string, at: string): Overlay['history'] =>
  [...o.history, { at, by, action, key, detail }]

export function verifyItem(o: Overlay, it: RefItem, by: string, today: string, at: string): Overlay {
  const valuesHash = hashOfItem(it.kind, it.item)
  return { ...o, verifications: { ...o.verifications, [it.key]: { verifiedBy: by, verifiedOn: today, valuesHash } }, history: log(o, by, 'verify', it.key, `hash ${valuesHash.slice(0, 12)}`, at) }
}

export function unverifyItem(o: Overlay, it: RefItem, by: string, at: string): Overlay {
  const { [it.key]: _gone, ...rest } = o.verifications
  return { ...o, verifications: rest, history: log(o, by, 'unverify', it.key, '', at) }
}

export function overrideValue(o: Overlay, it: RefItem, path: string, value: number, source: string, reason: string, by: string, at: string, baseItem: Record<string, unknown>): Overlay {
  if (!Number.isFinite(value)) throw new Error('Enter a number.')
  if (source.trim().length < 3) throw new Error('Name the source of this value.')
  if (reason.trim().length < 3) throw new Error('Give a reason for the change.')
  const orig = getPath(baseItem, path)
  const original = typeof orig === 'number' ? orig : null
  const fields = { ...(o.overrides[it.key] ?? {}), [path]: { value, original, source: source.trim(), reason: reason.trim(), by, at } }
  return {
    ...o,
    overrides: { ...o.overrides, [it.key]: fields },
    history: log(o, by, 'override', it.key, `${path}: ${original ?? 'empty'} → ${value} (${source.trim()})`, at),
  }
}

export function undoOverride(o: Overlay, it: RefItem, path: string, by: string, at: string): Overlay {
  const { [path]: _gone, ...fields } = o.overrides[it.key] ?? {}
  const overrides = { ...o.overrides }
  if (Object.keys(fields).length) overrides[it.key] = fields
  else delete overrides[it.key]
  return { ...o, overrides, history: log(o, by, 'undo_override', it.key, path, at) }
}

export function addCustomMedicine(o: Overlay, m: CustomMedicine, by: string, at: string): Overlay {
  const c = o.custom ?? { drugs: [], products: [], rules: [] }
  return {
    ...o,
    custom: { drugs: [...c.drugs, m.drug], products: [...c.products, m.product], rules: [...c.rules, ...m.rules] },
    // Entered by the doctor, so checked by the doctor: the same record a "verify" would leave.
    verifications: {
      ...o.verifications,
      ...Object.fromEntries(([[`drug:${m.drug.id}`, m.drug], [`product:${m.product.id}`, m.product], ...m.rules.map((r) => [`rule:${r.id}`, r] as const)] as const).map(([k, it]) => [
        k, { verifiedBy: it.verification.verifiedBy ?? by, verifiedOn: it.verification.verifiedOn ?? at.slice(0, 10), valuesHash: it.verification.valuesHash ?? '' },
      ])),
    },
    history: log(o, by, 'add_medicine', `drug:${m.drug.id}`, `${m.drug.genericName} ${m.product.labelText}`, at),
  }
}

export function removeCustomMedicine(o: Overlay, drugId: string, by: string, at: string): Overlay {
  const c = o.custom ?? { drugs: [], products: [], rules: [] }
  const name = c.drugs.find((d) => d.id === drugId)?.genericName ?? drugId
  return {
    ...o,
    custom: { drugs: c.drugs.filter((d) => d.id !== drugId), products: c.products.filter((p) => p.drugId !== drugId), rules: c.rules.filter((r) => r.drugId !== drugId) },
    verifications: Object.fromEntries(Object.entries(o.verifications).filter(([k]) => ![`drug:${drugId}`, ...c.products.filter((p) => p.drugId === drugId).map((p) => `product:${p.id}`), ...c.rules.filter((r) => r.drugId === drugId).map((r) => `rule:${r.id}`)].includes(k))),
    history: log(o, by, 'remove_medicine', `drug:${drugId}`, name, at),
  }
}
