import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { loadDrugData, type DrugDataFile } from '../engine'
import { chooseDrug, chooseRule, confirmDose, emptyState, setFinalQuantity, setInput, toggleAck, view, withPatient, type ScreenState } from '../screen/state'
import { openDb, StorageConflict } from '../store/db'
import { emptyDoctor, type Doctor, type Patient } from '../store/types'
import { makeBackup, readBackup, Vault } from '../store/vault'
import { compareLogs, GENESIS_HASH, hashOf, nextEntry, shortHash, verifyChain } from './chain'
import {
  addDays,
  buildRx,
  canAddToDraft,
  directions,
  finalizeCheck,
  makeItem,
  needsOverrideReason,
  patientMatch,
  suggestedTotal,
  totalWords,
  verificationCode,
} from './rules'
import { DraftSchema, RxItemSchema, RxSchema, type Draft, type LogEntry, type RxItem } from './types'

const f = loadDrugData(raw)
const TODAY = '2026-12-08'
const NOW = new Date('2026-12-08T03:00:00Z')
const IT = 1000

const ana: Patient = {
  id: 'ana', lastName: 'Aquino', firstName: 'Ana', middleName: 'Reyes', birthDate: '2024-06-10', sex: 'female',
  address: 'Quezon City', weights: [{ date: '2026-12-01', kg: 12 }], consent: { date: '2026-12-01', by: 'parent' },
  createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z',
}
const doctor: Doctor = {
  ...emptyDoctor(), fullName: 'Dr. Yee', prcLicenseNo: '0123456', ptrNo: '998877', clinicName: 'Clinic', clinicAddress: 'Manila',
  contact: '0917 000 0000', signaturePng: 'data:image/png;base64,iVBORw0KGgo=',
}

/** Patient picked, then a drug dosed and confirmed. */
function dosed(drugId: string, productId: string, value: string, data: DrugDataFile = f, p: Patient = ana, ruleId?: string): ScreenState {
  let s = withPatient(data, emptyState, p, TODAY)
  s = chooseDrug(data, s, drugId)
  if (ruleId) s = chooseRule(data, s, ruleId)
  s = setInput(s, 'productId', productId)
  s = setInput(s, 'chosenValueText', value)
  const rule = view(data, s).rule!
  if (!s.inputs.frequency) s = setInput(s, 'frequency', rule.frequencyOptions[0])
  for (const w of view(data, s).result!.warnings) s = toggleAck(data, s, w.code)
  return confirmDose(data, s)
}

const amoxDose = () => dosed('amoxicillin', 'amoxicillin-susp-250-per-5', '45', f, ana, 'amoxicillin-cap-standard')

function itemFor(s: ScreenState, data: DrugDataFile = f, p: Patient = ana, reason: string | null = null): RxItem {
  const m = patientMatch(s.inputs, p, TODAY)
  if (!m.ok) throw new Error(m.message)
  const r = makeItem(data, s.inputs, view(data, s).confirmed!, m, reason, NOW, `it-${s.inputs.drugId}`)
  if (!r.ok) throw new Error(r.message)
  return r.item
}

const draftOf = (...items: RxItem[]): Draft => ({ id: 'd1', patientId: 'ana', items, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() })

function paraItem(): RxItem {
  const it = itemFor(dosed('paracetamol', 'paracetamol-syrup-120-per-5', '15'))
  return { ...it, totalQuantity: 60 }
}

describe('right child', () => {
  it('passes when weight and age are the patient\'s own', () => {
    const s = withPatient(f, emptyState, ana, TODAY)
    expect(patientMatch(s.inputs, ana, TODAY)).toMatchObject({ ok: true, weightKg: 12, ageYears: 2, ageMonths: 5 })
  })
  it('blocks without a saved patient', () => {
    expect(patientMatch(setInput(emptyState, 'weightText', '12').inputs, null, TODAY)).toMatchObject({ ok: false, kind: 'noPatient' })
  })
  it('blocks a retyped weight', () => {
    const s = setInput(withPatient(f, emptyState, ana, TODAY), 'weightText', '13')
    expect(patientMatch(s.inputs, ana, TODAY)).toMatchObject({ ok: false, kind: 'weight', typedKg: 13 })
  })
  it('blocks a retyped age', () => {
    const s = setInput(withPatient(f, emptyState, ana, TODAY), 'yearsText', '3')
    expect(patientMatch(s.inputs, ana, TODAY)).toMatchObject({ ok: false, kind: 'age' })
  })
  it('blocks when the selected id is a different patient', () => {
    const s = withPatient(f, emptyState, ana, TODAY)
    expect(patientMatch(s.inputs, { ...ana, id: 'other' }, TODAY)).toMatchObject({ ok: false, kind: 'noPatient' })
  })
  it('blocks a patient with no weight', () => {
    const s = withPatient(f, emptyState, ana, TODAY)
    expect(patientMatch(s.inputs, { ...ana, weights: [] }, TODAY)).toMatchObject({ ok: false, kind: 'noWeight' })
  })
})

describe('items', () => {
  it('freezes the confirmed dose and generates directions from it', () => {
    const it = paraItem()
    expect(it.genericName).toBe('Paracetamol')
    expect(it.doseAmount).toBe(7.5)
    expect(it.doseMg).toBe(180)
    expect(it.unverified).toBe(true)
    expect(it.calc).toMatchObject({ weightKg: 12, chosenValue: 15, overrideReason: null })
    expect(directions(it, f)).toBe('Give 7.5 mL (180 mg) by mouth every 6 hours (max 4 doses in 24 h).')
    expect(RxItemSchema.parse(it)).toBeTruthy()
  })

  it('keeps the capsule unit in saved prescriptions when the product is removed', () => {
    const it = { ...paraItem(), productId: 'my-removed-product', productLabel: '100 mg capsule',
      liquid: false, doseAmount: 1, doseMg: 100, strengthBasis: 'paracetamol', totalQuantity: 7 }
    expect(directions(it, f)).toContain('Give 1 capsule (100 mg)')
    expect(totalWords(it, f)).toBe('7 capsules')
  })

  it('an edited dose no longer needs a written reason; one given is kept with the item', () => {
    let s = dosed('paracetamol', 'paracetamol-syrup-120-per-5', '15')
    s = confirmDose(f, setFinalQuantity(f, s, '10'))
    const c = view(f, s).confirmed!
    expect(needsOverrideReason(c)).toBe(true)
    const m = patientMatch(s.inputs, ana, TODAY)
    if (!m.ok) throw new Error()
    const none = makeItem(f, s.inputs, c, m, null, NOW, 'x')
    expect(none.ok && none.item.calc.overrideReason).toBe(null)
    expect(none.ok && none.item.calc.editedByDoctor).toBe(true)
    const r = makeItem(f, s.inputs, c, m, 'Rounded up to a full cup', NOW, 'x')
    expect(r.ok && r.item.calc.overrideReason).toBe('Rounded up to a full cup')
    expect(r.ok && r.item.doseAmount).toBe(10)
  })

  it('a dangerous drug cannot be added, finalized or even parsed', () => {
    const data: DrugDataFile = { ...f, drugs: f.drugs.map((d) => (d.id === 'paracetamol' ? { ...d, controlled: 'A1' as const } : d)) }
    const s = dosed('paracetamol', 'paracetamol-syrup-120-per-5', '15', data)
    const m = patientMatch(s.inputs, ana, TODAY)
    if (!m.ok) throw new Error()
    const r = makeItem(data, s.inputs, view(data, s).confirmed!, m, null, NOW, 'x')
    expect(r.ok).toBe(false)
    expect(!r.ok && r.message).toMatch(/dangerous drug/)
    expect(!r.ok && r.message).not.toMatch(/instead|try|consider/i)
    // A tampered item is refused by the schema and by the finalize check.
    const bad = { ...paraItem(), controlled: 'A1' }
    expect(RxItemSchema.safeParse(bad).success).toBe(false)
    expect(finalizeCheck(data, draftOf(paraItem()), doctor, ana, TODAY).blocking.join()).toMatch(/dangerous drug/)
  })

  it('an antibiotic shares the prescription with other medicines; the same drug cannot go on twice', () => {
    const amox = { ...itemFor(amoxDose()), durationDays: 7, totalQuantity: 100 }
    expect(canAddToDraft(draftOf(paraItem()), amox)).toEqual({ ok: true })
    expect(canAddToDraft(draftOf(amox), paraItem())).toEqual({ ok: true })
    expect(canAddToDraft(draftOf(paraItem()), paraItem())).toMatchObject({ ok: false, message: expect.stringMatching(/already on this prescription/) })
    expect(finalizeCheck(f, draftOf(paraItem(), amox), doctor, ana, TODAY).blocking.join()).not.toMatch(/only drug/)
  })

  it('suggested total rounds up and needs a duration', () => {
    expect(suggestedTotal({ doseAmount: 7.5, dosesPerDay: 3, durationDays: 7, liquid: true })).toBe(158)
    expect(suggestedTotal({ doseAmount: 0.5, dosesPerDay: 2, durationDays: 5, liquid: false })).toBe(5)
    expect(suggestedTotal({ doseAmount: 5, dosesPerDay: 4, durationDays: null, liquid: true })).toBeNull()
  })
})

describe('finalize check', () => {
  it('passes a complete prescription, with an unverified-data warning', () => {
    const c = finalizeCheck(f, draftOf(paraItem()), doctor, ana, TODAY)
    expect(c.blocking).toEqual([])
    expect(c.warnings.join()).toMatch(/not yet verified/)
  })
  it('requires doctor details and a signature; PTR only warns', () => {
    const c = finalizeCheck(f, draftOf(paraItem()), { ...doctor, prcLicenseNo: '', signaturePng: null, ptrNo: '' }, ana, TODAY)
    expect(c.blocking.join()).toMatch(/PRC/)
    expect(c.blocking.join()).toMatch(/signature/)
    expect(c.warnings.join()).toMatch(/PTR/)
  })
  it('requires a total quantity and, for anti-infectives, days', () => {
    expect(finalizeCheck(f, draftOf({ ...paraItem(), totalQuantity: null }), doctor, ana, TODAY).blocking.join()).toMatch(/total quantity/)
    const amox = itemFor(amoxDose())
    expect(finalizeCheck(f, draftOf({ ...amox, durationDays: null, totalQuantity: 100 }), doctor, ana, TODAY).blocking.join()).toMatch(/number of days/)
  })
  it('blocks when the patient\'s weight changed after the dose was added', () => {
    const heavier = { ...ana, weights: [...ana.weights, { date: TODAY, kg: 12.4 }] }
    expect(finalizeCheck(f, draftOf(paraItem()), doctor, heavier, TODAY).blocking.join()).toMatch(/recalculate/)
  })
  it('blocks a patient over 18', () => {
    expect(finalizeCheck(f, draftOf(paraItem()), doctor, { ...ana, birthDate: '2000-01-01' }, TODAY).blocking.join()).toMatch(/children/)
  })
  it('builds a frozen prescription; anti-infectives get a valid-until date', () => {
    const rx = buildRx({ f, draft: draftOf(paraItem()), doctor, patient: ana, today: TODAY, now: NOW, id: 'r1', serialNo: 42, code: 'ABCD-EFGH' })
    expect(rx).toMatchObject({ serial: '2026-000042', validUntil: null, usedUnverifiedData: true })
    expect(rx.patient).toMatchObject({ ageYears: 2, ageMonths: 5, weightKg: 12 })
    expect(RxSchema.parse(rx)).toBeTruthy()
    const amox = { ...itemFor(amoxDose()), durationDays: 7, totalQuantity: 100 }
    expect(buildRx({ f, draft: draftOf(amox), doctor, patient: ana, today: TODAY, now: NOW, id: 'r2', serialNo: 1, code: 'ABCD-EFGH' }).validUntil).toBe('2026-12-14')
    const both = buildRx({ f, draft: draftOf(paraItem(), amox), doctor, patient: ana, today: TODAY, now: NOW, id: 'r3', serialNo: 2, code: 'ABCD-EFGH' })
    expect(RxSchema.safeParse(both).success).toBe(true)
    expect(both.validUntil).toBe('2026-12-14')
  })
  it('verification codes use the unambiguous alphabet', () => {
    expect(verificationCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/)
    expect(verificationCode(() => new Uint8Array(8))).toBe('AAAA-AAAA')
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04')
  })
})

describe('hash chain', () => {
  const at = '2026-12-08T03:00:00Z'
  function chain(n: number): LogEntry[] {
    const out: LogEntry[] = []
    for (let i = 0; i < n; i++) out.push(nextEntry(out.at(-1) ?? null, { at, type: 'finalize', rxId: `r${i}`, recordHash: hashOf({ i }) }))
    return out
  }
  it('canonical hashing ignores key order', () => {
    expect(hashOf({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(hashOf({ b: { d: [1, 2], c: 2 }, a: 1 }))
    expect(hashOf({ a: 1 })).not.toBe(hashOf({ a: 1.5 }))
  })
  it('an intact chain verifies', () => {
    const c = chain(4)
    expect(c[0].prevHash).toBe(GENESIS_HASH)
    expect(verifyChain(c)).toMatchObject({ ok: true, length: 4 })
    expect(verifyChain([])).toMatchObject({ ok: true, length: 0 })
    expect(shortHash(c[3].hash)).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/)
  })
  it('detects an edited entry', () => {
    const c = chain(4)
    c[1] = { ...c[1], rxId: 'evil' }
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 2 })
  })
  it('detects an edited entry whose own hash was recomputed', () => {
    const c = chain(4)
    const { hash: _h, ...rest } = { ...c[1], recordHash: hashOf('evil') }
    c[1] = nextEntry(c[0], rest)
    expect(verifyChain(c)).toMatchObject({ ok: false, brokenAt: 3 })
  })
  it('detects reordered, missing and duplicated entries', () => {
    const c = chain(4)
    expect(verifyChain([c[0], c[2], c[1], c[3]])).toMatchObject({ ok: false, brokenAt: 2 })
    expect(verifyChain([c[0], c[2], c[3]])).toMatchObject({ ok: false, brokenAt: 2 })
    expect(verifyChain([c[0], c[1], c[1]])).toMatchObject({ ok: false, brokenAt: 3 })
  })
  it('compares a backup log with the phone log', () => {
    const c = chain(4)
    expect(compareLogs(c, c)).toBe('same')
    expect(compareLogs(c, c.slice(0, 2))).toBe('behind')
    expect(compareLogs(c.slice(0, 2), c)).toBe('ahead')
    const other = [c[0], nextEntry(c[0], { at, type: 'void', rxId: 'r0', recordHash: hashOf('v') })]
    expect(compareLogs(c, other)).toBe('diverged')
  })
})

describe('vault prescriptions', () => {
  async function setup() {
    const factory = new IDBFactory()
    const v = await Vault.open({ factory })
    await v.create('tamarind42', IT)
    await v.putDoctor(doctor)
    await v.putPatient(ana)
    return { v, factory }
  }
  const rxOf = (id: string, n: number) =>
    buildRx({ f, draft: draftOf(paraItem()), doctor, patient: ana, today: TODAY, now: NOW, id, serialNo: n, code: 'ABCD-EFGH' })

  it('finalize writes the prescription and its log entry and removes the draft', async () => {
    const { v } = await setup()
    await v.putDraft(draftOf(paraItem()))
    const e = await v.finalizeRx(rxOf('r1', 1), 'd1', NOW.toISOString())
    expect(e.seq).toBe(1)
    const book = await v.loadRxBook()
    expect(book.rxs.map((r) => r.id)).toEqual(['r1'])
    expect(book.check).toMatchObject({ ok: true, length: 1 })
    expect(await v.listDrafts()).toEqual([])
  })

  it('a prescription saved before a field existed still checks out (reading must not change what was hashed)', async () => {
    const { v } = await setup()
    const old = rxOf('r1', 1)
    const legacy = { ...old, items: old.items.map(({ overrides: _drop, ...rest }) => rest) }
    expect(hashOf(RxSchema.parse(legacy))).toBe(hashOf(legacy))
    await v.finalizeRx(legacy as typeof old, null, NOW.toISOString())
    expect((await v.loadRxBook()).check).toMatchObject({ ok: true, length: 1 })
    await expect(v.finalizeRx(rxOf('r2', 2), null, NOW.toISOString())).resolves.toMatchObject({ seq: 2 })
  })

  it('void adds an entry, needs the prescription, and happens only once', async () => {
    const { v } = await setup()
    await v.finalizeRx(rxOf('r1', 1), null, NOW.toISOString())
    await v.voidRx({ rxId: 'r1', reason: 'Wrong patient', at: NOW.toISOString() })
    await expect(v.voidRx({ rxId: 'r1', reason: 'Again', at: NOW.toISOString() })).rejects.toBeInstanceOf(StorageConflict)
    await expect(v.voidRx({ rxId: 'nope', reason: 'Missing', at: NOW.toISOString() })).rejects.toBeInstanceOf(StorageConflict)
    await expect(v.voidRx({ rxId: 'r1', reason: '', at: NOW.toISOString() })).rejects.toThrow()
    const book = await v.loadRxBook()
    expect(book.log.map((e) => e.type)).toEqual(['finalize', 'void'])
    expect(book.check.ok).toBe(true)
  })

  it('a second window cannot write a duplicate log entry', async () => {
    const { v, factory } = await setup()
    const v2 = await Vault.open({ factory })
    await v2.unlock('tamarind42')
    // Both read an empty log, then both try to append entry 1.
    const results = await Promise.allSettled([v.finalizeRx(rxOf('a', 1), null, NOW.toISOString()), v2.finalizeRx(rxOf('b', 1), null, NOW.toISOString())])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0].reason).toBeInstanceOf(StorageConflict)
    const book = await v.loadRxBook()
    expect(book.check.ok).toBe(true)
    expect(book.log).toHaveLength(1)
    expect(book.rxs).toHaveLength(1)
  })

  it('a failed write leaves neither the prescription nor the entry', async () => {
    const { v, factory } = await setup()
    await v.finalizeRx(rxOf('r1', 1), null, NOW.toISOString())
    // Re-finalizing the same id conflicts on rx:r1; nothing else may be written.
    await expect(v.finalizeRx(rxOf('r1', 2), null, NOW.toISOString())).rejects.toBeInstanceOf(StorageConflict)
    const db = await openDb(undefined, factory)
    const ids = (await db.getAll<{ id: string }>('records')).map((r) => r.id).filter((id) => id.startsWith('log:'))
    db.close()
    expect(ids).toHaveLength(1)
  })

  it('a deleted log entry is reported and blocks new prescriptions', async () => {
    const { v, factory } = await setup()
    await v.finalizeRx(rxOf('r1', 1), null, NOW.toISOString())
    await v.finalizeRx(rxOf('r2', 2), null, NOW.toISOString())
    const db = await openDb(undefined, factory)
    await db.delete('records', 'log:000000001')
    db.close()
    const book = await v.loadRxBook()
    expect(book.check.ok).toBe(false)
    await expect(v.finalizeRx(rxOf('r3', 3), null, NOW.toISOString())).rejects.toThrow(/broken/)
  })

  it('deleting a patient keeps their prescriptions', async () => {
    const { v } = await setup()
    await v.finalizeRx(rxOf('r1', 1), null, NOW.toISOString())
    await v.deletePatient('ana')
    expect((await v.loadRxBook()).rxs[0].patient.lastName).toBe('Aquino')
  })

  it('backup carries prescriptions and the log; restore refuses a broken log', async () => {
    const { v } = await setup()
    await v.finalizeRx(rxOf('r1', 1), null, NOW.toISOString())
    const data = await v.exportAll()
    const file = await makeBackup(data, 'backup-pass', 100_000)
    const back = await readBackup(JSON.parse(JSON.stringify(file)), 'backup-pass')
    expect(back.rxs).toHaveLength(1)
    const other = await Vault.open({ factory: new IDBFactory() })
    await other.create('another-pass', IT)
    await other.replaceAll(back)
    expect((await other.loadRxBook()).check).toMatchObject({ ok: true, length: 1 })
    await expect(other.replaceAll({ ...back, log: [] })).rejects.toThrow(/broken/)
    await expect(other.replaceAll({ ...back, rxs: [{ ...back.rxs[0], serial: '2026-999999' }] })).rejects.toThrow(/broken/)
    expect(DraftSchema.array().parse(back.drafts)).toEqual([])
  })

  it('an old backup (before prescriptions) still restores', async () => {
    const back = await readBackup(await makeBackup({ doctor: null, patients: [ana] }, 'backup-pass', 100_000), 'backup-pass')
    expect(back.log).toEqual([])
  })
})
