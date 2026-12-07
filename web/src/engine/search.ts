// Drug search: generic name first (RA 6675), then synonyms, then brand names.
// Tolerates partial words and typos. Port of DrugSearch.swift. Pure function: no UI.

import type { Drug } from './schema'

export type MatchKind = 'generic' | 'synonym' | 'brand'
const KIND_RANK: Record<MatchKind, number> = { generic: 0, synonym: 1, brand: 2 }

export interface DrugSearchHit {
  drug: Drug
  /** The name that matched (generic, synonym or brand). */
  matchedName: string
  matchedBy: MatchKind
  score: number
}

/** Lowercase, strip accents and punctuation, collapse spaces. */
export function normalize(s: string): string {
  const folded = s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  return Array.from(folded, (ch) => (/[\p{L}\p{N}]/u.test(ch) ? ch : ' '))
    .join('')
    .split(' ')
    .filter(Boolean)
    .join(' ')
}

/** Levenshtein edit distance over characters (code points). */
export function distance(a: string[], b: string[]): number {
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  let cur = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    ;[prev, cur] = [cur, prev]
  }
  return prev[b.length]
}

/**
 * Lower is better; null = no match.
 *   0 whole name starts with the query   1 a word starts with the query
 *   2 name contains the query            3+ typo match (3 + edit distance)
 * `q` must already be normalized.
 */
export function score(q: string, name: string): number | null {
  const n = normalize(name)
  if (n.startsWith(q)) return 0
  const words = n.split(' ')
  if (words.some((w) => w.startsWith(q))) return 1
  if (n.includes(q)) return 2
  // Typos: compare the query with the start of each word (and the whole name),
  // allowing 1 edit for short queries and 2 for longer ones.
  const qc = Array.from(q)
  if (qc.length < 3) return null
  const allowed = qc.length <= 4 ? 1 : 2
  let best = Infinity
  for (const w of [...words, n]) {
    const wc = Array.from(w)
    for (const len of [qc.length - 1, qc.length, qc.length + 1]) {
      if (len > 0 && len <= wc.length) best = Math.min(best, distance(qc, wc.slice(0, len)))
    }
    if (wc.length < qc.length) best = Math.min(best, distance(qc, wc))
  }
  return best <= allowed ? 3 + best : null
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Search drugs. Empty query returns all drugs by generic name. */
export function searchDrugs(query: string, drugs: Drug[]): DrugSearchHit[] {
  const q = normalize(query)
  if (!q) {
    return [...drugs]
      .sort((a, b) => byName(a.genericName, b.genericName))
      .map((drug) => ({ drug, matchedName: drug.genericName, matchedBy: 'generic' as const, score: 0 }))
  }
  const hits: DrugSearchHit[] = []
  for (const drug of drugs) {
    const names: [string, MatchKind][] = [
      [drug.genericName, 'generic'],
      ...drug.synonyms.map((s): [string, MatchKind] => [s, 'synonym']),
      ...drug.brandNames.map((b): [string, MatchKind] => [b, 'brand']),
    ]
    let best: DrugSearchHit | null = null
    for (const [name, kind] of names) {
      const s = score(q, name)
      if (s == null) continue
      if (!best || s < best.score || (s === best.score && KIND_RANK[kind] < KIND_RANK[best.matchedBy])) {
        best = { drug, matchedName: name, matchedBy: kind, score: s }
      }
    }
    if (best) hits.push(best)
  }
  return hits.sort(
    (a, b) =>
      a.score - b.score ||
      KIND_RANK[a.matchedBy] - KIND_RANK[b.matchedBy] ||
      byName(a.drug.genericName, b.drug.genericName),
  )
}
