// Models for the versioned drug data file (data/drugs.json).
//
// Units, everywhere:
//   - mass in mg (zinc: mg of ELEMENTAL zinc; co-amoxiclav: mg of AMOXICILLIN)
//   - volume in mL
//   - age in whole months
//   - weight in kg
//
// JSON keys are snake_case; decode with `DrugDataFile.decode(from:)`, which converts them.

import Foundation

// MARK: - Shared pieces

/// A min...max range. min == max means a single value.
/// Where a rule gives a range, the doctor must pick a value inside it each time.
public struct ValueRange: Codable, Hashable, Sendable {
    public var min: Double
    public var max: Double
}

/// Where a value came from. `url` is nil when the source has no public link (needs a TODO).
public struct Reference: Codable, Hashable, Sendable {
    public var name: String
    public var url: String?
    public var section: String?
}

/// Physician verification. `valuesHash` is the hash of the item's values when it was
/// verified; if the values change, the hash no longer matches and the item counts as
/// unverified again (enforced by the engine from Milestone 2).
public struct Verification: Codable, Hashable, Sendable {
    public var verified: Bool
    public var verifiedBy: String?
    public var verifiedOn: String?
    public var valuesHash: String?

    public static let unverified = Verification(verified: false, verifiedBy: nil, verifiedOn: nil, valuesHash: nil)
}

// MARK: - Drugs

/// RA 9165 class, using the PNF 8th ed. legend.
/// Anything other than `.none` can NEVER be issued as an e-prescription.
public enum ControlledClass: String, Codable, Hashable, Sendable {
    /// Not controlled.
    case none
    /// Dangerous Drug Preparation: DOH Official (Yellow) Rx form only.
    case a1 = "A1"
    /// PNF symbol "⊗": personalized Rx with the S2 license number.
    case s2Personalized = "S2_personalized"
    /// Contains Controlled Chemicals: personalized Rx with the S2 license number.
    case a2 = "A2"
}

public struct Drug: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var genericName: String
    public var brandNames: [String]
    public var synonyms: [String]
    public var drugClass: String
    /// Antibiotic, anti-infective or antiviral: one drug per e-Rx, valid 7 days.
    public var isAntiInfective: Bool
    public var controlled: ControlledClass
    /// nil = not yet set (TODO). The kidney warning treats nil as "unknown, check".
    public var renallyCleared: Bool?
    /// Covers the safety fields above (controlled, isAntiInfective, renallyCleared) and brand names.
    public var verification: Verification
    public var inPnf: Bool
    public var pnfFlags: [String]
    public var notes: [String]
    public var todos: [String]
}

// MARK: - Products

public enum ProductForm: String, Codable, Hashable, Sendable {
    case suspension, syrup, drops, solution
    case tablet, capsule
    case chewableTablet = "chewable_tablet"
    case dispersibleTablet = "dispersible_tablet"

    public var isLiquid: Bool {
        switch self {
        case .suspension, .syrup, .drops, .solution: true
        case .tablet, .capsule, .chewableTablet, .dispersibleTablet: false
        }
    }
}

public enum Strength: Hashable, Sendable {
    /// `amountMg` of the strength basis in `perMl` mL (e.g. 120 mg per 5 mL).
    case perVolume(amountMg: Double, perMl: Double)
    /// `amountMg` in one tablet or capsule.
    case perUnit(amountMg: Double)

    /// mg per mL for liquids; nil for tablets/capsules.
    public var mgPerMl: Double? {
        if case let .perVolume(amount, per) = self { return amount / per }
        return nil
    }

    public var amountMg: Double {
        switch self {
        case let .perVolume(amount, _): amount
        case let .perUnit(amount): amount
        }
    }
}

extension Strength: Codable {
    private enum CodingKeys: String, CodingKey { case kind, amountMg, perMl }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "per_volume":
            self = .perVolume(amountMg: try c.decode(Double.self, forKey: .amountMg),
                              perMl: try c.decode(Double.self, forKey: .perMl))
        case "per_unit":
            self = .perUnit(amountMg: try c.decode(Double.self, forKey: .amountMg))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown strength kind \"\(other)\"")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case let .perVolume(amount, per):
            try c.encode("per_volume", forKey: .kind)
            try c.encode(amount, forKey: .amountMg)
            try c.encode(per, forKey: .perMl)
        case let .perUnit(amount):
            try c.encode("per_unit", forKey: .kind)
            try c.encode(amount, forKey: .amountMg)
        }
    }
}

public struct Product: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var drugId: String
    public var form: ProductForm
    /// Strength exactly as written on the label / in the PNF.
    public var labelText: String
    /// What `strength.amountMg` measures: "paracetamol", "amoxicillin", "elemental zinc", ...
    public var strengthBasis: String
    public var strength: Strength
    /// Co-amoxiclav only: mg of clavulanic acid in the same amount (perMl mL or one unit).
    public var clavulanateMg: Double?
    /// Tablets only: true if scored so it can be halved. nil for liquids.
    public var scored: Bool?
    public var inPnf: Bool
    public var pnfEdition: String?
    /// Philippine FDA registration number, once checked.
    public var fdaRegistration: String?
    public var roundingProfileId: String
    public var verification: Verification
    public var todos: [String]

    /// Amoxicillin : clavulanate ratio (e.g. 7.0 for 7:1). nil if not a clavulanate product.
    public var clavulanateRatio: Double? {
        guard let clav = clavulanateMg, clav > 0 else { return nil }
        return strength.amountMg / clav
    }
}

// MARK: - Rounding

/// Pick the first tier whose upper bound contains the raw volume, then round to the
/// nearest `stepMl`. `maxMl` nil = no upper bound. `maxInclusive` false = "less than maxMl".
public struct VolumeTier: Codable, Hashable, Sendable {
    public var maxMl: Double?
    public var maxInclusive: Bool
    public var stepMl: Double
}

public enum RoundingProfile: Hashable, Sendable, Identifiable {
    case volume(VolumeRounding)
    case unit(UnitRounding)

    public var id: String {
        switch self {
        case let .volume(v): v.id
        case let .unit(u): u.id
        }
    }
}

public struct VolumeRounding: Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    public var tiers: [VolumeTier]
    public var reference: Reference
    public var verification: Verification
    public var todos: [String]
}

public struct UnitRounding: Codable, Hashable, Sendable {
    public var id: String
    public var name: String
    /// Smallest fraction of a tablet allowed when the product is scored (e.g. 0.5).
    public var scoredStep: Double
    /// Step when not scored (normally 1 = whole tablets only).
    public var unscoredStep: Double
    public var reference: Reference
    public var verification: Verification
    public var todos: [String]
}

extension RoundingProfile: Codable {
    private enum KindKey: String, CodingKey { case kind }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: KindKey.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "volume": self = .volume(try VolumeRounding(from: decoder))
        case "unit": self = .unit(try UnitRounding(from: decoder))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown rounding kind \"\(other)\"")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: KindKey.self)
        switch self {
        case let .volume(v): try c.encode("volume", forKey: .kind); try v.encode(to: encoder)
        case let .unit(u): try c.encode("unit", forKey: .kind); try u.encode(to: encoder)
        }
    }
}

// MARK: - Dose rules

/// A dosing frequency the doctor can pick. `dosesPerDay` is what the engine uses to
/// convert between per-dose and per-day amounts.
public struct FrequencyOption: Codable, Hashable, Sendable {
    public var label: String
    public var dosesPerDay: Int
    public var intervalHours: ValueRange
}

public struct AgeBand: Codable, Hashable, Sendable {
    public var minAgeMonths: Int
    /// Exclusive upper bound. nil = no upper bound.
    public var maxAgeMonths: Int?
    public var doseMg: Double
}

/// The four rule types are kept strictly apart so mg/kg/dose and mg/kg/day can never be
/// mixed up: each case carries its own, differently named value.
public enum RuleDose: Hashable, Sendable {
    case mgPerKgDose(ValueRange)
    case mgPerKgDay(ValueRange)
    case fixedAgeBand([AgeBand])
    /// Body-surface-area based (Mosteller). No v1 drug uses it.
    case bsa(mgPerM2Dose: ValueRange)
}

extension RuleDose: Codable {
    private enum CodingKeys: String, CodingKey { case type, mgPerKgDose, mgPerKgDay, bands, mgPerM2Dose }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .type) {
        case "mg_per_kg_dose": self = .mgPerKgDose(try c.decode(ValueRange.self, forKey: .mgPerKgDose))
        case "mg_per_kg_day": self = .mgPerKgDay(try c.decode(ValueRange.self, forKey: .mgPerKgDay))
        case "fixed_age_band": self = .fixedAgeBand(try c.decode([AgeBand].self, forKey: .bands))
        case "bsa": self = .bsa(mgPerM2Dose: try c.decode(ValueRange.self, forKey: .mgPerM2Dose))
        case let other:
            throw DecodingError.dataCorruptedError(forKey: .type, in: c, debugDescription: "unknown rule type \"\(other)\"")
        }
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch self {
        case let .mgPerKgDose(r): try c.encode("mg_per_kg_dose", forKey: .type); try c.encode(r, forKey: .mgPerKgDose)
        case let .mgPerKgDay(r): try c.encode("mg_per_kg_day", forKey: .type); try c.encode(r, forKey: .mgPerKgDay)
        case let .fixedAgeBand(b): try c.encode("fixed_age_band", forKey: .type); try c.encode(b, forKey: .bands)
        case let .bsa(r): try c.encode("bsa", forKey: .type); try c.encode(r, forKey: .mgPerM2Dose)
        }
    }
}

public struct ClavulanateLimit: Codable, Hashable, Sendable {
    public var maxMgPerKgDay: Double
    public var maxMgDay: Double
}

public struct AgeWarning: Codable, Hashable, Sendable {
    public var belowAgeMonths: Int
    public var message: String
}

public struct DoseRule: Codable, Hashable, Sendable, Identifiable {
    public var id: String
    public var drugId: String
    public var indication: String
    public var dose: RuleDose
    public var frequencyOptions: [FrequencyOption]

    // Caps. nil = not known yet; the data file must carry a TODO naming the field.
    public var maxDoseMg: Double?
    public var maxDailyMg: Double?
    public var maxMgPerKgDay: Double?
    public var adultMaxDoseMg: Double?
    public var adultMaxDailyMg: Double?

    /// Co-amoxiclav: clavulanic acid limit (both apply; the lower wins).
    public var clavulanateLimit: ClavulanateLimit?

    // Who may receive it. minAgeMonths and minWeightKg are HARD blocks.
    public var minAgeMonths: Int?
    public var maxAgeMonths: Int?
    public var minWeightKg: Double?
    /// Above this weight the rule does not apply (warning).
    public var maxWeightKg: Double?
    public var ageWarnings: [AgeWarning]

    public var durationDays: ValueRange?
    public var reference: Reference
    public var notes: [String]
    public var todos: [String]
    public var verification: Verification
}

// MARK: - Weight-for-age plausibility check

/// Flags a weight that looks wrong for the age (typo, wrong unit) or well above expected.
/// ratio = actual weight / expected weight for age.
public struct WeightCheckConfig: Codable, Hashable, Sendable {
    public enum Method: String, Codable, Hashable, Sendable {
        /// APLS formulas: <12 months 0.5 x months + 4; 1-5 y 2 x years + 8; 6-12 y 3 x years + 7.
        case aplsAgeFormula = "apls_age_formula"
    }
    public var method: Method
    public var minAgeMonths: Int
    /// Exclusive. Above this age the check is skipped.
    public var maxAgeMonths: Int
    public var implausibleLowRatio: Double
    public var implausibleHighRatio: Double
    public var heavyRatio: Double
    public var reference: Reference
    public var verification: Verification
    public var todos: [String]
}

// MARK: - The whole file

public struct DrugDataFile: Codable, Hashable, Sendable {
    public var schemaVersion: Int
    public var dataVersion: String
    public var generatedOn: String
    public var disclaimer: String
    public var weightCheck: WeightCheckConfig
    public var drugs: [Drug]
    public var products: [Product]
    public var roundingProfiles: [RoundingProfile]
    public var rules: [DoseRule]

    public static func decode(from data: Data) throws -> DrugDataFile {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return try decoder.decode(DrugDataFile.self, from: data)
    }
}
