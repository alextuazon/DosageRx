// Patient input, BSA, weight-for-age check, rounding and number formatting.
// Pure functions: no UI, no storage.

import Foundation

// MARK: - Patient

public struct Patient: Hashable, Sendable {
    public var weightKg: Double
    /// Total age in whole months.
    public var ageMonths: Int
    public var heightCm: Double?
    /// The "kidney problem" flag.
    public var kidneyProblem: Bool

    public init(weightKg: Double, ageMonths: Int, heightCm: Double? = nil, kidneyProblem: Bool = false) {
        self.weightKg = weightKg
        self.ageMonths = ageMonths
        self.heightCm = heightCm
        self.kidneyProblem = kidneyProblem
    }

    /// Age entered as years + months.
    public init(weightKg: Double, years: Int, months: Int, heightCm: Double? = nil, kidneyProblem: Bool = false) {
        self.init(weightKg: weightKg, ageMonths: years * 12 + months, heightCm: heightCm, kidneyProblem: kidneyProblem)
    }
}

/// Mosteller body surface area in m²: sqrt(height cm × weight kg / 3600).
public func mostellerBSA(heightCm: Double, weightKg: Double) -> Double {
    (heightCm * weightKg / 3600).squareRoot()
}

// MARK: - Weight for age

public enum WeightStatus: Hashable, Sendable {
    case notChecked
    case plausible(expectedKg: Double, ratio: Double)
    case heavy(expectedKg: Double, ratio: Double)
    case implausibleLow(expectedKg: Double, ratio: Double)
    case implausibleHigh(expectedKg: Double, ratio: Double)
}

public enum WeightCheck {
    /// Expected weight for age (kg) by the APLS formulas, using whole years as APLS does.
    public static func aplsExpectedKg(ageMonths: Int) -> Double {
        if ageMonths < 12 { return 0.5 * Double(ageMonths) + 4 }
        let years = Double(ageMonths / 12)
        if ageMonths < 72 { return 2 * years + 8 }
        return 3 * years + 7
    }

    public static func status(_ patient: Patient, config: WeightCheckConfig?) -> WeightStatus {
        guard let c = config, patient.ageMonths >= c.minAgeMonths, patient.ageMonths < c.maxAgeMonths else { return .notChecked }
        let expected: Double
        switch c.method {
        case .aplsAgeFormula: expected = aplsExpectedKg(ageMonths: patient.ageMonths)
        }
        let ratio = patient.weightKg / expected
        if ratio < c.implausibleLowRatio { return .implausibleLow(expectedKg: expected, ratio: ratio) }
        if ratio > c.implausibleHighRatio { return .implausibleHigh(expectedKg: expected, ratio: ratio) }
        if ratio > c.heavyRatio { return .heavy(expectedKg: expected, ratio: ratio) }
        return .plausible(expectedKg: expected, ratio: ratio)
    }
}

// MARK: - Rounding

public enum Rounding {
    /// Removes floating-point noise (e.g. 3.5999999 -> 3.6). Keeps 6 decimals.
    static func clean(_ x: Double) -> Double { (x * 1_000_000).rounded() / 1_000_000 }

    /// Rounds to the nearest multiple of `step`; exact halves round up (0.745 -> 0.75 at 0.01).
    public static func toNearest(_ value: Double, step: Double) -> Double {
        let steps = clean(value / step).rounded(.toNearestOrAwayFromZero)
        return clean(steps * step)
    }

    /// The step for a raw volume: first tier whose upper bound contains it.
    public static func volumeStep(for ml: Double, tiers: [VolumeTier]) -> Double? {
        let v = clean(ml)
        for t in tiers {
            guard let max = t.maxMl else { return t.stepMl }
            if t.maxInclusive ? v <= max : v < max { return t.stepMl }
        }
        return nil
    }

    /// Rounds a raw volume using the profile's tiers.
    public static func roundVolume(_ ml: Double, profile: VolumeRounding) -> (ml: Double, step: Double)? {
        guard let step = volumeStep(for: ml, tiers: profile.tiers) else { return nil }
        return (toNearest(ml, step: step), step)
    }
}

// MARK: - Formatting

/// Plain number for formulas and labels: up to 2 decimals, no trailing zeros, "." separator.
public func fmt(_ x: Double) -> String {
    let r = (x * 100).rounded() / 100
    if r == r.rounded(), abs(r) < 1e15 { return String(Int(r)) }
    var s = String(format: "%.2f", r)
    while s.hasSuffix("0") { s.removeLast() }
    return s
}
