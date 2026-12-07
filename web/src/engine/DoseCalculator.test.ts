import { beforeEach, describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import {
  ConfirmFailure,
  Lookup,
  Rounding,
  ValuesHash,
  WeightCheck,
  buildRequest,
  calculate,
  confirm,
  electronicRxCheck,
  isVerified,
  loadDrugData,
  manual as manualCalc,
  manualDoseAllowed,
  mostellerBSA,
  patient,
  patientYM,
  quantityAmount,
  type DoseIssue,
  type DoseOutcome,
  type DoseRequest,
  type DoseResult,
  type DrugDataFile,
  type IssueCode,
  type Patient,
  type Verification,
} from '.'

/** Dose engine tests against the real shipped data file. */
describe('DoseCalculatorTests', () => {
  let data: DrugDataFile

  beforeEach(() => {
    data = loadDrugData(raw)
  })

  // MARK: helpers

  function outcome(
    p: Patient,
    ruleId: string,
    productId: string,
    opts: { value?: number | null; frequency?: string | null; change?: (req: DoseRequest) => void } = {},
  ): DoseOutcome {
    const req = buildRequest(data, p, ruleId, productId, opts.value ?? null)
    if (!req) throw new Error(`unknown rule/product ${ruleId} / ${productId}`)
    if (opts.frequency != null) {
      const f = req.rule.frequencyOptions.find((o) => o.label === opts.frequency)
      if (!f) throw new Error(`no frequency ${opts.frequency}`)
      req.frequency = f
    }
    opts.change?.(req)
    return calculate(req)
  }

  function result(
    p: Patient,
    ruleId: string,
    productId: string,
    opts: { value?: number | null; frequency?: string | null } = {},
  ): DoseResult {
    const o = outcome(p, ruleId, productId, opts)
    if (o.kind !== 'calculated') throw new Error(`blocked: ${JSON.stringify(o.blocks.map((b) => b.message))}`)
    return o.result
  }

  const codes = (issues: DoseIssue[]): Set<IssueCode> => new Set(issues.map((i) => i.code))
  const codeSet = (...c: IssueCode[]): Set<IssueCode> => new Set(c)
  const blocksOf = (o: DoseOutcome): DoseIssue[] => (o.kind === 'blocked' ? o.blocks : [])
  const warningsOf = (o: DoseOutcome): DoseIssue[] => (o.kind === 'calculated' ? o.result.warnings : o.warnings)
  const resultOf = (o: DoseOutcome): DoseResult | null => (o.kind === 'calculated' ? o.result : null)
  const close = (actual: number, expected: number, accuracy: number) =>
    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(accuracy)

  const q6 = 'every 6 hours (max 4 doses in 24 h)'
  const child12kg = patientYM(12, 2, 6)

  // MARK: brief test cases

  /** 12 kg, paracetamol 15 mg/kg -> 180 mg -> 7.5 mL of 120 mg/5 mL, or 3.6 mL of 250 mg/5 mL. */
  it('testParacetamol12kg', () => {
    const a = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-120-per-5', { value: 15, frequency: q6 })
    expect(a.targetMgPerDose).toBe(180)
    expect(a.quantity).toEqual({ kind: 'volume', rawMl: 7.5, ml: 7.5, stepMl: 0.5 })
    expect(a.deliveredMgPerDose).toBe(180)
    expect(a.deliveredMgPerDay).toBe(720)
    expect(a.dosesPerDay).toBe(4)

    const b = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(quantityAmount(b.quantity)).toBe(3.6) // tiered rounding (user decision), not 3.5
    expect(b.deliveredMgPerDose).toBe(180)
    expect(b.formula.some((s) => s.includes('15 mg/kg/dose × 12 kg = 180 mg per dose')), JSON.stringify(b.formula)).toBe(true)
    expect(b.formula.some((s) => s.includes('180 mg ÷ 50 mg/mL'))).toBe(true)
    expect(b.dataVerified).toBe(false)
    expect(codes(b.warnings).has('unverifiedData')).toBe(true)
    expect(b.reference.name.length === 0).toBe(false)
  })

  /** Heavy child hits the 1000 mg per dose cap. */
  it('testHeavyChildCappedAtMaxDose', () => {
    const teen = patientYM(80, 14, 0)
    const r = result(teen, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(r.uncappedMgPerDose).toBe(1200)
    expect(r.targetMgPerDose).toBe(1000)
    expect(quantityAmount(r.quantity)).toBe(20)
    expect(r.deliveredMgPerDose).toBe(1000)
    expect(r.deliveredMgPerDay).toBeLessThanOrEqual(4000)
    expect(codes(r.warnings).has('cappedAtMax')).toBe(true)
  })

  /** Obese child: warned as heavy for age, and the warning says the cap was applied. */
  it('testObeseChildShowsCapApplied', () => {
    const tenYear = patientYM(70, 10, 0) // APLS expected 37 kg
    const r = result(tenYear, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(r.targetMgPerDose).toBe(1000) // 1050 capped
    const heavy = r.warnings.find((w) => w.code === 'weightHeavy')
    expect(heavy).toBeDefined()
    expect(heavy!.message.includes('cap was applied'), heavy!.message).toBe(true)
  })

  it('testIbuprofenBlockedAt2Months', () => {
    const baby = patient(5.5, 2)
    const o = outcome(baby, 'ibuprofen-fever-pain', 'ibuprofen-susp-100-per-5', { frequency: q6 })
    expect(resultOf(o)).toBeNull()
    expect(codes(blocksOf(o)).has('belowMinAge')).toBe(true)
  })

  it('testIbuprofenBlockedUnder5kg', () => {
    const small = patient(4.6, 4)
    const o = outcome(small, 'ibuprofen-fever-pain', 'ibuprofen-susp-100-per-5', { frequency: q6 })
    expect(codes(blocksOf(o))).toEqual(codeSet('belowMinWeight'))
  })

  it('testCetirizineBlockedUnder1Year', () => {
    const baby = patient(9, 11)
    const o = outcome(baby, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', { frequency: 'once daily' })
    expect(codes(blocksOf(o)).has('belowMinAge')).toBe(true)
  })

  it('testCetirizineAge1To2WarnsAndNeedsPrescriber', () => {
    const toddler = patient(11, 18)
    const o = outcome(toddler, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', { frequency: 'once daily' })
    expect(codes(blocksOf(o))).toEqual(codeSet('noAgeBand'))
    expect(codes(warningsOf(o)).has('ageWarning')).toBe(true)
  })

  it('testCetirizineAgeBand', () => {
    const r = result(patientYM(14, 3, 0), 'cetirizine-allergy', 'cetirizine-soln-1-per-1', { frequency: 'twice daily' })
    expect(r.deliveredMgPerDose).toBe(2.5)
    expect(quantityAmount(r.quantity)).toBe(2.5)
    expect(r.deliveredMgPerDay).toBe(5)
    const older = result(patientYM(25, 8, 0), 'cetirizine-allergy', 'cetirizine-drops-10-per-1', { frequency: 'once daily' })
    expect(quantityAmount(older.quantity)).toBe(0.5) // 5 mg of 10 mg/mL drops
  })

  /** Co-amoxiclav 90 mg/kg/day refused with a 4:1 product; names the ratio that fits (14:1). */
  it('testCoAmoxiclav90WithFourToOneRefused', () => {
    const o = outcome(child12kg, 'co-amoxiclav-cap', 'co-amoxiclav-susp-250-62-5-per-5', { value: 90 })
    expect(resultOf(o)).toBeNull()
    const block = blocksOf(o).find((b) => b.code === 'clavulanateLimitExceeded')
    expect(block).toBeDefined()
    expect(block!.message.includes('14:1'), block!.message).toBe(true)
    expect(block!.message.includes('7:1'), `7:1 gives 154 mg/day > 150 limit at 12 kg: ${block!.message}`).toBe(false)
    expect(block!.message.includes('600 mg + 42.9 mg'), block!.message).toBe(true)
  })

  it('testCoAmoxiclav90WithFourteenToOneAllowed', () => {
    const r = result(child12kg, 'co-amoxiclav-cap', 'co-amoxiclav-susp-600-42-9-per-5', { value: 90 })
    expect(r.targetMgPerDose).toBe(540)
    expect(quantityAmount(r.quantity)).toBe(4.5) // 540 / 120 mg/mL
    const clav = r.deliveredClavulanateMgPerDay
    expect(clav).not.toBeNull()
    expect(clav!).toBeLessThanOrEqual(150) // 12.5 mg/kg/day x 12 kg
  })

  it('testCoAmoxiclav80WithSevenToOneAllowed', () => {
    // 80 mg/kg/day / 7 = 11.4 mg/kg/day clavulanate, under 12.5.
    expect(resultOf(outcome(child12kg, 'co-amoxiclav-cap', 'co-amoxiclav-susp-400-57-per-5', { value: 80 }))).not.toBeNull()
  })

  /** mg/kg/day is divided by doses; mg/kg/dose is not. */
  it('testPerDayAndPerDoseNeverMixedUp', () => {
    const day = result(child12kg, 'amoxicillin-cap-high', 'amoxicillin-susp-250-per-5', { value: 90 })
    expect(day.targetMgPerDose).toBe(540) // 90 x 12 / 2, not 1080
    expect(day.dosesPerDay).toBe(2)
    // 540 / 50 = 10.8 mL; over 5 mL the step is 0.5, so 11 mL (550 mg). That is over the rule's
    // 90 mg/kg/day top, which only warns (user decision); there is no explicit cap to step down for.
    expect(quantityAmount(day.quantity)).toBe(11)
    expect(day.deliveredMgPerDose).toBe(550)
    expect(day.deliveredMgPerDay).toBe(1100)
    expect(codes(day.warnings).has('aboveRuleMaximum')).toBe(true)

    const dose = result(child12kg, 'amoxicillin-usual', 'amoxicillin-susp-250-per-5', { value: 25 })
    expect(dose.targetMgPerDose).toBe(300) // 25 x 12, not divided
    expect(dose.deliveredMgPerDay).toBe(900)
    expect(dose.dosesPerDay).toBe(3)
  })

  it('testDangerousDrugEPrescriptionBlocked', () => {
    const found = Lookup.drug(data, 'paracetamol')
    expect(found).not.toBeNull()
    const drug = structuredClone(found!)
    expect(electronicRxCheck(drug)).toEqual({ kind: 'allowed' })
    for (const cls of ['A1', 'S2_personalized', 'A2'] as const) {
      drug.controlled = cls
      const d = electronicRxCheck(drug)
      expect(d.kind, `${cls} must be blocked`).toBe('blocked')
      if (d.kind === 'blocked') expect(d.message.includes('cannot be e-prescribed')).toBe(true)
    }
    drug.controlled = 'A1'
    const d = electronicRxCheck(drug)
    if (d.kind === 'blocked') expect(d.message.includes('Yellow Rx')).toBe(true)
  })

  // MARK: rounding safety

  /** Rounding up must never push the delivered dose over a cap: step down instead. */
  it('testRoundingUpOverCapStepsDown', () => {
    // Ibuprofen 5 mg/kg x 13.9 kg = 69.5 mg; 69.5 / 20 mg/mL = 3.475 mL rounds to 3.5 mL = 70 mg,
    // which is over both the 5 mg/kg rule max and 20 mg/kg/day ÷ 4. Must step down to 3.4 mL.
    const r = result(patientYM(13.9, 3, 0), 'ibuprofen-fever-pain', 'ibuprofen-susp-100-per-5', { frequency: q6 })
    expect(quantityAmount(r.quantity)).toBe(3.4)
    expect(r.deliveredMgPerDose).toBe(68)
    expect(r.deliveredMgPerDay).toBeLessThanOrEqual(20 * 13.9)
    expect(r.formula.some((s) => s.includes('stepped down'))).toBe(true)
  })

  it('testRoundingToNearestWhenUnderCap', () => {
    // 10 mg/kg x 12.3 kg = 123 mg / 50 = 2.46 mL -> 2.5 mL = 125 mg, which is under 15 mg/kg (184.5 mg).
    const r = result(patientYM(12.3, 2, 6), 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 10, frequency: q6 })
    expect(quantityAmount(r.quantity)).toBe(2.5)
    expect(r.deliveredMgPerDose).toBe(125)
  })

  it('testTabletOverRuleMaximumWarnsNotBlocks', () => {
    // 15 mg/kg x 30 kg = 450 mg; one unscored 500 mg tablet (16.7 mg/kg) is over the rule's 15 mg/kg
    // but under every explicit cap (1000 mg/dose; 75 mg/kg/day / 4 = 562.5 mg): warn only.
    const r = result(patientYM(30, 9, 0), 'paracetamol-fever-pain', 'paracetamol-tab-500', { value: 15, frequency: q6 })
    expect(quantityAmount(r.quantity)).toBe(1)
    expect(r.deliveredMgPerDose).toBe(500)
    expect(codes(r.warnings).has('aboveRuleMaximum')).toBe(true)
  })

  it('testTabletOverExplicitCapCannotMeasure', () => {
    // 5 kg: 15 mg/kg = 75 mg; 75 mg/kg/day / 4 = 93.75 mg cap; one 500 mg tablet is over it.
    const o = outcome(patient(5, 4), 'paracetamol-fever-pain', 'paracetamol-tab-500', { value: 15, frequency: q6 })
    expect(codes(blocksOf(o))).toEqual(codeSet('cannotMeasure'))
    expect(manualDoseAllowed(o)).toBe(true)
  })

  it('testWholeTablets', () => {
    const r = result(patientYM(40, 12, 0), 'amoxicillin-usual', 'amoxicillin-cap-500', { value: 25 })
    expect(r.quantity).toEqual({ kind: 'units', raw: 2, count: 2, step: 1 }) // 1000 mg = 2 capsules (cap 1000)
    expect(r.deliveredMgPerDose).toBe(1000)
  })

  it('testRoundingTierBoundaries', () => {
    const profile = data.roundingProfiles.find((p) => p.id === 'oral-liquid-tiered')
    if (!profile || profile.kind !== 'volume') throw new Error('oral-liquid-tiered must be a volume profile')
    const r = (ml: number): number | undefined => Rounding.roundVolume(ml, profile)?.ml
    expect(r(0.746)).toBe(0.75)
    expect(r(0.745)).toBe(0.75) // exact half rounds up
    expect(r(0.999)).toBe(1.0)
    expect(r(1.0)).toBe(1.0) // 1.00 belongs to the 1-3 mL tier (0.1 steps)
    expect(r(1.04)).toBe(1.0)
    expect(r(2.34)).toBe(2.3)
    expect(r(3.0)).toBe(3.0)
    expect(r(3.67)).toBe(3.7)
    expect(r(5.0)).toBe(5.0) // 5.00 belongs to the over-3-to-5 tier
    expect(r(5.2)).toBe(5.0) // over 5: 0.5 steps
    expect(r(6.4)).toBe(6.5)
    expect(r(7.74)).toBe(7.5)
    expect(Rounding.volumeStep(0.99, profile.tiers)).toBe(0.01)
    expect(Rounding.volumeStep(1.0, profile.tiers)).toBe(0.1)
    expect(Rounding.volumeStep(5.0, profile.tiers)).toBe(0.1)
    expect(Rounding.volumeStep(5.01, profile.tiers)).toBe(0.5)
  })

  // MARK: doctor choices

  it('testRangeValueMustBeChosen', () => {
    const o = outcome(child12kg, 'amoxicillin-usual', 'amoxicillin-susp-250-per-5')
    expect(codes(blocksOf(o))).toEqual(codeSet('valueNotChosen'))
  })

  it('testRangeValueMustBeInsideRange', () => {
    const o = outcome(child12kg, 'amoxicillin-usual', 'amoxicillin-susp-250-per-5', { value: 30 })
    expect(codes(blocksOf(o))).toEqual(codeSet('valueOutOfRange'))
  })

  it('testSingleValueRuleNeedsNoChoice', () => {
    const r = result(child12kg, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5')
    expect(r.targetMgPerDose).toBe(360)
  })

  it('testFrequencyMustBeChosenWhenSeveral', () => {
    const o = outcome(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15 })
    expect(codes(blocksOf(o))).toEqual(codeSet('frequencyNotChosen'))
  })

  it('testIbuprofenThreeDoseFrequency', () => {
    const r = result(child12kg, 'ibuprofen-fever-pain', 'ibuprofen-susp-100-per-5', { frequency: 'every 6 to 8 hours (max 3 doses in 24 h)' })
    expect(r.targetMgPerDose).toBe(60)
    expect(r.deliveredMgPerDay).toBe(180)
  })

  it('testAzithromycinOnceDaily', () => {
    const r = result(child12kg, 'azithromycin-cap-3-day', 'azithromycin-susp-200-per-5')
    expect(r.dosesPerDay).toBe(1)
    expect(r.targetMgPerDose).toBe(120)
    expect(quantityAmount(r.quantity)).toBe(3.0)
  })

  /** PCAP / PPS-PIDSP maxima: azithromycin 500 mg/day, clarithromycin 1000 mg/day. */
  it('testMacrolideDailyCaps', () => {
    const big = patientYM(60, 14, 0)
    const azi = result(big, 'azithromycin-cap-3-day', 'azithromycin-susp-200-per-5')
    expect(azi.targetMgPerDose).toBe(500) // 600 capped
    expect(codes(azi.warnings).has('cappedAtMax')).toBe(true)
    const clari = result(patientYM(80, 15, 0), 'clarithromycin-cap', 'clarithromycin-susp-250-per-5')
    expect(clari.targetMgPerDose).toBe(500) // 15 x 80 / 2 = 600, capped to 1000/2
    expect(clari.deliveredMgPerDay).toBeLessThanOrEqual(1000)
  })

  it('testNoAbsoluteMaximumWarns', () => {
    const teen = patientYM(60, 14, 0)
    const r = result(teen, 'amoxicillin-cap-high', 'amoxicillin-susp-250-per-5', { value: 90 })
    expect(r.targetMgPerDose).toBe(2700)
    expect(codes(r.warnings).has('noAbsoluteMaximum')).toBe(true)
    const para = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(codes(para.warnings).has('noAbsoluteMaximum')).toBe(false)
    const zinc = result(patient(10, 14), 'zinc-diarrhea', 'zinc-syrup-sulfate-20-per-5')
    expect(codes(zinc.warnings).has('noAbsoluteMaximum'), 'age-band doses are fixed, not weight-based').toBe(false)
  })

  it('testStrengthMixupRisk', () => {
    const cet = result(patientYM(25, 8, 0), 'cetirizine-allergy', 'cetirizine-drops-10-per-1', { frequency: 'once daily' })
    const w = cet.warnings.find((x) => x.code === 'strengthMixupRisk')
    expect(w).toBeDefined()
    expect(w!.message.includes('1 mg/mL solution (1 mg/mL) would need 5 mL'), w!.message).toBe(true)
    const para = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(codes(para.warnings).has('strengthMixupRisk'), 'nearest sibling is only 2x').toBe(false)
  })

  it('testPcapAgeWarningUnder3Months', () => {
    const o = outcome(patient(5, 2), 'amoxicillin-cap-standard', 'amoxicillin-drops-100-per-1', { value: 45 })
    expect(codes(warningsOf(o)).has('ageWarning')).toBe(true)
  })

  it('testZincAgeBands', () => {
    const infant = result(patient(6, 4), 'zinc-diarrhea', 'zinc-drops-10-per-1')
    expect(infant.deliveredMgPerDose).toBe(10)
    expect(quantityAmount(infant.quantity)).toBe(1.0)
    const older = result(patient(10, 14), 'zinc-diarrhea', 'zinc-syrup-sulfate-20-per-5')
    expect(older.deliveredMgPerDose).toBe(20)
    expect(quantityAmount(older.quantity)).toBe(5.0)
  })

  // MARK: warnings and blocks

  it('testKidneyFlagUnknownClearance', () => {
    const p = patientYM(12, 2, 6, { kidneyProblem: true })
    const r = result(p, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5')
    expect(codes(r.warnings).has('kidneyUnknown')).toBe(true)
  })

  it('testKidneyFlagRenallyCleared', () => {
    const p = patientYM(12, 2, 6, { kidneyProblem: true })
    const o = outcome(p, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5', {
      change: (req) => {
        req.drug.renallyCleared = true
      },
    })
    expect(codes(warningsOf(o)).has('kidneyRenallyCleared')).toBe(true)
  })

  it('testImplausibleWeight', () => {
    const r = result(patientYM(40, 2, 0), 'amoxicillin-severe', 'amoxicillin-susp-250-per-5')
    expect(codes(r.warnings).has('weightImplausible')).toBe(true)
  })

  it('testAboveMaxWeightWarns', () => {
    const p = patientYM(45, 12, 0)
    const o = outcome(p, 'co-amoxiclav-aom-sinusitis-bites', 'co-amoxiclav-tab-875-125')
    expect(codes(warningsOf(o)).has('aboveMaxWeight')).toBe(true)
  })

  it('testInvalidInputs', () => {
    const bads = [
      patient(0, 24),
      patient(-3, 24),
      patient(Number.NaN, 24),
      patient(12, -1),
      patient(12, 24, { heightCm: 5 }),
    ]
    for (const bad of bads) {
      const o = outcome(bad, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5')
      expect(codes(blocksOf(o)).has('invalidInput'), JSON.stringify(bad)).toBe(true)
    }
  })

  it('testMismatchedProductBlocked', () => {
    const o = outcome(child12kg, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5', {
      change: (req) => {
        req.product = Lookup.product(data, 'paracetamol-syrup-250-per-5')!
      },
    })
    expect(codes(blocksOf(o)).has('mismatchedData')).toBe(true)
  })

  it('testBsaRuleNeedsHeight', () => {
    const o = outcome(child12kg, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5', {
      change: (req) => {
        req.rule.dose = { type: 'bsa', mgPerM2Dose: { min: 100, max: 100 } }
      },
    })
    expect(codes(blocksOf(o))).toEqual(codeSet('heightRequired'))
  })

  it('testBsaRule', () => {
    const p = patientYM(16, 4, 0, { heightCm: 100 }) // BSA 0.6667 m²
    const o = outcome(p, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5', {
      change: (req) => {
        req.rule.dose = { type: 'bsa', mgPerM2Dose: { min: 300, max: 300 } }
      },
    })
    const r = resultOf(o)
    expect(r).not.toBeNull()
    close(r!.targetMgPerDose, 200, 0.01)
  })

  it('testMosteller', () => {
    close(mostellerBSA(100, 16), 0.6667, 0.0001)
    close(mostellerBSA(180, 80), 2.0, 0.0001)
  })

  it('testAplsExpectedWeight', () => {
    expect(WeightCheck.aplsExpectedKg(6)).toBe(7)
    expect(WeightCheck.aplsExpectedKg(30)).toBe(12) // 2 y: 2x2+8
    expect(WeightCheck.aplsExpectedKg(120)).toBe(37) // 10 y: 3x10+7
  })

  // MARK: confirmation

  it('testConfirmRequiresAllWarningsAcknowledged', () => {
    const r = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    expect(() => confirm(r, new Set())).toThrow()
    const all = new Set(r.warnings.map((w) => w.code))
    const c = confirm(r, all)
    expect(c.finalQuantity).toBe(3.6)
    expect(c.finalMgPerDose).toBe(180)
    expect(c.editedByDoctor).toBe(false)
    expect(c.finalExceedsCap).toBe(false)
    expect(c.finalExceedsRuleMaximum).toBe(false)
  })

  it('testConfirmStoresDoctorEditAndFlagsAboveCeiling', () => {
    const r = result(child12kg, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', { value: 15, frequency: q6 })
    const all = new Set(r.warnings.map((w) => w.code))
    const edited = confirm(r, all, 4)
    expect(edited.editedByDoctor).toBe(true)
    expect(edited.finalMgPerDose).toBe(200)
    expect(edited.finalExceedsRuleMaximum).toBe(true) // 200 mg > 15 mg/kg x 12 kg
    expect(edited.finalExceedsCap).toBe(false) // under 75 mg/kg/day / 4 = 225 mg
    expect(edited.calculated.deliveredMgPerDose).toBe(180) // calculated kept
    expect(() => confirm(r, all, 0)).toThrow()
  })

  // MARK: manual dose

  function manual(p: Patient, ruleId: string, productId: string, mg: number, frequency: string | null = null): DoseOutcome {
    const req = buildRequest(data, p, ruleId, productId)
    if (!req) throw new Error('unknown rule/product')
    if (frequency != null) req.frequency = req.rule.frequencyOptions.find((o) => o.label === frequency) ?? null
    return manualCalc(req, mg)
  }

  it('testManualDoseWhenNoAgeBand', () => {
    const toddler = patient(11, 18)
    const blocked = outcome(toddler, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', { frequency: 'once daily' })
    expect(manualDoseAllowed(blocked)).toBe(true)
    const r = resultOf(manual(toddler, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', 2.5, 'once daily'))
    expect(r).not.toBeNull()
    expect(r!.isManual).toBe(true)
    expect(quantityAmount(r!.quantity)).toBe(2.5)
    const got = codes(r!.warnings)
    for (const c of ['manualDose', 'ageWarning', 'unverifiedData'] as const) expect(got.has(c), c).toBe(true)
    expect(r!.ruleMaximumMgPerDose).toBeNull()
  })

  it('testManualDoseStillHardBlockedByAge', () => {
    const baby = patient(9, 11)
    const blocked = outcome(baby, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', { frequency: 'once daily' })
    expect(manualDoseAllowed(blocked)).toBe(false)
    const o = manual(baby, 'cetirizine-allergy', 'cetirizine-soln-1-per-1', 2.5, 'once daily')
    expect(codes(blocksOf(o)).has('belowMinAge')).toBe(true)
  })

  it('testManualDoseAboveCapWarnsNotReduced', () => {
    const teen = patientYM(80, 14, 0)
    const r = resultOf(manual(teen, 'paracetamol-fever-pain', 'paracetamol-syrup-250-per-5', 1200, q6))
    expect(r).not.toBeNull()
    expect(r!.deliveredMgPerDose).toBe(1200)
    expect(codes(r!.warnings).has('manualAboveCap')).toBe(true)
  })

  it('testManualDoseClavulanateStillRefused', () => {
    // 540 mg x 2 / 4 = 270 mg/day clavulanate > 150 at 12 kg.
    const o = manual(child12kg, 'co-amoxiclav-cap', 'co-amoxiclav-susp-250-62-5-per-5', 540)
    expect(codes(blocksOf(o)).has('clavulanateLimitExceeded')).toBe(true)
  })

  it('testConfirmRefusesEditAboveClavulanateLimit', () => {
    const r = result(child12kg, 'co-amoxiclav-cap', 'co-amoxiclav-susp-400-57-per-5', { value: 80 }) // 480 mg = 6 mL
    const all = new Set(r.warnings.map((w) => w.code))
    expect(() => confirm(r, all)).not.toThrow()
    // 10 mL x 11.4 mg/mL x 2 = 228 mg/day > 150 limit.
    let caught: unknown = null
    try {
      confirm(r, all, 10)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ConfirmFailure)
    expect((caught as ConfirmFailure).error.kind, String(caught)).toBe('clavulanateLimitExceeded')
  })

  // MARK: verification

  it('testVerificationFollowsValuesHash', () => {
    const rule = Lookup.rule(data, 'amoxicillin-usual')!
    expect(isVerified.rule(rule)).toBe(false)
    rule.verification = { verified: true, verifiedBy: 'Dr Yee', verifiedOn: '2026-12-08', valuesHash: ValuesHash.rule(rule) }
    expect(isVerified.rule(rule)).toBe(true)
    rule.notes.push('editing a note keeps verification')
    rule.todos = []
    expect(isVerified.rule(rule)).toBe(true)
    rule.maxDoseMg = 900
    expect(isVerified.rule(rule), 'changing a value must drop verification').toBe(false)
  })

  it('testAllVerifiedDataClearsUnverifiedWarning', () => {
    const o = outcome(child12kg, 'amoxicillin-severe', 'amoxicillin-susp-250-per-5', {
      change: (req) => {
        const v = (h: string): Verification => ({ verified: true, verifiedBy: 'Dr Yee', verifiedOn: '2026-12-08', valuesHash: h })
        req.drug.verification = v(ValuesHash.drug(req.drug))
        req.rule.verification = v(ValuesHash.rule(req.rule))
        req.product.verification = v(ValuesHash.product(req.product))
        if (req.rounding.kind === 'volume') {
          req.rounding.verification = v(ValuesHash.profile(req.rounding))
        }
      },
    })
    const r = resultOf(o)
    expect(r).not.toBeNull()
    expect(r!.dataVerified).toBe(true)
    expect(codes(r!.warnings).has('unverifiedData')).toBe(false)
  })

  it('testHashIsStable', () => {
    const rule = Lookup.rule(data, 'paracetamol-fever-pain')!
    expect(ValuesHash.rule(rule)).toBe(ValuesHash.rule(rule))
    expect(ValuesHash.rule(rule).length).toBe(64)
  })
})
