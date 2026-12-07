import { beforeEach, describe, expect, it } from 'vitest'
import raw from '../../../data/drugs.json'
import { loadDrugData, normalize, searchDrugs, type Drug } from '.'

describe('DrugSearchTests', () => {
  let drugs: Drug[]
  beforeEach(() => {
    drugs = loadDrugData(raw).drugs
  })

  const ids = (q: string): string[] => searchDrugs(q, drugs).map((h) => h.drug.id)
  const first = (q: string): string | undefined => ids(q)[0]

  it('testEmptyQueryListsAllAlphabetically', () => {
    const all = ids('')
    expect(all.length).toBe(9)
    expect(all[0]).toBe('amoxicillin')
  })

  it('testPartialGenericName', () => {
    expect(first('amox')).toBe('amoxicillin')
    expect(ids('amox').includes('co-amoxiclav')).toBe(true)
    expect(first('para')).toBe('paracetamol')
    expect(first('CETI')).toBe('cetirizine')
  })

  it('testTypos', () => {
    expect(first('amoxicilin')).toBe('amoxicillin')
    expect(first('paracetamo')).toBe('paracetamol')
    expect(first('parcetamol')).toBe('paracetamol')
    expect(first('cetrizine')).toBe('cetirizine')
    expect(first('azithromicin')).toBe('azithromycin')
    expect(first('ibuprophen')).toBe('ibuprofen')
    expect(first('zitromax')).toBe('azithromycin') // brand typo
  })

  it('testGenericRanksAboveBrand', () => {
    const hits = searchDrugs('amox', drugs)
    expect(hits[0]?.matchedBy).toBe('generic')
  })

  it('testBrandAndSynonymMatches', () => {
    const bio = searchDrugs('biogesic', drugs)[0]
    expect(bio?.drug.id).toBe('paracetamol')
    expect(bio?.matchedBy).toBe('brand')
    expect(first('augmentin')).toBe('co-amoxiclav')
    expect(first('acetaminophen')).toBe('paracetamol')
    expect(first('clavulanate')).toBe('co-amoxiclav')
  })

  it('testNoMatch', () => {
    expect(ids('xyzzy')).toEqual([])
    expect(ids('zz')).toEqual([])
  })

  it('testNormalize', () => {
    expect(normalize('  Co-Amoxiclav (Amoxicillin + Clavulanic Acid) ')).toBe('co amoxiclav amoxicillin clavulanic acid')
  })
})
