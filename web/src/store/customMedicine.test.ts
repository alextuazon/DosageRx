import { describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { buildRequest, calculate, isVerified, loadDrugData, outcomeResult, patient, quantityAmount } from '../engine'
import { buildCustomMedicine, customProblems, dangerousMatch, emptyCustomInput, type CustomMedicineInput } from './customMedicine'
import { addCustomMedicine, applyOverlay, emptyOverlay, itemStatus, refItems, removeCustomMedicine } from './overlay'

const base = loadDrugData(raw)
const AT = '2026-12-08T03:00:00Z'
const syrup: CustomMedicineInput = {
  ...emptyCustomInput(), genericName: 'Cefalexin', brandNames: 'Keflex, Ceporex', isAntiInfective: true,
  form: 'liquid', strengthMg: 250, perMl: 5, basis: 'dose', mgPerKg: 12.5, intervalHours: 6, maxDoseMg: 500, days: 7, notDangerous: true,
}

describe("the doctor's own medicines", () => {
  it('builds records that pass the data check and calculate like bundled medicines', () => {
    const m = buildCustomMedicine(syrup, 'John Doe', '2026-12-08', () => 'ab12')
    expect(m.drug.id).toBe('my-cefalexin-ab12')
    expect(m.product.labelText).toBe('250 mg/5 mL oral liquid')
    expect(m.rule.frequencyOptions[0]).toMatchObject({ label: 'every 6 hours', dosesPerDay: 4 })
    const o = addCustomMedicine(emptyOverlay(), m, 'John Doe', AT)
    const merged = applyOverlay(base, o)
    expect(merged.issues).toEqual([])
    expect(merged.applied).toBe(true)
    expect(merged.data.drugs.some((d) => d.id === m.drug.id)).toBe(true)
    // checked by the doctor who entered it
    expect(isVerified.drug(merged.data.drugs.find((d) => d.id === m.drug.id)!)).toBe(true)
    expect(isVerified.rule(merged.data.rules.find((r) => r.id === m.rule.id)!)).toBe(true)
    for (const it of refItems(merged.data).filter((x) => x.drugId === m.drug.id)) expect(itemStatus(o, it)).toBe('verified')
    // 12.5 mg/kg x 16 kg = 200 mg = 4 mL of 250 mg/5 mL
    const req = buildRequest(merged.data, patient(16, 60), m.rule.id, m.product.id)
    const r = req && outcomeResult(calculate(req))
    expect(r && quantityAmount(r.quantity)).toBe(4)
  })

  it('caps nothing the doctor did not set, and keeps their maximum', () => {
    const m = buildCustomMedicine(syrup, 'John Doe', '2026-12-08', () => 'ab12')
    expect(m.rule.maxDoseMg).toBe(500)
    expect(m.rule.maxDailyMg).toBeNull()
    expect(m.rule.todos[0]).toContain('max_daily_mg')
  })

  it('builds tablets with the tablet rounding and a per-day dose', () => {
    const m = buildCustomMedicine({ ...syrup, form: 'tablet', strengthMg: 500, perMl: null, scored: true, basis: 'day', mgPerKg: 50, intervalHours: 12 }, 'John Doe', '2026-12-08', () => 'cd34')
    expect(m.product).toMatchObject({ form: 'tablet', scored: true, roundingProfileId: 'tablet-halves', labelText: '500 mg tablet' })
    expect(m.rule.dose).toEqual({ type: 'mg_per_kg_day', mgPerKgDay: { min: 50, max: 50 } })
    expect(applyOverlay(base, addCustomMedicine(emptyOverlay(), m, 'John Doe', AT)).issues).toEqual([])
  })

  it('builds a fixed dose that is the same for every weight', () => {
    // test values only
    const fixed: CustomMedicineInput = { ...syrup, genericName: 'Testamine', brandNames: '', isAntiInfective: false, strengthMg: 5, perMl: 1, basis: 'fixed', mgPerKg: null, fixedMg: 2.5, intervalHours: 24, maxDoseMg: null, days: null }
    expect(customProblems(fixed)).toEqual([])
    const m = buildCustomMedicine(fixed, 'John Doe', '2026-12-08', () => 'ef56')
    expect(m.rule.dose).toEqual({ type: 'fixed_age_band', bands: [{ minAgeMonths: 0, maxAgeMonths: null, doseMg: 2.5 }] })
    expect(m.rule.frequencyOptions[0]).toMatchObject({ label: 'once a day', dosesPerDay: 1 })
    const merged = applyOverlay(base, addCustomMedicine(emptyOverlay(), m, 'John Doe', AT))
    expect(merged.issues).toEqual([])
    for (const [kg, months] of [[9, 12], [16, 60], [40, 150]]) {
      const req = buildRequest(merged.data, patient(kg, months), m.rule.id, m.product.id)
      const r = req && outcomeResult(calculate(req))
      expect(r && quantityAmount(r.quantity)).toBe(0.5) // 2.5 mg of 5 mg/mL
    }
    expect(customProblems({ ...fixed, fixedMg: null })).toContain('Enter the dose in mg.')
    expect(customProblems({ ...fixed, maxDoseMg: 2 })).toContain('The dose is more than the most per dose.')
    expect(customProblems({ ...fixed, intervalHours: 12, maxDailyMg: 4 })).toContain('The dose times the doses a day is more than the most per day.')
  })

  it('refuses dangerous drugs (RA 9165) by name and asks for the confirmation', () => {
    expect(dangerousMatch('Diazepam')).toBe('diazepam')
    expect(dangerousMatch('Paracetamol', 'Tylenol with Codeine')).toBe('codeine')
    expect(dangerousMatch('Cefalexin', 'Keflex')).toBeNull()
    expect(customProblems({ ...syrup, genericName: 'Phenobarbital' })[0]).toMatch(/dangerous drug/)
    expect(customProblems({ ...syrup, notDangerous: false })).toContain('Confirm it is not a dangerous drug.')
    expect(() => buildCustomMedicine({ ...syrup, genericName: 'Midazolam' }, 'x', '2026-12-08', () => 'x1')).toThrow(/dangerous/)
  })

  it('lists what is missing in plain words', () => {
    expect(customProblems(emptyCustomInput())).toEqual([
      'Enter the generic name.', 'Enter the mg in the bottle strength.', 'Enter the mL in the bottle strength.',
      'Enter the dose in mg/kg.', 'Choose how often.', 'Confirm it is not a dangerous drug.',
    ])
    expect(customProblems({ ...syrup, maxDoseMg: 900, maxDailyMg: 800 })).toContain('The most per dose cannot be more than the most per day.')
  })

  it('removes a medicine with its product, rule and verifications', () => {
    const m = buildCustomMedicine(syrup, 'John Doe', '2026-12-08', () => 'ab12')
    const o = removeCustomMedicine(addCustomMedicine(emptyOverlay(), m, 'John Doe', AT), m.drug.id, 'John Doe', AT)
    expect(o.custom).toEqual({ drugs: [], products: [], rules: [] })
    expect(Object.keys(o.verifications)).toEqual([])
    expect(o.history.map((h) => h.action)).toEqual(['add_medicine', 'remove_medicine'])
    expect(applyOverlay(base, o).data).toBe(base)
  })
})
