import { beforeEach, describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import {
  DrugDataLoadError,
  RuleDoseSchema,
  UNVERIFIED,
  camelKeys,
  clavulanateRatio,
  decodeDrugData,
  loadDrugData,
  mgPerMl,
  todoFields,
  validate,
  type DrugDataFile,
} from '.'

/** Loads the real shipped data file: app/data/drugs.json. */
const fixtureFile = (): DrugDataFile => decodeDrugData(structuredClone(raw))

/** Checks on the shipped data file itself. */
describe('ShippedDataTests', () => {
  it('testShippedFileLoadsWithNoProblems', () => {
    const issues = validate(fixtureFile())
    expect(issues, '\n' + issues.join('\n')).toEqual([])
    expect(() => loadDrugData(structuredClone(raw))).not.toThrow()
  })

  it('testAllVersion1DrugsArePresent', () => {
    const ids = new Set(fixtureFile().drugs.map((d) => d.id))
    const expected = new Set([
      'paracetamol', 'ibuprofen', 'amoxicillin', 'co-amoxiclav', 'cefuroxime',
      'azithromycin', 'clarithromycin', 'cetirizine', 'zinc',
    ])
    expect(ids).toEqual(expected)
  })

  /** Safety rule: nothing ships verified. Only Doc Yee can verify, on the device. */
  it('testEverythingShipsUnverified', () => {
    const d = fixtureFile()
    for (const drug of d.drugs) expect(drug.verification, `drug ${drug.id}`).toEqual(UNVERIFIED)
    for (const r of d.rules) expect(r.verification, `rule ${r.id}`).toEqual(UNVERIFIED)
    for (const p of d.products) expect(p.verification, `product ${p.id}`).toEqual(UNVERIFIED)
    for (const profile of d.roundingProfiles) expect(profile.verification, `profile ${profile.id}`).toEqual(UNVERIFIED)
  })

  it('testNoVersion1DrugIsControlled', () => {
    for (const drug of fixtureFile().drugs) expect(drug.controlled, drug.id).toBe('none')
  })

  it('testAntiInfectivesAreFlagged', () => {
    const flagged = new Set(fixtureFile().drugs.filter((d) => d.isAntiInfective).map((d) => d.id))
    expect(flagged).toEqual(new Set(['amoxicillin', 'co-amoxiclav', 'cefuroxime', 'azithromycin', 'clarithromycin']))
  })

  it('testEveryRuleHasAReference', () => {
    for (const r of fixtureFile().rules) {
      expect(r.reference.name.trim().length === 0, r.id).toBe(false)
    }
  })

  /** mg/kg/dose and mg/kg/day decode to different cases and can never be confused. */
  it('testRuleTypesDecodeToTheRightCase', () => {
    const rules = new Map(fixtureFile().rules.map((r) => [r.id, r]))
    expect(rules.get('paracetamol-fever-pain')?.dose).toEqual({ type: 'mg_per_kg_dose', mgPerKgDose: { min: 10, max: 15 } })
    expect(rules.get('amoxicillin-cap-high')?.dose).toEqual({ type: 'mg_per_kg_day', mgPerKgDay: { min: 80, max: 90 } })
    const cet = rules.get('cetirizine-allergy')?.dose
    if (cet?.type !== 'fixed_age_band') throw new Error('cetirizine should be a fixed age band rule')
    expect(cet.bands.map((b) => b.doseMg)).toEqual([2.5, 5])
  })

  it('testLiquidConcentrations', () => {
    const p = new Map(fixtureFile().products.map((x) => [x.id, x]))
    const conc = (id: string) => {
      const prod = p.get(id)
      return prod ? mgPerMl(prod.strength) : undefined
    }
    expect(conc('paracetamol-syrup-120-per-5')).toBe(24)
    expect(conc('paracetamol-syrup-250-per-5')).toBe(50)
    expect(conc('amoxicillin-susp-250-per-5')).toBe(50)
    expect(conc('cetirizine-drops-10-per-1')).toBe(10)
    expect(conc('paracetamol-tab-500')).toBeNull()
  })

  it('testCoAmoxiclavRatios', () => {
    const p = new Map(fixtureFile().products.map((x) => [x.id, x]))
    const ratio = (id: string) => {
      const prod = p.get(id)
      return (prod ? clavulanateRatio(prod) : null) ?? -1
    }
    const close = (actual: number, expected: number, accuracy: number) =>
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(accuracy)
    close(ratio('co-amoxiclav-susp-125-31-25-per-5'), 4, 0.01)
    close(ratio('co-amoxiclav-susp-250-62-5-per-5'), 4, 0.01)
    close(ratio('co-amoxiclav-tab-500-125'), 4, 0.01)
    close(ratio('co-amoxiclav-susp-200-28-5-per-5'), 7, 0.05)
    close(ratio('co-amoxiclav-susp-400-57-per-5'), 7, 0.05)
    close(ratio('co-amoxiclav-tab-875-125'), 7, 0.01)
    close(ratio('co-amoxiclav-susp-600-42-9-per-5'), 14, 0.05)
  })

  it('testProductsOutsidePnfAreMarked', () => {
    const notInPnf = new Set(fixtureFile().products.filter((p) => !p.inPnf).map((p) => p.id))
    expect(notInPnf).toEqual(new Set([
      'amoxicillin-susp-125-per-5', 'amoxicillin-susp-500-per-5',
      'co-amoxiclav-susp-125-31-25-per-5', 'co-amoxiclav-susp-250-62-5-per-5',
    ]))
  })
})

/** The validator must catch broken data. Each test breaks one thing in a copy of the real file. */
describe('ValidatorTests', () => {
  let base: DrugDataFile
  beforeEach(() => {
    base = fixtureFile()
  })

  const issues = (change: (d: DrugDataFile) => void): string[] => {
    const d = structuredClone(base)
    change(d)
    return validate(d)
  }

  const assertCaught = (needle: string, change: (d: DrugDataFile) => void) => {
    const found = issues(change)
    expect(
      found.some((s) => s.includes(needle)),
      `expected an issue containing "${needle}", got:\n` + found.join('\n'),
    ).toBe(true)
  }

  const ruleIndex = (d: DrugDataFile, id: string) => d.rules.findIndex((r) => r.id === id)
  const productIndex = (d: DrugDataFile, id: string) => d.products.findIndex((p) => p.id === id)

  it('testDuplicateId', () => {
    assertCaught('duplicate id', (d) => {
      d.rules.push(d.rules[0])
    })
  })

  it('testUnknownDrugId', () => {
    assertCaught('unknown drug_id', (d) => {
      d.rules[0].drugId = 'no-such-drug'
    })
  })

  it('testPerDoseTimesFrequencyAboveDailyCap', () => {
    // 15 mg/kg/dose x 4 = 60 mg/kg/day; a 50 mg/kg/day cap must be flagged.
    assertCaught('exceeds max_mg_per_kg_day', (d) => {
      d.rules[ruleIndex(d, 'paracetamol-fever-pain')].maxMgPerKgDay = 50
    })
  })

  it('testNullCapWithoutTodo', () => {
    assertCaught('max_dose_mg is null but no TODO', (d) => {
      const i = ruleIndex(d, 'ibuprofen-fever-pain')
      d.rules[i].todos = d.rules[i].todos.filter((t) => !t.includes('max_dose_mg'))
    })
  })

  /** A TODO naming only adult_max_dose_mg must not cover a missing max_dose_mg. */
  it('testTodoFieldMustMatchExactly', () => {
    assertCaught('max_dose_mg is null but no TODO', (d) => {
      const i = ruleIndex(d, 'paracetamol-fever-pain')
      d.rules[i].maxDoseMg = null
      d.rules[i].todos = ['TODO(adult_max_dose_mg): only the adult cap is named here.']
    })
  })

  it('testTodoFieldParsing', () => {
    expect(todoFields(['TODO(a_b, c.d): x', 'TODO(e): y', 'note without tag'])).toEqual(new Set(['a_b', 'c.d', 'e']))
  })

  it('testVerifiedWithoutHash', () => {
    assertCaught('verified item needs', (d) => {
      d.rules[0].verification = { verified: true, verifiedBy: 'Dr X', verifiedOn: '2026-12-07', valuesHash: null }
    })
  })

  it('testOverlappingAgeBands', () => {
    assertCaught('must not overlap', (d) => {
      d.rules[ruleIndex(d, 'cetirizine-allergy')].dose = {
        type: 'fixed_age_band',
        bands: [
          { minAgeMonths: 24, maxAgeMonths: 80, doseMg: 2.5 },
          { minAgeMonths: 72, maxAgeMonths: 144, doseMg: 5 },
        ],
      }
    })
  })

  it('testAgeBandAboveDailyCap', () => {
    assertCaught('exceeds max_daily_mg', (d) => {
      d.rules[ruleIndex(d, 'cetirizine-allergy')].maxDailyMg = 8 // 5 mg x 2 = 10
    })
  })

  it('testRangeMinAboveMax', () => {
    assertCaught('min 20 > max 10', (d) => {
      d.rules[ruleIndex(d, 'paracetamol-fever-pain')].dose = { type: 'mg_per_kg_dose', mgPerKgDose: { min: 20, max: 10 } }
    })
  })

  it('testLiquidWithTabletStrength', () => {
    assertCaught('liquid form needs per_volume', (d) => {
      d.products[productIndex(d, 'paracetamol-syrup-250-per-5')].strength = { kind: 'per_unit', amountMg: 250 }
    })
  })

  it('testWrongRoundingProfileKind', () => {
    assertCaught('wrong kind', (d) => {
      d.products[productIndex(d, 'paracetamol-syrup-250-per-5')].roundingProfileId = 'tablet-halves'
    })
  })

  it('testCoAmoxiclavProductMissingClavulanate', () => {
    assertCaught('clavulanate_mg is required', (d) => {
      d.products[productIndex(d, 'co-amoxiclav-susp-400-57-per-5')].clavulanateMg = null
    })
  })

  it('testNegativeDose', () => {
    assertCaught('must be a positive number', (d) => {
      d.rules[ruleIndex(d, 'amoxicillin-usual')].maxDoseMg = -1
    })
  })

  it('testUnknownRuleTypeIsRejected', () => {
    const json: unknown = JSON.parse('{"type": "mg_per_lb", "mg_per_lb": {"min": 1, "max": 2}}')
    expect(() => RuleDoseSchema.parse(camelKeys(json))).toThrow()
  })

  it('testLoadThrowsOnInvalidData', () => {
    const bad = structuredClone(raw)
    bad.rules[0].drug_id = 'no-such-drug'
    let caught: unknown = null
    try {
      loadDrugData(bad)
    } catch (e) {
      caught = e
    }
    // Must fail validation, not decoding: proves the decode worked and the check ran.
    expect(caught).toBeInstanceOf(DrugDataLoadError)
    const err = caught as DrugDataLoadError
    expect(err.kind, `expected invalid, got ${String(caught)}`).toBe('invalid')
    expect(err.issues.some((s) => s.includes('unknown drug_id'))).toBe(true)
  })
})
