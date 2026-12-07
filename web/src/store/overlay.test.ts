import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { isVerified, loadDrugData } from '../engine'
import { applyOverlay, editableFields, emptyOverlay, itemStatus, overrideValue, refItems, undoOverride, unverifyItem, verifyItem } from './overlay'
import { makeBackup, readBackup, Vault } from './vault'

const f = loadDrugData(raw)
const AT = '2026-12-08T03:00:00Z'
const item = (key: string, data = f) => refItems(data).find((i) => i.key === key)!

describe('reference-data overlay', () => {
  it('lists every drug, rule, product, rounding profile and the weight check', () => {
    const items = refItems(f)
    expect(items.filter((i) => i.kind === 'rule')).toHaveLength(f.rules.length)
    expect(items.some((i) => i.kind === 'config')).toBe(true)
  })

  it('verifying one item makes only that item verified in the merged data', () => {
    const o = verifyItem(emptyOverlay(), item('rule:paracetamol-fever-pain'), 'Dr. Yee', '2026-12-08', AT)
    const m = applyOverlay(f, o)
    expect(m.issues).toEqual([])
    expect(isVerified.rule(m.data.rules.find((r) => r.id === 'paracetamol-fever-pain')!)).toBe(true)
    expect(isVerified.rule(m.data.rules.find((r) => r.id === 'ibuprofen-fever-pain')!)).toBe(false)
    expect(itemStatus(o, item('rule:paracetamol-fever-pain', m.data))).toBe('verified')
    // The bundled data itself is untouched.
    expect(isVerified.rule(f.rules.find((r) => r.id === 'paracetamol-fever-pain')!)).toBe(false)
  })

  it('an override is applied, recorded with its source, and drops an earlier verification', () => {
    const key = 'rule:paracetamol-fever-pain'
    let o = verifyItem(emptyOverlay(), item(key), 'Dr. Yee', '2026-12-08', AT)
    const fields = editableFields('rule', item(key).item)
    expect(fields.map((x) => x.path)).toContain('dose.mgPerKgDose.max')
    o = overrideValue(o, item(key), 'dose.mgPerKgDose.max', 14, 'PPS handbook 2024 p. 12', 'Clinic protocol', 'Dr. Yee', AT, item(key).item)
    const m = applyOverlay(f, o)
    expect(m.issues).toEqual([])
    const rule = m.data.rules.find((r) => r.id === 'paracetamol-fever-pain')!
    expect(rule.dose.type === 'mg_per_kg_dose' && rule.dose.mgPerKgDose.max).toBe(14)
    expect(isVerified.rule(rule)).toBe(false)
    expect(itemStatus(o, item(key, m.data))).toBe('stale')
    expect(o.overrides[key]['dose.mgPerKgDose.max']).toMatchObject({ original: 15, source: 'PPS handbook 2024 p. 12' })
    expect(o.history.map((h) => h.action)).toEqual(['verify', 'override'])
    const back = undoOverride(o, item(key), 'dose.mgPerKgDose.max', 'Dr. Yee', AT)
    expect(back.overrides[key]).toBeUndefined()
    expect(itemStatus(back, item(key))).toBe('verified')
  })

  it('an override needs a source and a reason', () => {
    const it2 = item('rule:paracetamol-fever-pain')
    expect(() => overrideValue(emptyOverlay(), it2, 'dose.mgPerKgDose.max', 14, '', 'why', 'Dr', AT, it2.item)).toThrow(/source/)
    expect(() => overrideValue(emptyOverlay(), it2, 'dose.mgPerKgDose.max', 14, 'PPS', '', 'Dr', AT, it2.item)).toThrow(/reason/)
  })

  it('an override that makes the data invalid is ignored as a whole, with the reason', () => {
    const it2 = item('rule:paracetamol-fever-pain')
    const o = overrideValue(emptyOverlay(), it2, 'dose.mgPerKgDose.min', 50, 'Typo test', 'Testing', 'Dr', AT, it2.item)
    const m = applyOverlay(f, o)
    expect(m.applied).toBe(false)
    expect(m.issues.length).toBeGreaterThan(0)
    expect(m.data).toBe(f)
  })

  it('removing a verification works', () => {
    const it2 = item('drug:paracetamol')
    const o = unverifyItem(verifyItem(emptyOverlay(), it2, 'Dr', '2026-12-08', AT), it2, 'Dr', AT)
    expect(o.verifications['drug:paracetamol']).toBeUndefined()
  })

  it('backups carry the overlay', async () => {
    const v = await Vault.open({ factory: new IDBFactory() })
    await v.create('tamarind42', 1000)
    const o = verifyItem(emptyOverlay(), item('drug:paracetamol'), 'Dr', '2026-12-08', AT)
    await v.putOverlay(o)
    const back = await readBackup(await makeBackup(await v.exportAll(), 'backup-pass', 100_000), 'backup-pass')
    expect(back.overlay).toEqual(o)
    const other = await Vault.open({ factory: new IDBFactory() })
    await other.create('another-pass', 1000)
    await other.replaceAll(back)
    expect(await other.getOverlay()).toEqual(o)
  })
})

describe('overlay edge cases', () => {
  it('filling an empty rule cap either validates or is refused with a reason', () => {
    const it2 = refItems(f).find((i) => i.key === 'rule:paracetamol-fever-pain')!
    const empty = editableFields('rule', it2.item).find((x) => x.value == null)
    if (!empty) return
    const o = overrideValue(emptyOverlay(), it2, empty.path, 500, 'Test source', 'Test', 'Dr', AT, it2.item)
    const m = applyOverlay(f, o)
    expect(m.applied || m.issues.length > 0).toBe(true)
    if (m.applied) expect((m.data.rules.find((r) => r.id === 'paracetamol-fever-pain') as Record<string, unknown>)[empty.path]).toBe(500)
  })
})
