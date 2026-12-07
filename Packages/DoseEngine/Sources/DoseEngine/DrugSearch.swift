// Drug search: generic name first (RA 6675), then synonyms, then brand names.
// Tolerates partial words and typos. Pure function: no UI.

import Foundation

public struct DrugSearchHit: Hashable, Sendable {
    public var drug: Drug
    /// The name that matched (generic, synonym or brand).
    public var matchedName: String
    public var matchedBy: MatchKind
    public var score: Int

    public enum MatchKind: Int, Hashable, Sendable, Comparable {
        case generic = 0, synonym = 1, brand = 2
        public static func < (a: Self, b: Self) -> Bool { a.rawValue < b.rawValue }
    }
}

public enum DrugSearch {
    /// Lowercase, strip accents and punctuation, collapse spaces.
    public static func normalize(_ s: String) -> String {
        let folded = s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_US_POSIX"))
        let mapped = folded.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) ? Character($0) : " " }
        return String(mapped).split(separator: " ").joined(separator: " ")
    }

    /// Levenshtein edit distance.
    static func distance(_ a: [Character], _ b: [Character]) -> Int {
        if a.isEmpty { return b.count }
        if b.isEmpty { return a.count }
        var prev = Array(0...b.count)
        var cur = [Int](repeating: 0, count: b.count + 1)
        for i in 1...a.count {
            cur[0] = i
            for j in 1...b.count {
                cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
            }
            swap(&prev, &cur)
        }
        return prev[b.count]
    }

    /// Lower is better; nil = no match.
    ///   0 whole name starts with the query   1 a word starts with the query
    ///   2 name contains the query            3+ typo match (3 + edit distance)
    static func score(query q: String, name: String) -> Int? {
        let n = normalize(name)
        if n.hasPrefix(q) { return 0 }
        let words = n.split(separator: " ").map(String.init)
        if words.contains(where: { $0.hasPrefix(q) }) { return 1 }
        if n.contains(q) { return 2 }
        // Typos: compare the query with the start of each word (and the whole name),
        // allowing 1 edit for short queries and 2 for longer ones.
        let qc = Array(q)
        guard qc.count >= 3 else { return nil }
        let allowed = qc.count <= 4 ? 1 : 2
        var best = Int.max
        for w in words + [n] {
            let wc = Array(w)
            for len in [qc.count - 1, qc.count, qc.count + 1] where len > 0 && len <= wc.count {
                best = min(best, distance(qc, Array(wc.prefix(len))))
            }
            if wc.count < qc.count { best = min(best, distance(qc, wc)) }
        }
        return best <= allowed ? 3 + best : nil
    }

    /// Search drugs. Empty query returns all drugs by generic name.
    public static func search(_ query: String, in drugs: [Drug]) -> [DrugSearchHit] {
        let q = normalize(query)
        guard !q.isEmpty else {
            return drugs.sorted { $0.genericName < $1.genericName }
                .map { DrugSearchHit(drug: $0, matchedName: $0.genericName, matchedBy: .generic, score: 0) }
        }
        var hits: [DrugSearchHit] = []
        for drug in drugs {
            let names: [(String, DrugSearchHit.MatchKind)] =
                [(drug.genericName, .generic)] + drug.synonyms.map { ($0, .synonym) } + drug.brandNames.map { ($0, .brand) }
            let best = names.compactMap { name, kind in score(query: q, name: name).map { (name, kind, $0) } }
                .min { ($0.2, $0.1) < ($1.2, $1.1) }
            if let (name, kind, s) = best {
                hits.append(DrugSearchHit(drug: drug, matchedName: name, matchedBy: kind, score: s))
            }
        }
        return hits.sorted { ($0.score, $0.matchedBy, $0.drug.genericName) < ($1.score, $1.matchedBy, $1.drug.genericName) }
    }
}
