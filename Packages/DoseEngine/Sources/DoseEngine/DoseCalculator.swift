// The dose engine. Pure functions: no UI, no storage.
//
// It only calculates the dose of the drug, indication and product the doctor chose.
// It never suggests which drug to give.
//
// Order of operations:
//   1. check inputs and that drug / rule / product / rounding belong together
//   2. hard blocks (below minimum age or weight), warnings (age, weight, kidney)
//   3. frequency and the doctor's chosen mg/kg (must be inside the rule's range)
//   4. raw mg per dose (mg/kg/dose, mg/kg/day ÷ doses, age band, BSA, or doctor-entered)
//   5. caps: max per dose, adult max, max per day, max mg/kg/day; the lowest wins
//   6. co-amoxiclav: clavulanate limit using the product ratio (refuse + name ratios that fit)
//   7. convert to mL or tablets, round, then RE-CHECK the explicit caps and the clavulanate
//      limit on the delivered mg and step down one graduation while any is exceeded.
//      Going over the rule's own mg/kg maximum by rounding only warns (user decision).
//
// Manual dose: when the engine cannot calculate (no age band, cannot measure), the doctor
// may enter mg per dose. Hard blocks still apply; exceeding an explicit cap warns;
// exceeding the clavulanate limit is refused.

import Foundation

// MARK: - Request and result types

public struct DoseRequest: Hashable, Sendable {
    public var patient: Patient
    public var drug: Drug
    public var rule: DoseRule
    public var product: Product
    public var rounding: RoundingProfile
    /// The doctor's pick: mg/kg/dose, mg/kg/day or mg/m² depending on the rule type.
    /// May be nil only when the rule range is a single value, or for age-band rules.
    public var chosenValue: Double?
    /// May be nil only when the rule has exactly one frequency option.
    public var frequency: FrequencyOption?
    /// Other products of the same drug, used for co-amoxiclav ratios and strength mix-up checks.
    public var siblingProducts: [Product]
    public var weightCheck: WeightCheckConfig?

    public init(patient: Patient, drug: Drug, rule: DoseRule, product: Product, rounding: RoundingProfile,
                chosenValue: Double? = nil, frequency: FrequencyOption? = nil,
                siblingProducts: [Product] = [], weightCheck: WeightCheckConfig? = nil) {
        self.patient = patient; self.drug = drug; self.rule = rule; self.product = product
        self.rounding = rounding; self.chosenValue = chosenValue; self.frequency = frequency
        self.siblingProducts = siblingProducts; self.weightCheck = weightCheck
    }
}

public struct DoseIssue: Hashable, Sendable, Codable {
    public enum Code: String, Hashable, Sendable, Codable, CaseIterable {
        // blocks
        case invalidInput, mismatchedData, belowMinAge, belowMinWeight, noAgeBand, heightRequired
        case valueNotChosen, valueOutOfRange, frequencyNotChosen, frequencyNotInRule
        case clavulanateLimitExceeded, cannotMeasure
        // warnings (each must be acknowledged with a tap)
        case cappedAtMax, aboveMaxAge, aboveMaxWeight, ageWarning, kidneyRenallyCleared, kidneyUnknown
        case weightImplausible, weightHeavy, roundingChangedDose, roundedBelowRange, unverifiedData
        case noAbsoluteMaximum, strengthMixupRisk, aboveRuleMaximum, manualDose, manualAboveCap
    }
    public let code: Code
    public let message: String

    public init(_ code: Code, _ message: String) { self.code = code; self.message = message }

    /// Blocks the doctor may get past by entering a dose manually.
    public static let manualAllowedBlocks: Set<Code> = [.noAgeBand, .cannotMeasure]
}

public enum Quantity: Hashable, Sendable {
    /// Liquid: raw calculated volume, rounded volume and the graduation used.
    case volume(rawMl: Double, ml: Double, stepMl: Double)
    /// Tablets/capsules: raw count, rounded count and the step used (0.5 = halves).
    case units(raw: Double, count: Double, step: Double)

    public var amount: Double {
        switch self {
        case let .volume(_, ml, _): ml
        case let .units(_, count, _): count
        }
    }
}

public struct DoseResult: Hashable, Sendable {
    public var ruleId: String
    public var productId: String
    public var productLabel: String
    /// What the mg measure, e.g. "amoxicillin" or "elemental zinc".
    public var strengthBasis: String
    /// True if the doctor entered the mg per dose instead of the rule calculating it.
    public var isManual: Bool
    /// mg per dose before any cap.
    public var uncappedMgPerDose: Double
    /// mg per dose after caps, before rounding.
    public var targetMgPerDose: Double
    /// mg per dose the rounded quantity actually delivers. This is the dose.
    public var deliveredMgPerDose: Double
    public var deliveredMgPerDay: Double
    /// Co-amoxiclav only: clavulanic acid delivered per day.
    public var deliveredClavulanateMgPerDay: Double?
    /// Co-amoxiclav only: clavulanic acid limit per day for this patient.
    public var clavulanateLimitMgPerDay: Double?
    /// Co-amoxiclav only: mg clavulanic acid per mL or per tablet.
    public var clavulanateMgPerQuantityUnit: Double?
    public var dosesPerDay: Int
    public var frequencyLabel: String
    public var intervalHours: ValueRange
    public var durationDays: ValueRange?
    public var quantity: Quantity
    /// Lowest explicit cap (max per dose / per day / adult / mg/kg/day), as mg per dose.
    /// Infinity if the rule has none.
    public var ceilingMgPerDose: Double
    /// The rule's own maximum as mg per dose (top of its mg/kg range, or the age-band dose).
    /// nil for manual doses.
    public var ruleMaximumMgPerDose: Double?
    /// mg delivered per mL (liquids) or per tablet/capsule.
    public var mgPerQuantityUnit: Double
    /// Human-readable steps with the numbers plugged in.
    public var formula: [String]
    public var reference: Reference
    public var warnings: [DoseIssue]
    /// True only if the drug, rule, product and rounding profile are all physician-verified.
    public var dataVerified: Bool
}

public enum DoseOutcome: Hashable, Sendable {
    case calculated(DoseResult)
    case blocked(blocks: [DoseIssue], warnings: [DoseIssue])

    public var result: DoseResult? { if case let .calculated(r) = self { return r }; return nil }
    public var blocks: [DoseIssue] { if case let .blocked(b, _) = self { return b }; return [] }
    public var warnings: [DoseIssue] {
        switch self {
        case let .calculated(r): r.warnings
        case let .blocked(_, w): w
        }
    }
    /// True if every block is one the doctor may get past with a manual dose.
    public var manualDoseAllowed: Bool {
        let codes = Set(blocks.map(\.code))
        return !codes.isEmpty && codes.isSubset(of: DoseIssue.manualAllowedBlocks)
    }
}

// MARK: - Engine

public enum DoseCalculator {
    /// Tolerance for comparing mg (floating-point noise only, far below any measurable amount).
    static let eps = 1e-6

    /// Calculate the dose from the rule.
    public static func calculate(_ req: DoseRequest) -> DoseOutcome { run(req, manualMg: nil) }

    /// Doctor-entered mg per dose, for when the rule cannot calculate. Same checks, labelled manual.
    public static func manual(_ req: DoseRequest, mgPerDose: Double) -> DoseOutcome { run(req, manualMg: mgPerDose) }

    static func run(_ req: DoseRequest, manualMg: Double?) -> DoseOutcome {
        var blocks: [DoseIssue] = []
        var warnings: [DoseIssue] = []
        let p = req.patient, rule = req.rule, drug = req.drug, product = req.product
        let wt = p.weightKg
        let isManual = manualMg != nil

        // 1. inputs and consistency
        if !(wt.isFinite && wt > 0 && wt <= 200) { blocks.append(.init(.invalidInput, "Weight must be between 0 and 200 kg (got \(fmt(wt)) kg).")) }
        if p.ageMonths < 0 || p.ageMonths > 216 { blocks.append(.init(.invalidInput, "Age must be between 0 and 18 years.")) }
        if let h = p.heightCm, !(h.isFinite && h >= 30 && h <= 230) { blocks.append(.init(.invalidInput, "Height must be between 30 and 230 cm.")) }
        if let m = manualMg, !(m.isFinite && m > 0) { blocks.append(.init(.invalidInput, "Enter a manual dose above 0 mg.")) }
        if rule.drugId != drug.id || product.drugId != drug.id {
            blocks.append(.init(.mismatchedData, "The rule or product does not belong to \(drug.genericName)."))
        }
        if req.rounding.id != product.roundingProfileId {
            blocks.append(.init(.mismatchedData, "Wrong rounding profile for \(product.labelText)."))
        }
        guard blocks.isEmpty else { return .blocked(blocks: blocks, warnings: warnings) }

        // 2. eligibility and patient warnings (hard blocks apply to manual doses too)
        let age = ageText(p.ageMonths)
        if let minA = rule.minAgeMonths, p.ageMonths < minA {
            blocks.append(.init(.belowMinAge, "\(drug.genericName) (\(rule.indication)) is blocked under \(ageText(minA)). Patient is \(age)."))
        }
        if let minW = rule.minWeightKg, wt < minW {
            blocks.append(.init(.belowMinWeight, "\(drug.genericName) (\(rule.indication)) is blocked under \(fmt(minW)) kg. Patient is \(fmt(wt)) kg."))
        }
        if let maxA = rule.maxAgeMonths, p.ageMonths >= maxA {
            warnings.append(.init(.aboveMaxAge, "Patient (\(age)) is outside this rule's age range (under \(ageText(maxA)))."))
        }
        if let maxW = rule.maxWeightKg, wt > maxW {
            warnings.append(.init(.aboveMaxWeight, "This rule is for patients up to \(fmt(maxW)) kg. Patient is \(fmt(wt)) kg."))
        }
        for w in rule.ageWarnings where p.ageMonths < w.belowAgeMonths {
            warnings.append(.init(.ageWarning, w.message))
        }
        if p.kidneyProblem {
            switch drug.renallyCleared {
            case true?: warnings.append(.init(.kidneyRenallyCleared, "Kidney problem flagged and \(drug.genericName) is cleared by the kidneys. Check whether the dose or interval needs adjusting."))
            case nil: warnings.append(.init(.kidneyUnknown, "Kidney problem flagged. Kidney clearance of \(drug.genericName) is not yet set in the drug data. Check before prescribing."))
            case false?: break
            }
        }
        let weightStatus = WeightCheck.status(p, config: req.weightCheck)
        switch weightStatus {
        case let .implausibleLow(expected, ratio), let .implausibleHigh(expected, ratio):
            warnings.append(.init(.weightImplausible, "Weight \(fmt(wt)) kg looks wrong for age \(age) (expected about \(fmt(expected)) kg, \(fmt(ratio * 100))%). Check the weight entry."))
        case .heavy, .plausible, .notChecked: break
        }

        // 3. frequency and the doctor's chosen value
        let freq: FrequencyOption
        if let f = req.frequency {
            if rule.frequencyOptions.contains(f) { freq = f }
            else { blocks.append(.init(.frequencyNotInRule, "That frequency is not one of this rule's options.")); return .blocked(blocks: blocks, warnings: warnings) }
        } else if rule.frequencyOptions.count == 1, let only = rule.frequencyOptions.first {
            freq = only
        } else {
            blocks.append(.init(.frequencyNotChosen, "Choose how often the dose is given."))
            return .blocked(blocks: blocks, warnings: warnings)
        }
        let n = Double(freq.dosesPerDay)

        // 4. raw mg per dose
        var formula: [String] = []
        let raw: Double            // mg per dose before caps
        var ruleCeiling: Double?   // the rule's own maximum, as mg per dose
        var ruleFloor: Double?     // the rule's minimum, as mg per dose (range rules only)

        func pick(_ r: ValueRange, unit: String) -> Double? {
            if let v = req.chosenValue {
                guard v.isFinite, v >= r.min - eps, v <= r.max + eps else {
                    blocks.append(.init(.valueOutOfRange, "\(fmt(v)) \(unit) is outside this rule's range \(rangeText(r)) \(unit)."))
                    return nil
                }
                return v
            }
            if r.min == r.max { return r.min }
            blocks.append(.init(.valueNotChosen, "Choose a value in the range \(rangeText(r)) \(unit)."))
            return nil
        }

        if let m = manualMg {
            raw = m
            formula.append("Doctor-entered dose: \(fmt(m)) mg per dose (not calculated by the rule)")
            formula.append("× \(freq.dosesPerDay) doses/day = \(fmt(m * n)) mg/day")
            warnings.append(.init(.manualDose, "Dose entered manually by the doctor, not calculated from the rule."))
        } else {
            switch rule.dose {
            case let .mgPerKgDose(r):
                guard let v = pick(r, unit: "mg/kg/dose") else { return .blocked(blocks: blocks, warnings: warnings) }
                raw = v * wt
                ruleCeiling = r.max * wt
                ruleFloor = r.min * wt
                formula.append("\(fmt(v)) mg/kg/dose × \(fmt(wt)) kg = \(fmt(raw)) mg per dose")
                formula.append("× \(freq.dosesPerDay) doses/day = \(fmt(raw * n)) mg/day")
            case let .mgPerKgDay(r):
                guard let v = pick(r, unit: "mg/kg/day") else { return .blocked(blocks: blocks, warnings: warnings) }
                let perDay = v * wt
                raw = perDay / n
                ruleCeiling = r.max * wt / n
                ruleFloor = r.min * wt / n
                formula.append("\(fmt(v)) mg/kg/day × \(fmt(wt)) kg = \(fmt(perDay)) mg/day")
                formula.append("\(fmt(perDay)) mg/day ÷ \(freq.dosesPerDay) doses = \(fmt(raw)) mg per dose")
            case let .fixedAgeBand(bands):
                guard let band = bands.first(where: { p.ageMonths >= $0.minAgeMonths && ($0.maxAgeMonths.map { p.ageMonths < $0 } ?? true) }) else {
                    blocks.append(.init(.noAgeBand, "No fixed dose for age \(age) in this rule. The prescriber must set the dose (enter it manually)."))
                    return .blocked(blocks: blocks, warnings: warnings)
                }
                raw = band.doseMg
                ruleCeiling = band.doseMg
                let upper = band.maxAgeMonths.map { "to under \(ageText($0))" } ?? "and over"
                formula.append("Age \(age): band \(ageText(band.minAgeMonths)) \(upper) = \(fmt(raw)) mg per dose")
                formula.append("× \(freq.dosesPerDay) doses/day = \(fmt(raw * n)) mg/day")
            case let .bsa(r):
                guard let h = p.heightCm else {
                    blocks.append(.init(.heightRequired, "This rule is dosed by body surface area. Enter the height."))
                    return .blocked(blocks: blocks, warnings: warnings)
                }
                guard let v = pick(r, unit: "mg/m²") else { return .blocked(blocks: blocks, warnings: warnings) }
                let bsa = mostellerBSA(heightCm: h, weightKg: wt)
                raw = v * bsa
                ruleCeiling = r.max * bsa
                ruleFloor = r.min * bsa
                formula.append("BSA = √(\(fmt(h)) cm × \(fmt(wt)) kg ÷ 3600) = \(fmt(bsa)) m²")
                formula.append("\(fmt(v)) mg/m² × \(fmt(bsa)) m² = \(fmt(raw)) mg per dose")
            }
        }
        guard blocks.isEmpty else { return .blocked(blocks: blocks, warnings: warnings) }

        // 5. caps, all expressed as mg per dose
        var caps: [(label: String, perDose: Double)] = []
        if let x = rule.maxDoseMg { caps.append(("max \(fmt(x)) mg per dose", x)) }
        if let x = rule.adultMaxDoseMg { caps.append(("adult max \(fmt(x)) mg per dose", x)) }
        if let x = rule.maxDailyMg { caps.append(("max \(fmt(x)) mg/day ÷ \(freq.dosesPerDay)", x / n)) }
        if let x = rule.adultMaxDailyMg { caps.append(("adult max \(fmt(x)) mg/day ÷ \(freq.dosesPerDay)", x / n)) }
        if let x = rule.maxMgPerKgDay { caps.append(("max \(fmt(x)) mg/kg/day × \(fmt(wt)) kg ÷ \(freq.dosesPerDay)", x * wt / n)) }

        let capCeiling = caps.map(\.perDose).min() ?? .infinity
        let hitCaps = caps.filter { $0.perDose <= capCeiling + eps }.map(\.label).joined(separator: "; ")
        var target = raw
        var capped = false
        if raw > capCeiling + eps {
            if isManual {
                // The doctor's own dose is not silently reduced; it must be acknowledged.
                warnings.append(.init(.manualAboveCap, "Manual dose \(fmt(raw)) mg is above the cap of \(fmt(capCeiling)) mg per dose (\(hitCaps))."))
                formula.append("Above cap: \(fmt(raw)) mg > \(hitCaps) (not reduced: manual dose)")
            } else {
                capped = true
                target = capCeiling
                formula.append("Capped: \(fmt(raw)) mg > \(hitCaps) → \(fmt(target)) mg per dose")
                warnings.append(.init(.cappedAtMax, "Dose capped at \(fmt(target)) mg per dose (\(hitCaps)). Calculated dose was \(fmt(raw)) mg."))
            }
        } else if !caps.isEmpty {
            formula.append("Caps checked (\(caps.map(\.label).joined(separator: "; "))): not reached")
        }

        // No absolute (mg) maximum at all: the dose grows with weight without limit. Say so.
        let isAgeBand: Bool = { if case .fixedAgeBand = rule.dose { return true }; return false }()
        let hasAbsoluteMax = [rule.maxDoseMg, rule.maxDailyMg, rule.adultMaxDoseMg, rule.adultMaxDailyMg].contains { $0 != nil }
        if (!isAgeBand || isManual) && !hasAbsoluteMax {
            formula.append("No maximum dose (mg) is set in the data for this rule")
            warnings.append(.init(.noAbsoluteMaximum, "No maximum dose in mg is set for this rule, so the dose is not capped. \(fmt(target)) mg per dose, \(fmt(target * n)) mg/day. Check against the adult maximum."))
        }

        if case let .heavy(expected, ratio) = weightStatus {
            let capNote = capped ? " The maximum-dose cap was applied."
                : caps.isEmpty ? " No maximum dose is set for this rule." : " No cap was reached."
            warnings.append(.init(.weightHeavy, "Weight \(fmt(wt)) kg is well above expected for age \(age) (about \(fmt(expected)) kg, \(fmt(ratio * 100))%). Dose uses actual weight.\(capNote)"))
        }

        // 6. co-amoxiclav: clavulanate limit (refused, also for manual doses)
        var clavCeiling = Double.infinity
        var clavPerUnit: Double?
        var clavLimitDay: Double?
        if let limit = rule.clavulanateLimit {
            guard let ratio = product.clavulanateRatio, let clavMg = product.clavulanateMg else {
                blocks.append(.init(.mismatchedData, "This rule has a clavulanate limit but the product has no clavulanate amount."))
                return .blocked(blocks: blocks, warnings: warnings)
            }
            let limitDay = min(limit.maxMgPerKgDay * wt, limit.maxMgDay)
            clavLimitDay = limitDay
            let clavDay = target * n / ratio
            formula.append("Clavulanate: \(fmt(target * n)) mg/day amoxicillin ÷ \(fmt(ratio)) (\(ratioText(ratio))) = \(fmt(clavDay)) mg/day; limit min(\(fmt(limit.maxMgPerKgDay)) mg/kg/day × \(fmt(wt)) kg, \(fmt(limit.maxMgDay)) mg/day) = \(fmt(limitDay)) mg/day")
            if clavDay > limitDay + eps {
                let fitting = req.siblingProducts
                    .filter { $0.drugId == drug.id && $0.id != product.id }
                    .compactMap { s -> (Product, Double)? in s.clavulanateRatio.map { (s, $0) } }
                    .filter { target * n / $0.1 <= limitDay + eps }
                    .sorted { $0.1 < $1.1 }
                let fitText = fitting.isEmpty
                    ? "No listed product ratio keeps clavulanate within the limit at this dose."
                    : "A product with ratio \(Set(fitting.map { ratioText($0.1) }).sorted().joined(separator: " or ")) would fit: " + fitting.map(\.0.labelText).joined(separator: "; ") + "."
                blocks.append(.init(.clavulanateLimitExceeded,
                    "Refused: \(product.labelText) gives \(fmt(clavDay)) mg/day clavulanic acid, above the limit of \(fmt(limitDay)) mg/day. \(fitText)"))
                return .blocked(blocks: blocks, warnings: warnings)
            }
            clavCeiling = limitDay / n * ratio
            switch product.strength {
            case let .perVolume(_, perMl): clavPerUnit = clavMg / perMl
            case .perUnit: clavPerUnit = clavMg
            }
        }

        // 7. quantity, rounding, re-check. Step down only for explicit caps and the clavulanate
        //    limit; a manual dose is not stepped down for caps it already exceeds by choice.
        let ceiling = min(isManual ? max(capCeiling, target) : capCeiling, clavCeiling)
        let mgPerUnit: Double
        let quantity: Quantity
        switch (product.strength, req.rounding) {
        case let (.perVolume(amount, perMl), .volume(profile)):
            mgPerUnit = amount / perMl
            let rawMl = target / mgPerUnit
            guard var (ml, step) = Rounding.roundVolume(rawMl, profile: profile) else {
                blocks.append(.init(.mismatchedData, "Rounding profile has no tier for \(fmt(rawMl)) mL."))
                return .blocked(blocks: blocks, warnings: warnings)
            }
            formula.append("\(fmt(target)) mg ÷ \(fmt(mgPerUnit)) mg/mL (\(product.labelText)) = \(fmt(rawMl)) mL")
            let firstMl = ml
            while ml * mgPerUnit > ceiling + eps && ml > 0 {
                ml = Rounding.clean(ml - step)
                if let s = Rounding.volumeStep(for: ml, tiers: profile.tiers) { step = min(step, s) }
            }
            if ml <= 0 {
                blocks.append(.init(.cannotMeasure, "\(fmt(target)) mg cannot be measured with \(product.labelText) without going over the maximum. Choose another product or enter a dose manually."))
                return .blocked(blocks: blocks, warnings: warnings)
            }
            let note = ml < firstMl ? " (stepped down from \(fmt(firstMl)) mL to stay within the maximum)" : ""
            formula.append("Rounded to \(fmt(ml)) mL (\(fmt(step)) mL steps)\(note) = \(fmt(ml * mgPerUnit)) mg")
            quantity = .volume(rawMl: rawMl, ml: ml, stepMl: step)

            // Mix-up risk: another liquid of the same drug at 4x or more the concentration.
            let risky = req.siblingProducts.filter { s in
                guard s.drugId == drug.id, s.id != product.id, let c = s.strength.mgPerMl else { return false }
                return max(c, mgPerUnit) / min(c, mgPerUnit) >= 4
            }
            if !risky.isEmpty {
                let others = risky.compactMap { s in
                    s.strength.mgPerMl.map { "\(s.labelText) (\(fmt($0)) mg/mL) would need \(fmt(ml * mgPerUnit / $0)) mL" }
                }.joined(separator: "; ")
                warnings.append(.init(.strengthMixupRisk, "Check the bottle: this dose is \(fmt(ml)) mL of \(product.labelText) (\(fmt(mgPerUnit)) mg/mL). Other strengths differ 4-fold or more: \(others)."))
            }

        case let (.perUnit(amount), .unit(profile)):
            mgPerUnit = amount
            let rawCount = target / amount
            let step = product.scored == true ? profile.scoredStep : profile.unscoredStep
            var count = Rounding.toNearest(rawCount, step: step)
            formula.append("\(fmt(target)) mg ÷ \(fmt(amount)) mg per \(unitName(product.form)) = \(fmt(rawCount)) \(unitName(product.form))(s)")
            let firstCount = count
            while count * amount > ceiling + eps && count > 0 { count = Rounding.clean(count - step) }
            if count <= 0 {
                blocks.append(.init(.cannotMeasure, "\(fmt(target)) mg cannot be given with \(product.labelText) (\(step == 1 ? "whole" : "\(fmt(step))") \(unitName(product.form))s only) without going over the maximum. Choose a liquid or another strength, or enter a dose manually."))
                return .blocked(blocks: blocks, warnings: warnings)
            }
            let note = count < firstCount ? " (stepped down from \(fmt(firstCount)) to stay within the maximum)" : ""
            formula.append("Rounded to \(fmt(count)) \(unitName(product.form))(s) (steps of \(fmt(step)))\(note) = \(fmt(count * amount)) mg")
            quantity = .units(raw: rawCount, count: count, step: step)

        default:
            blocks.append(.init(.mismatchedData, "Product form and rounding profile do not match."))
            return .blocked(blocks: blocks, warnings: warnings)
        }

        let delivered = Rounding.clean(quantity.amount * mgPerUnit)
        if target > 0, abs(delivered - target) / target > 0.10 {
            warnings.append(.init(.roundingChangedDose, "Rounding changed the dose by \(fmt(abs(delivered - target) / target * 100))%: \(fmt(target)) mg calculated, \(fmt(delivered)) mg delivered."))
        }
        if let top = ruleCeiling, delivered > top + eps {
            warnings.append(.init(.aboveRuleMaximum, "After rounding, \(fmt(delivered)) mg per dose is above this rule's maximum of \(fmt(top)) mg per dose (\(fmt(delivered / wt)) mg/kg)."))
        }
        if let floor = ruleFloor, delivered < floor - eps {
            warnings.append(.init(.roundedBelowRange, "Delivered dose \(fmt(delivered)) mg is below the rule's minimum (\(fmt(floor)) mg per dose) after rounding."))
        }
        formula.append("Per day: \(fmt(delivered)) mg × \(freq.dosesPerDay) = \(fmt(delivered * n)) mg/day")

        let dataVerified = drug.isVerified && rule.isVerified && product.isVerified && req.rounding.isVerified
        if !dataVerified {
            warnings.append(.init(.unverifiedData, "NOT VERIFIED BY A PHYSICIAN: the dose rule or product data has not been verified."))
        }

        return .calculated(DoseResult(
            ruleId: rule.id, productId: product.id, productLabel: product.labelText,
            strengthBasis: product.strengthBasis, isManual: isManual,
            uncappedMgPerDose: Rounding.clean(raw), targetMgPerDose: Rounding.clean(target),
            deliveredMgPerDose: delivered, deliveredMgPerDay: Rounding.clean(delivered * n),
            deliveredClavulanateMgPerDay: clavPerUnit.map { Rounding.clean(quantity.amount * $0 * n) },
            clavulanateLimitMgPerDay: clavLimitDay, clavulanateMgPerQuantityUnit: clavPerUnit,
            dosesPerDay: freq.dosesPerDay, frequencyLabel: freq.label, intervalHours: freq.intervalHours,
            durationDays: rule.durationDays, quantity: quantity, ceilingMgPerDose: capCeiling,
            ruleMaximumMgPerDose: ruleCeiling.map(Rounding.clean),
            mgPerQuantityUnit: mgPerUnit, formula: formula, reference: rule.reference,
            warnings: warnings, dataVerified: dataVerified))
    }

    // MARK: text helpers

    static func ageText(_ months: Int) -> String {
        if months < 24 { return "\(months) month\(months == 1 ? "" : "s")" }
        let y = months / 12, m = months % 12
        return m == 0 ? "\(y) years" : "\(y) years \(m) months"
    }

    static func rangeText(_ r: ValueRange) -> String { r.min == r.max ? fmt(r.min) : "\(fmt(r.min))–\(fmt(r.max))" }

    static func ratioText(_ ratio: Double) -> String { "\(Int(ratio.rounded())):1" }

    static func unitName(_ form: ProductForm) -> String { form == .capsule ? "capsule" : "tablet" }
}

// MARK: - Doctor confirmation

/// What goes on the prescription: the calculated result plus the doctor's final dose.
public struct ConfirmedDose: Hashable, Sendable {
    public var calculated: DoseResult
    /// Final amount per dose in mL or tablets (equal to the calculated one unless edited).
    public var finalQuantity: Double
    public var finalMgPerDose: Double
    public var editedByDoctor: Bool
    /// Final dose above an explicit cap (max per dose / per day / adult / mg/kg/day).
    public var finalExceedsCap: Bool
    /// Final dose above the rule's own maximum (top of the mg/kg range).
    public var finalExceedsRuleMaximum: Bool
    public var acknowledgedWarnings: Set<DoseIssue.Code>
}

public enum ConfirmError: Error, Equatable {
    case unacknowledgedWarnings([DoseIssue.Code])
    case invalidFinalQuantity
    /// Co-amoxiclav: the edited dose breaks the clavulanate limit. Refused.
    case clavulanateLimitExceeded(clavulanateMgPerDay: Double, limitMgPerDay: Double)
}

extension DoseCalculator {
    /// The doctor must acknowledge every warning, then accept or edit the amount per dose.
    public static func confirm(_ result: DoseResult, acknowledged: Set<DoseIssue.Code>,
                               finalQuantity: Double? = nil) throws -> ConfirmedDose {
        let missing = Set(result.warnings.map(\.code)).subtracting(acknowledged)
        guard missing.isEmpty else {
            throw ConfirmError.unacknowledgedWarnings(missing.sorted { $0.rawValue < $1.rawValue })
        }
        let qty = finalQuantity ?? result.quantity.amount
        guard qty.isFinite, qty > 0 else { throw ConfirmError.invalidFinalQuantity }
        if let perUnit = result.clavulanateMgPerQuantityUnit, let limit = result.clavulanateLimitMgPerDay {
            let clavDay = Rounding.clean(qty * perUnit * Double(result.dosesPerDay))
            if clavDay > limit + eps { throw ConfirmError.clavulanateLimitExceeded(clavulanateMgPerDay: clavDay, limitMgPerDay: limit) }
        }
        let mg = Rounding.clean(qty * result.mgPerQuantityUnit)
        return ConfirmedDose(calculated: result, finalQuantity: qty, finalMgPerDose: mg,
                             editedByDoctor: abs(qty - result.quantity.amount) > eps,
                             finalExceedsCap: mg > result.ceilingMgPerDose + eps,
                             finalExceedsRuleMaximum: result.ruleMaximumMgPerDose.map { mg > $0 + eps } ?? false,
                             acknowledgedWarnings: acknowledged)
    }
}

// MARK: - E-prescription policy (RA 9165)

public enum ElectronicRxDecision: Hashable, Sendable {
    case allowed
    case blocked(String)
}

public enum ElectronicRxPolicy {
    /// Dangerous drugs and S2-controlled preparations can NEVER be issued as an e-prescription.
    public static func check(_ drug: Drug) -> ElectronicRxDecision {
        switch drug.controlled {
        case .none:
            return .allowed
        case .a1:
            return .blocked("\(drug.genericName) is a dangerous drug (RA 9165). It cannot be e-prescribed. Use the DOH Official Prescription Form (Yellow Rx), one preparation per form, no refill.")
        case .s2Personalized, .a2:
            return .blocked("\(drug.genericName) is S2-controlled (RA 9165). It cannot be e-prescribed. Use a personalized paper prescription with your S2 license number, one preparation per form, no refill.")
        }
    }
}
