import { describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { loadDrugData } from '../engine'
import {
  autoConfirm,
  chooseDrug,
  chooseRule,
  confirmDose,
  emptyState,
  number,
  patientFrom,
  setFinalQuantity,
  setInput,
  toggleAck,
  view,
  wholeNumber,
  withPatient,
  type ScreenState,
} from './state'

const f = loadDrugData(raw)

/** 12 kg, 2 y, paracetamol fever, 120 mg/5 mL syrup, 15 mg/kg, every 6 h. */
function paracetamol12kg(): ScreenState {
  let s = emptyState
  s = setInput(s, 'weightText', '12')
  s = setInput(s, 'yearsText', '2')
  s = chooseDrug(f, s, 'paracetamol')
  s = setInput(s, 'productId', 'paracetamol-syrup-120-per-5')
  s = setInput(s, 'chosenValueText', '15')
  const rule = view(f, s).rule!
  s = setInput(s, 'frequency', rule.frequencyOptions[0])
  return s
}

function ackAll(s: ScreenState): ScreenState {
  for (const w of view(f, s).result!.warnings) s = toggleAck(f, s, w.code)
  return s
}

describe('parsing', () => {
  it('reads a comma as the decimal mark', () => {
    expect(number('12,5')).toBe(12.5)
    expect(number(' 7.5 ')).toBe(7.5)
  })
  it('rejects unreadable numbers', () => {
    for (const t of ['', '2a', '1.2.3', 'Infinity', '0x10', '-']) expect(number(t)).toBeNull()
  })
  it('whole numbers: empty is not entered, junk is invalid', () => {
    expect(wholeNumber('')).toBeNull()
    expect(wholeNumber(' 3 ')).toBe(3)
    expect(wholeNumber('2a')).toBe('invalid')
    expect(wholeNumber('2.5')).toBe('invalid')
  })
})

describe('patient', () => {
  const base = { ...emptyState.inputs, weightText: '12' }
  it('needs weight and some age', () => {
    expect(patientFrom(base)).toBeNull()
    expect(patientFrom({ ...base, monthsText: '0' })?.ageMonths).toBe(0)
    expect(patientFrom({ ...base, yearsText: '2', monthsText: '3' })?.ageMonths).toBe(27)
  })
  it('"2a" in age blocks the patient instead of reading 0', () => {
    expect(patientFrom({ ...base, yearsText: '2a' })).toBeNull()
    expect(view(f, { ...emptyState, inputs: { ...base, yearsText: '2a' } }).patientError).toBe(true)
  })
  it('months must be 0–11', () => {
    expect(patientFrom({ ...base, yearsText: '1', monthsText: '12' })).toBeNull()
  })
  it('height text that is not a number blocks the patient', () => {
    expect(patientFrom({ ...base, yearsText: '2', heightText: 'abc' })).toBeNull()
    expect(patientFrom({ ...base, yearsText: '2', heightText: '' })?.heightCm).toBeNull()
  })
})

describe('choices', () => {
  it('a drug with one rule selects it; changing drug clears product and manual dose', () => {
    let s = setInput(emptyState, 'manualMgText', '50')
    s = chooseDrug(f, s, 'paracetamol')
    expect(s.inputs.ruleId).toBe('paracetamol-fever-pain')
    expect(s.inputs.manualMgText).toBe('')
    s = setInput(s, 'productId', 'paracetamol-tab-500')
    s = chooseDrug(f, s, 'amoxicillin')
    expect(s.inputs.ruleId).toBeNull()
    expect(s.inputs.productId).toBeNull()
  })
  it('choosing a rule sets its starting value and first frequency; a single-value rule has none', () => {
    let s = chooseDrug(f, emptyState, 'amoxicillin')
    s = setInput(s, 'chosenValueText', '25')
    s = chooseRule(f, s, 'amoxicillin-usual')
    expect(s.inputs.chosenValueText).toBe('20')
    expect(s.inputs.frequency?.label).toBe('every 8 hours')
    s = chooseRule(f, chooseDrug(f, emptyState, 'paracetamol'), 'paracetamol-fever-pain')
    expect(s.inputs.chosenValueText).toBe('15')
    expect(s.inputs.frequency).toEqual(view(f, s).rule!.frequencyOptions[0])
    s = chooseRule(f, chooseDrug(f, emptyState, 'ibuprofen'), view(f, chooseDrug(f, emptyState, 'ibuprofen')).rules[0].id)
    expect(s.inputs.chosenValueText).toBe('')
  })

  it('autoConfirm confirms the calculated dose without warning taps, recording the warnings', () => {
    const s = autoConfirm(f, paracetamol12kg())
    const c = view(f, s).confirmed
    expect(c).toBeTruthy()
    expect(c!.acknowledgedWarnings.size).toBeGreaterThan(0)
  })
})

describe('confirmation', () => {
  it('12 kg paracetamol calculates and confirms', () => {
    let s = ackAll(paracetamol12kg())
    const v = view(f, s)
    expect(v.result).not.toBeNull()
    expect(v.canConfirm).toBe(true)
    s = confirmDose(f, s)
    expect(view(f, s).confirmed).not.toBeNull()
    expect(view(f, s).confirmed!.editedByDoctor).toBe(false)
  })

  it('editing the final amount after confirming removes the confirmation', () => {
    let s = confirmDose(f, ackAll(paracetamol12kg()))
    expect(view(f, s).confirmed).not.toBeNull()
    s = setFinalQuantity(f, s, '5')
    expect(view(f, s).confirmed).toBeNull()
  })

  it('un-acknowledging a warning after confirming removes the confirmation', () => {
    let s = ackAll(paracetamol12kg())
    const codes = view(f, s).result!.warnings.map((w) => w.code)
    expect(codes.length).toBeGreaterThan(0) // draft data always warns
    s = confirmDose(f, s)
    s = toggleAck(f, s, codes[0])
    const v = view(f, s)
    expect(v.confirmed).toBeNull()
    expect(v.canConfirm).toBe(false)
  })

  it('changing the weight drops acknowledgements, the edited amount and the confirmation', () => {
    let s = setFinalQuantity(f, ackAll(paracetamol12kg()), '7')
    s = confirmDose(f, s)
    s = setInput(s, 'weightText', '13')
    const v = view(f, s)
    expect(v.acknowledged).toEqual([])
    expect(v.confirmed).toBeNull()
    expect(v.finalText).not.toBe('7')
  })

  it('cannot confirm with warnings unacknowledged', () => {
    const s = confirmDose(f, paracetamol12kg())
    const v = view(f, s)
    expect(v.confirmed).toBeNull()
    expect(v.error).toMatch(/acknowledge/)
  })

  it('an empty final amount is refused', () => {
    const s = confirmDose(f, setFinalQuantity(f, ackAll(paracetamol12kg()), ''))
    expect(view(f, s).error).toMatch(/above 0/)
  })

  it('36 mL override confirms and is flagged above the cap', () => {
    let s = setFinalQuantity(f, ackAll(paracetamol12kg()), '36')
    s = confirmDose(f, s)
    const c = view(f, s).confirmed!
    expect(c.editedByDoctor).toBe(true)
    expect(c.finalQuantity).toBe(36)
    expect(c.finalExceedsRuleMaximum).toBe(true)
  })
})

describe('switching to a saved patient', () => {
  const base = {
    middleName: '', sex: 'female' as const, address: 'Manila', consent: { date: '2026-01-01', by: 'parent' as const },
    createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
  }
  const A = { ...base, id: 'a', lastName: 'Aquino', firstName: 'Ana', birthDate: '2024-06-10', weights: [{ date: '2026-11-01', kg: 12 }] }
  const B = { ...base, id: 'b', lastName: 'Bautista', firstName: 'Bea', birthDate: '2020-01-05', weights: [{ date: '2026-10-01', kg: 19 }, { date: '2026-12-01', kg: 20.5 }] }

  it('clears everything that belonged to the previous child', () => {
    let s = withPatient(f, paracetamol12kg(), A, '2026-12-07')
    s = setInput(s, 'chosenValueText', '15')
    s = setInput(s, 'kidneyProblem', true)
    s = setInput(s, 'heightText', '88')
    s = setInput(s, 'manualMgText', '180')
    s = setInput(s, 'frequency', view(f, s).rule!.frequencyOptions[0])
    s = ackAll(s)
    s = confirmDose(f, s)
    const b = withPatient(f, s, B, '2026-12-07')
    expect(b.inputs).toMatchObject({
      patientId: 'b', weightText: '20.5', yearsText: '6', monthsText: '11',
      kidneyProblem: false, heightText: '', manualMgText: '',
    })
    // The rule's starting values come back instead of the previous child's pick.
    const rule = view(f, b).rule!
    expect(b.inputs.chosenValueText).toBe(rule.defaultValue != null ? String(rule.defaultValue) : '')
    expect(b.confirm).toEqual(emptyState.confirm)
    // Drug, indication and product are not about the child, so they stay.
    expect(b.inputs.drugId).toBe(s.inputs.drugId)
    expect(b.inputs.ruleId).toBe(s.inputs.ruleId)
    expect(b.inputs.productId).toBe(s.inputs.productId)
    expect(b.inputs.frequency).toEqual(rule.frequencyOptions[0])
    expect(view(f, b).confirmed).toBeFalsy()
  })

  it('a patient with no weight or age gives empty fields, not the previous ones', () => {
    const s = withPatient(f, paracetamol12kg(), { ...A, weights: [] }, '2026-12-07')
    expect(s.inputs.weightText).toBe('')
    const t = withPatient(f, s, { ...B, birthDate: '2027-01-01' }, '2026-12-07')
    expect(t.inputs).toMatchObject({ yearsText: '', monthsText: '', weightText: '20.5' })
  })
})
