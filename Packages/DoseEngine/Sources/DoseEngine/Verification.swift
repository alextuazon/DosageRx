// Values hash and verification status.
//
// An item counts as verified only if `verified` is true AND the stored values_hash equals
// the hash of its current values. Any edit to a value (or a new data file that changes it)
// makes the hashes differ, so the item silently drops back to unverified.
// Notes, TODOs and the verification block itself are left out of the hash, so editing a
// note does not reset verification.

import CryptoKit
import Foundation

public enum ValuesHash {
    static func sha256<T: Encodable>(_ value: T) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        // Encoding our own plain value types cannot fail; crash loudly in development if it ever does.
        let data = try! encoder.encode(value)
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func of(_ drug: Drug) -> String {
        var d = drug
        d.verification = .unverified; d.todos = []; d.notes = []
        return sha256(d)
    }

    public static func of(_ product: Product) -> String {
        var p = product
        p.verification = .unverified; p.todos = []
        return sha256(p)
    }

    public static func of(_ rule: DoseRule) -> String {
        var r = rule
        r.verification = .unverified; r.todos = []; r.notes = []
        return sha256(r)
    }

    public static func of(_ profile: RoundingProfile) -> String {
        switch profile {
        case var .volume(v):
            v.verification = .unverified; v.todos = []
            return sha256(RoundingProfile.volume(v))
        case var .unit(u):
            u.verification = .unverified; u.todos = []
            return sha256(RoundingProfile.unit(u))
        }
    }

    public static func of(_ config: WeightCheckConfig) -> String {
        var c = config
        c.verification = .unverified; c.todos = []
        return sha256(c)
    }
}

extension Verification {
    /// True only if marked verified and the hash matches the item's current values.
    public func isValid(forHash currentHash: String) -> Bool {
        verified && verifiedBy != nil && verifiedOn != nil && valuesHash == currentHash
    }
}

extension Drug { public var isVerified: Bool { verification.isValid(forHash: ValuesHash.of(self)) } }
extension Product { public var isVerified: Bool { verification.isValid(forHash: ValuesHash.of(self)) } }
extension DoseRule { public var isVerified: Bool { verification.isValid(forHash: ValuesHash.of(self)) } }
extension WeightCheckConfig { public var isVerified: Bool { verification.isValid(forHash: ValuesHash.of(self)) } }
extension RoundingProfile {
    public var verification: Verification {
        switch self {
        case let .volume(v): v.verification
        case let .unit(u): u.verification
        }
    }
    public var isVerified: Bool { verification.isValid(forHash: ValuesHash.of(self)) }
}

// MARK: - Lookups

extension DrugDataFile {
    public func drug(_ id: String) -> Drug? { drugs.first { $0.id == id } }
    public func product(_ id: String) -> Product? { products.first { $0.id == id } }
    public func rule(_ id: String) -> DoseRule? { rules.first { $0.id == id } }
    public func roundingProfile(_ id: String) -> RoundingProfile? { roundingProfiles.first { $0.id == id } }
    public func products(forDrug id: String) -> [Product] { products.filter { $0.drugId == id } }
    public func rules(forDrug id: String) -> [DoseRule] { rules.filter { $0.drugId == id } }

    /// Builds a dose request from ids. Returns nil if any id is unknown.
    public func request(patient: Patient, ruleId: String, productId: String,
                        chosenValue: Double? = nil, frequency: FrequencyOption? = nil) -> DoseRequest? {
        guard let rule = rule(ruleId), let drug = drug(rule.drugId), let product = product(productId),
              let rounding = roundingProfile(product.roundingProfileId) else { return nil }
        return DoseRequest(patient: patient, drug: drug, rule: rule, product: product, rounding: rounding,
                           chosenValue: chosenValue, frequency: frequency,
                           siblingProducts: products(forDrug: drug.id), weightCheck: weightCheck)
    }
}
