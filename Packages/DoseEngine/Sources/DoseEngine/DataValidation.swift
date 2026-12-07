// Validation of the drug data file: value checks per item plus cross-reference checks.
// Returns human-readable problems; an empty list means the file is consistent.
// Pure functions: no UI, no storage.

import Foundation

public enum DrugDataLoadError: Error, CustomStringConvertible {
    case decoding(String)
    case invalid([String])

    public var description: String {
        switch self {
        case let .decoding(msg): "drug data could not be read: \(msg)"
        case let .invalid(issues): "drug data has \(issues.count) problem(s):\n" + issues.joined(separator: "\n")
        }
    }
}

extension DrugDataFile {
    /// Decode and validate. Throws if the file cannot be read or has any problem.
    /// The app must refuse to calculate with data that fails here.
    public static func load(from data: Data) throws -> DrugDataFile {
        let file: DrugDataFile
        do { file = try decode(from: data) } catch { throw DrugDataLoadError.decoding(String(describing: error)) }
        let issues = file.validate()
        guard issues.isEmpty else { throw DrugDataLoadError.invalid(issues) }
        return file
    }

    /// Every problem found in the file. Empty = valid.
    public func validate() -> [String] {
        var v = Validator()
        v.check(self)
        return v.issues
    }
}

/// Fields of a rule that may be nil only if a TODO names them: (JSON field name, is nil).
private func nullableFields(_ r: DoseRule) -> [(name: String, isNil: Bool)] {
    [
        ("max_dose_mg", r.maxDoseMg == nil),
        ("max_daily_mg", r.maxDailyMg == nil),
        ("max_mg_per_kg_day", r.maxMgPerKgDay == nil),
        ("adult_max_dose_mg", r.adultMaxDoseMg == nil),
        ("adult_max_daily_mg", r.adultMaxDailyMg == nil),
        ("min_age_months", r.minAgeMonths == nil),
    ]
}

/// Field names tagged in "TODO(a, b, c): ..." notes.
func todoFields(_ todos: [String]) -> Set<String> {
    var fields = Set<String>()
    for todo in todos {
        guard todo.hasPrefix("TODO("), let close = todo.firstIndex(of: ")") else { continue }
        let inner = todo[todo.index(todo.startIndex, offsetBy: 5)..<close]
        for part in inner.split(separator: ",") {
            fields.insert(part.trimmingCharacters(in: .whitespaces))
        }
    }
    return fields
}

private struct Validator {
    var issues: [String] = []

    mutating func fail(_ where_: String, _ msg: String) { issues.append("\(where_): \(msg)") }

    // MARK: primitives

    mutating func id(_ where_: String, _ id: String) {
        if id.range(of: #"^[a-z0-9]+(-[a-z0-9]+)*$"#, options: .regularExpression) == nil {
            fail(where_, "id \"\(id)\" must be lowercase-kebab-case")
        }
    }

    mutating func positive(_ where_: String, _ field: String, _ value: Double?) {
        guard let value else { return }
        if !value.isFinite || value <= 0 { fail(where_, "\(field) must be a positive number, got \(value)") }
    }

    mutating func range(_ where_: String, _ field: String, _ r: ValueRange?) {
        guard let r else { return }
        positive(where_, "\(field).min", r.min)
        positive(where_, "\(field).max", r.max)
        if r.min > r.max { fail(where_, "\(field) min \(r.min) > max \(r.max)") }
    }

    mutating func isoDate(_ where_: String, _ field: String, _ s: String?) {
        guard let s else { return }
        if s.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) == nil {
            fail(where_, "\(field) must be YYYY-MM-DD, got \"\(s)\"")
        }
    }

    mutating func reference(_ where_: String, _ r: Reference) {
        if r.name.trimmingCharacters(in: .whitespaces).isEmpty { fail(where_, "reference.name is empty") }
        if let url = r.url, URL(string: url)?.scheme?.hasPrefix("http") != true {
            fail(where_, "reference.url \"\(url)\" is not an http(s) URL")
        }
    }

    mutating func verification(_ where_: String, _ v: Verification) {
        isoDate(where_, "verification.verified_on", v.verifiedOn)
        if v.verified && (v.verifiedBy == nil || v.verifiedOn == nil || v.valuesHash == nil) {
            fail(where_, "verified item needs verified_by, verified_on and values_hash")
        }
    }

    /// A nil value must carry a TODO that names the field, so nothing is silently missing.
    /// The field must appear as an exact token in a "TODO(a, b, c): ..." tag, so that
    /// e.g. "adult_max_dose_mg" does not count for "max_dose_mg".
    mutating func requireTodo(_ where_: String, _ todos: [String], _ field: String) {
        if !todoFields(todos).contains(field) {
            fail(where_, "\(field) is null but no TODO mentions \"\(field)\"")
        }
    }

    mutating func duplicates(_ name: String, _ ids: [String]) {
        var seen = Set<String>()
        for id in ids where !seen.insert(id).inserted { fail(name, "duplicate id \"\(id)\"") }
    }

    // MARK: file

    mutating func check(_ d: DrugDataFile) {
        if d.schemaVersion != 1 { fail("file", "unsupported schema_version \(d.schemaVersion)") }
        if d.dataVersion.range(of: #"^\d+\.\d+\.\d+$"#, options: .regularExpression) == nil {
            fail("file", "data_version must be MAJOR.MINOR.PATCH")
        }
        isoDate("file", "generated_on", d.generatedOn)
        if d.disclaimer.isEmpty { fail("file", "disclaimer is empty") }
        for (name, count) in [("drugs", d.drugs.count), ("products", d.products.count),
                              ("rounding_profiles", d.roundingProfiles.count), ("rules", d.rules.count)] where count == 0 {
            fail("file", "\(name) is empty")
        }

        check(d.weightCheck)
        duplicates("drugs", d.drugs.map(\.id))
        duplicates("products", d.products.map(\.id))
        duplicates("rounding_profiles", d.roundingProfiles.map(\.id))
        duplicates("rules", d.rules.map(\.id))

        let drugIds = Set(d.drugs.map(\.id))
        let profiles = Dictionary(d.roundingProfiles.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let clavDrugs = Set(d.rules.filter { $0.clavulanateLimit != nil }.map(\.drugId))

        for drug in d.drugs { check(drug, in: d) }
        for p in d.roundingProfiles { check(p) }
        for p in d.products { check(p, drugIds: drugIds, profiles: profiles, clavDrugs: clavDrugs) }
        for r in d.rules { check(r, drugIds: drugIds) }
    }

    mutating func check(_ c: WeightCheckConfig) {
        let w = "weight_check"
        reference(w, c.reference)
        verification(w, c.verification)
        if c.reference.url == nil { requireTodo(w, c.todos, "reference.url") }
        if c.minAgeMonths < 0 || c.minAgeMonths >= c.maxAgeMonths { fail(w, "age range must be 0 <= min < max") }
        positive(w, "implausible_low_ratio", c.implausibleLowRatio)
        if !(c.implausibleLowRatio < 1 && 1 < c.heavyRatio && c.heavyRatio <= c.implausibleHighRatio) {
            fail(w, "ratios must satisfy implausible_low < 1 < heavy <= implausible_high")
        }
    }

    mutating func check(_ drug: Drug, in d: DrugDataFile) {
        let w = "drug \(drug.id)"
        id(w, drug.id)
        verification(w, drug.verification)
        if drug.genericName.isEmpty { fail(w, "generic_name is empty") }
        if drug.renallyCleared == nil { requireTodo(w, drug.todos, "renally_cleared") }
        if !d.rules.contains(where: { $0.drugId == drug.id }) { fail(w, "has no dose rule") }
        if !d.products.contains(where: { $0.drugId == drug.id }) { fail(w, "has no product") }
    }

    mutating func check(_ profile: RoundingProfile) {
        let w = "rounding_profile \(profile.id)"
        id(w, profile.id)
        switch profile {
        case let .volume(v):
            reference(w, v.reference)
            verification(w, v.verification)
            if v.tiers.isEmpty { fail(w, "needs at least one tier"); return }
            for t in v.tiers {
                positive(w, "tier.step_ml", t.stepMl)
                positive(w, "tier.max_ml", t.maxMl)
            }
            if v.tiers.last?.maxMl != nil { fail(w, "last tier must have max_ml null (no upper bound)") }
            for i in v.tiers.indices.dropFirst() {
                guard let prev = v.tiers[i - 1].maxMl else { fail(w, "only the last tier may have max_ml null"); continue }
                if let cur = v.tiers[i].maxMl, cur <= prev { fail(w, "tier max_ml must increase") }
            }
        case let .unit(u):
            reference(w, u.reference)
            verification(w, u.verification)
            positive(w, "scored_step", u.scoredStep)
            positive(w, "unscored_step", u.unscoredStep)
        }
    }

    mutating func check(_ p: Product, drugIds: Set<String>, profiles: [String: RoundingProfile], clavDrugs: Set<String>) {
        let w = "product \(p.id)"
        id(w, p.id)
        verification(w, p.verification)
        if !drugIds.contains(p.drugId) { fail(w, "unknown drug_id \"\(p.drugId)\"") }
        if p.labelText.isEmpty { fail(w, "label_text is empty") }
        if p.strengthBasis.isEmpty { fail(w, "strength_basis is empty") }

        switch p.strength {
        case let .perVolume(amount, per):
            positive(w, "strength.amount_mg", amount)
            positive(w, "strength.per_ml", per)
            if !p.form.isLiquid { fail(w, "tablet/capsule form needs per_unit strength") }
            if p.scored != nil { fail(w, "scored must be null for liquids") }
        case let .perUnit(amount):
            positive(w, "strength.amount_mg", amount)
            if p.form.isLiquid { fail(w, "liquid form needs per_volume strength") }
            if p.scored == nil { fail(w, "scored must be true/false for tablets/capsules") }
        }

        if let profile = profiles[p.roundingProfileId] {
            switch (p.strength, profile) {
            case (.perVolume, .volume), (.perUnit, .unit): break
            default: fail(w, "rounding profile \"\(p.roundingProfileId)\" is the wrong kind for this form")
            }
        } else {
            fail(w, "unknown rounding_profile_id \"\(p.roundingProfileId)\"")
        }

        positive(w, "clavulanate_mg", p.clavulanateMg)
        if clavDrugs.contains(p.drugId) && p.clavulanateMg == nil {
            fail(w, "drug has a clavulanate limit, so clavulanate_mg is required")
        }
        if !clavDrugs.contains(p.drugId) && p.clavulanateMg != nil {
            fail(w, "clavulanate_mg set on a drug with no clavulanate limit")
        }
        if p.fdaRegistration == nil { requireTodo(w, p.todos, "fda_registration") }
    }

    mutating func check(_ r: DoseRule, drugIds: Set<String>) {
        let w = "rule \(r.id)"
        id(w, r.id)
        verification(w, r.verification)
        reference(w, r.reference)
        if !drugIds.contains(r.drugId) { fail(w, "unknown drug_id \"\(r.drugId)\"") }
        if r.indication.isEmpty { fail(w, "indication is empty") }
        if r.frequencyOptions.isEmpty { fail(w, "needs at least one frequency option") }
        for f in r.frequencyOptions {
            if f.dosesPerDay < 1 { fail(w, "doses_per_day must be >= 1") }
            range(w, "interval_hours", f.intervalHours)
        }

        for (field, value) in [("max_dose_mg", r.maxDoseMg), ("max_daily_mg", r.maxDailyMg),
                               ("max_mg_per_kg_day", r.maxMgPerKgDay), ("adult_max_dose_mg", r.adultMaxDoseMg),
                               ("adult_max_daily_mg", r.adultMaxDailyMg), ("min_weight_kg", r.minWeightKg),
                               ("max_weight_kg", r.maxWeightKg)] {
            positive(w, field, value)
        }
        range(w, "duration_days", r.durationDays)
        if let c = r.clavulanateLimit {
            positive(w, "clavulanate_limit.max_mg_per_kg_day", c.maxMgPerKgDay)
            positive(w, "clavulanate_limit.max_mg_day", c.maxMgDay)
        }

        for (field, isNil) in nullableFields(r) where isNil { requireTodo(w, r.todos, field) }
        if r.reference.url == nil { requireTodo(w, r.todos, "reference.url") }

        if let lo = r.minAgeMonths, lo < 0 { fail(w, "min_age_months must be >= 0") }
        if let lo = r.minAgeMonths, let hi = r.maxAgeMonths, lo >= hi { fail(w, "min_age_months must be < max_age_months") }
        if let lo = r.minWeightKg, let hi = r.maxWeightKg, lo >= hi { fail(w, "min_weight_kg must be < max_weight_kg") }

        switch r.dose {
        case let .mgPerKgDose(range_):
            range(w, "mg_per_kg_dose", range_)
            // mg/kg/dose x doses/day must not exceed the mg/kg/day cap (catches dose/day mix-ups in the data).
            if let cap = r.maxMgPerKgDay {
                for f in r.frequencyOptions where range_.max * Double(f.dosesPerDay) > cap {
                    fail(w, "\(range_.max) mg/kg/dose x \(f.dosesPerDay) = \(range_.max * Double(f.dosesPerDay)) mg/kg/day exceeds max_mg_per_kg_day \(cap)")
                }
            }
        case let .mgPerKgDay(range_):
            range(w, "mg_per_kg_day", range_)
            if let cap = r.maxMgPerKgDay, range_.max > cap { fail(w, "mg_per_kg_day max exceeds max_mg_per_kg_day") }
        case let .bsa(range_):
            range(w, "mg_per_m2_dose", range_)
        case let .fixedAgeBand(bands):
            if bands.isEmpty { fail(w, "fixed_age_band needs at least one band") }
            for b in bands {
                positive(w, "band.dose_mg", b.doseMg)
                if b.minAgeMonths < 0 { fail(w, "band min_age_months must be >= 0") }
                if let hi = b.maxAgeMonths, b.minAgeMonths >= hi { fail(w, "band min_age_months must be < max_age_months") }
            }
            for i in bands.indices.dropFirst() {
                guard let prevMax = bands[i - 1].maxAgeMonths, bands[i].minAgeMonths >= prevMax else {
                    fail(w, "age bands must be sorted and must not overlap"); continue
                }
            }
            if let cap = r.maxDailyMg {
                for b in bands {
                    for f in r.frequencyOptions where b.doseMg * Double(f.dosesPerDay) > cap {
                        fail(w, "band from \(b.minAgeMonths) months: \(b.doseMg) mg x \(f.dosesPerDay)/day exceeds max_daily_mg \(cap)")
                    }
                }
            }
        }
    }
}
