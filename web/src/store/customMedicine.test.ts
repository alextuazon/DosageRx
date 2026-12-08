import { describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { buildRequest, calculate, isVerified, loadDrugData, outcomeResult, patient, quantityAmount } from '../engine'
import { buildCustomMedicine, customProblems, dangerousMatch, emptyCustomInput, type CustomMedicineInput } from './customMedicine'
import { ruleForAge } from '../screen/state'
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
    expect(m.rules[0].frequencyOptions[0]).toMatchObject({ label: 'every 6 hours', dosesPerDay: 4 })
    const o = addCustomMedicine(emptyOverlay(), m, 'John Doe', AT)
    const merged = applyOverlay(base, o)
    expect(merged.issues).toEqual([])
    expect(merged.applied).toBe(true)
    expect(merged.data.drugs.some((d) => d.id === m.drug.id)).toBe(true)
    // checked by the doctor who entered it
    expect(isVerified.drug(merged.data.drugs.find((d) => d.id === m.drug.id)!)).toBe(true)
    expect(isVerified.rule(merged.data.rules.find((r) => r.id === m.rules[0].id)!)).toBe(true)
    for (const it of refItems(merged.data).filter((x) => x.drugId === m.drug.id)) expect(itemStatus(o, it)).toBe('verified')
    // 12.5 mg/kg x 16 kg = 200 mg = 4 mL of 250 mg/5 mL
    const req = buildRequest(merged.data, patient(16, 60), m.rules[0].id, m.product.id)
    const r = req && outcomeResult(calculate(req))
    expect(r && quantityAmount(r.quantity)).toBe(4)
  })

  it('caps nothing the doctor did not set, and keeps their maximum', () => {
    const m = buildCustomMedicine(syrup, 'John Doe', '2026-12-08', () => 'ab12')
    expect(m.rules[0].maxDoseMg).toBe(500)
    expect(m.rules[0].maxDailyMg).toBeNull()
    expect(m.rules[0].todos[0]).toContain('max_daily_mg')
  })

  it('builds tablets with the tablet rounding and a per-day dose', () => {
    const m = buildCustomMedicine({ ...syrup, form: 'tablet', strengthMg: 500, perMl: null, scored: true, basis: 'day', mgPerKg: 50, intervalHours: 12 }, 'John Doe', '2026-12-08', () => 'cd34')
    expect(m.product).toMatchObject({ form: 'tablet', scored: true, roundingProfileId: 'tablet-halves', labelText: '500 mg tablet' })
    expect(m.rules[0].dose).toEqual({ type: 'mg_per_kg_day', mgPerKgDay: { min: 50, max: 50 } })
    expect(applyOverlay(base, addCustomMedicine(emptyOverlay(), m, 'John Doe', AT)).issues).toEqual([])
  })

  it('builds a fixed dose that is the same for every weight', () => {
    // test values only
    const fixed: CustomMedicineInput = { ...syrup, genericName: 'Testamine', brandNames: '', isAntiInfective: false, strengthMg: 5, perMl: 1, basis: 'fixed', mgPerKg: null, fixedMg: 2.5, intervalHours: 24, maxDoseMg: null, days: null }
    expect(customProblems(fixed)).toEqual([])
    const m = buildCustomMedicine(fixed, 'John Doe', '2026-12-08', () => 'ef56')
    expect(m.rules[0].dose).toEqual({ type: 'fixed_age_band', bands: [{ minAgeMonths: 0, maxAgeMonths: null, doseMg: 2.5 }] })
    expect(m.rules[0].frequencyOptions[0]).toMatchObject({ label: 'once a day', dosesPerDay: 1 })
    const merged = applyOverlay(base, addCustomMedicine(emptyOverlay(), m, 'John Doe', AT))
    expect(merged.issues).toEqual([])
    for (const [kg, months] of [[9, 12], [16, 60], [40, 150]]) {
      const req = buildRequest(merged.data, patient(kg, months), m.rules[0].id, m.product.id)
      const r = req && outcomeResult(calculate(req))
      expect(r && quantityAmount(r.quantity)).toBe(0.5) // 2.5 mg of 5 mg/mL
    }
    expect(customProblems({ ...fixed, fixedMg: null })).toContain('Enter the dose in mg.')
    expect(customProblems({ ...fixed, maxDoseMg: 2 })).toContain('The dose is more than the most per dose.')
    expect(customProblems({ ...fixed, intervalHours: 12, maxDailyMg: 4 })).toContain('The dose times the doses a day is more than the most per day.')
  })

  it('switches from a weight-based dose to a fixed dose at an age, as two rules split by age', () => {
    // test values only
    const sw: CustomMedicineInput = {
      ...syrup, genericName: 'Testamine', brandNames: '', isAntiInfective: false, strengthMg: 1, perMl: 1, basis: 'dose', mgPerKg: 0.1,
      intervalHours: 24, maxDoseMg: null, days: null, switchToFixed: true, switchAgeYears: 6, switchFixedMg: 2.5,
    }
    expect(customProblems(sw)).toEqual([])
    const m = buildCustomMedicine(sw, 'John Doe', '2026-12-08', () => 'gh78')
    expect(m.rules.map((r) => [r.id, r.indication, r.minAgeMonths, r.maxAgeMonths])).toEqual([
      ['my-testamine-gh78-under', 'Under 6 years', null, 72],
      ['my-testamine-gh78-from', '6 years and over', 72, null],
    ])
    expect(m.rules[1].dose).toEqual({ type: 'fixed_age_band', bands: [{ minAgeMonths: 72, maxAgeMonths: null, doseMg: 2.5 }] })
    const o = addCustomMedicine(emptyOverlay(), m, 'John Doe', AT)
    const merged = applyOverlay(base, o)
    expect(merged.issues).toEqual([])
    for (const it of refItems(merged.data).filter((x) => x.drugId === m.drug.id)) expect(itemStatus(o, it)).toBe('verified')
    const rules = merged.data.rules.filter((r) => r.drugId === m.drug.id)
    const doseFor = (kg: number, months: number) => {
      const rule = ruleForAge(rules, months)!
      const req = buildRequest(merged.data, patient(kg, months), rule.id, m.product.id)
      const r = req && outcomeResult(calculate(req))
      return [rule.indication, r && quantityAmount(r.quantity)]
    }
    expect(doseFor(16, 60)).toEqual(['Under 6 years', 1.6]) // 0.1 mg/kg x 16 kg of 1 mg/mL
    expect(doseFor(18, 71)).toEqual(['Under 6 years', 1.8])
    expect(doseFor(20, 72)).toEqual(['6 years and over', 2.5]) // from the 6th birthday: fixed
    expect(doseFor(45, 160)).toEqual(['6 years and over', 2.5])
    // removing takes both rules and their verifications
    const gone = removeCustomMedicine(o, m.drug.id, 'John Doe', AT)
    expect(gone.custom?.rules).toEqual([])
    expect(Object.keys(gone.verifications)).toEqual([])
    // asked only for a weight-based dose
    expect(buildCustomMedicine({ ...sw, basis: 'fixed', fixedMg: 1 }, 'x', '2026-12-08', () => 'x').rules).toHaveLength(1)
    expect(customProblems({ ...sw, switchAgeYears: null })).toContain('Enter the age the fixed dose starts, in whole years from 1 to 17.')
    expect(customProblems({ ...sw, switchAgeYears: 18 })).toContain('Enter the age the fixed dose starts, in whole years from 1 to 17.')
    expect(customProblems({ ...sw, switchAgeYears: 6.5 })).toContain('Enter the age the fixed dose starts, in whole years from 1 to 17.')
    expect(customProblems({ ...sw, switchFixedMg: null })).toContain('Enter the fixed dose in mg.')
    expect(customProblems({ ...sw, maxDoseMg: 2 })).toContain('The fixed dose is more than the most per dose.')
  })

  it('leaves the choice to the doctor for every bundled medicine with more than one rule', () => {
    const byDrug = new Map<string, typeof base.rules>()
    for (const r of base.rules) byDrug.set(r.drugId, [...(byDrug.get(r.drugId) ?? []), r])
    for (const rules of byDrug.values()) {
      if (rules.length < 2) continue
      for (let months = 0; months <= 216; months += 3) expect(ruleForAge(rules, months)).toBeNull()
    }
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
