import Foundation
import Observation
import DoseEngine

/// State of the calculator screen. All dose logic lives in DoseEngine; this only holds
/// what the doctor typed and picked, and asks the engine for the outcome.
@MainActor
@Observable
final class CalculatorModel {
    let data: DrugDataFile

    // Patient
    var weightText = ""
    var yearsText = ""
    var monthsText = ""
    var heightText = ""
    var kidneyProblem = false

    // Choices
    var query = ""
    var drug: Drug? { didSet { if drug != oldValue { selectDefaults() } } }
    var rule: DoseRule? { didSet { if rule != oldValue { chosenValueText = ""; frequency = rule?.frequencyOptions.count == 1 ? rule?.frequencyOptions.first : nil } } }
    var product: Product?
    var chosenValueText = ""
    var frequency: FrequencyOption?
    var manualMgText = ""

    // Confirmation
    // Changing either one invalidates a confirmation already made.
    var acknowledged: Set<DoseIssue.Code> = [] { didSet { confirmed = nil; confirmError = nil } }
    var finalQuantityText = "" { didSet { if finalQuantityText != oldValue { confirmed = nil; confirmError = nil } } }
    var confirmed: ConfirmedDose?
    var confirmError: String?

    init(data: DrugDataFile) { self.data = data }

    // MARK: derived

    static func number(_ text: String) -> Double? {
        let t = text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")
        guard !t.isEmpty, let v = Double(t), v.isFinite else { return nil }
        return v
    }

    /// Whole number; empty text counts as 0. Unreadable text (e.g. "2a" pasted or typed on a
    /// hardware keyboard) gives nil so it is never silently read as 0.
    static func wholeNumber(_ text: String) -> Int?? {
        let t = text.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return .some(nil) }
        guard let v = Int(t) else { return nil }
        return .some(v)
    }

    var patient: Patient? {
        guard let w = Self.number(weightText), w > 0 else { return nil }
        guard let yOpt = Self.wholeNumber(yearsText), let mOpt = Self.wholeNumber(monthsText),
              yOpt != nil || mOpt != nil else { return nil }
        let y = yOpt ?? 0, m = mOpt ?? 0
        guard y >= 0, m >= 0, m < 12 else { return nil }
        // Height is optional, but text that is not a number must not be dropped silently.
        let height = Self.number(heightText)
        guard heightText.trimmingCharacters(in: .whitespaces).isEmpty || (height ?? 0) > 0 else { return nil }
        return Patient(weightKg: w, years: y, months: m, heightCm: height, kidneyProblem: kidneyProblem)
    }

    var searchHits: [DrugSearchHit] { DrugSearch.search(query, in: data.drugs) }
    var rules: [DoseRule] { drug.map { data.rules(forDrug: $0.id) } ?? [] }
    var products: [Product] {
        guard let drug else { return [] }
        // Liquids first, then tablets; within each, by concentration.
        return data.products(forDrug: drug.id).sorted {
            ($0.form.isLiquid ? 0 : 1, $0.strength.mgPerMl ?? $0.strength.amountMg) <
            ($1.form.isLiquid ? 0 : 1, $1.strength.mgPerMl ?? $1.strength.amountMg)
        }
    }

    /// The range the doctor must pick from, if the rule has one with min < max.
    var valueRange: (range: ValueRange, unit: String)? {
        guard let rule else { return nil }
        switch rule.dose {
        case let .mgPerKgDose(r) where r.min < r.max: return (r, "mg/kg/dose")
        case let .mgPerKgDay(r) where r.min < r.max: return (r, "mg/kg/day")
        case let .bsa(r) where r.min < r.max: return (r, "mg/m²")
        default: return nil
        }
    }

    var request: DoseRequest? {
        guard let patient, let rule, let product else { return nil }
        return data.request(patient: patient, ruleId: rule.id, productId: product.id,
                            chosenValue: Self.number(chosenValueText), frequency: frequency)
    }

    /// Calculated outcome; switches to the doctor's manual dose only when the engine
    /// cannot calculate for a reason that allows one.
    var outcome: DoseOutcome? {
        guard let request else { return nil }
        let base = DoseCalculator.calculate(request)
        if base.manualDoseAllowed, let mg = Self.number(manualMgText) {
            return DoseCalculator.manual(request, mgPerDose: mg)
        }
        return base
    }

    var allWarningsAcknowledged: Bool {
        guard let r = outcome?.result else { return false }
        return Set(r.warnings.map(\.code)).isSubset(of: acknowledged)
    }

    // MARK: actions

    func choose(_ drug: Drug) {
        self.drug = drug
        query = ""
    }

    private func selectDefaults() {
        let rs = rules
        rule = rs.count == 1 ? rs.first : nil
        product = nil
        manualMgText = ""
    }

    /// Any change to inputs invalidates acknowledgements and the confirmed dose.
    func outcomeChanged() {
        acknowledged = []
        confirmed = nil
        confirmError = nil
        finalQuantityText = outcome?.result.map { fmt($0.quantity.amount) } ?? ""
    }

    func toggle(_ code: DoseIssue.Code) {
        if acknowledged.contains(code) { acknowledged.remove(code) } else { acknowledged.insert(code) }
    }

    func confirm() {
        guard let r = outcome?.result else { return }
        do {
            confirmed = try DoseCalculator.confirm(r, acknowledged: acknowledged, finalQuantity: Self.number(finalQuantityText))
            confirmError = nil
        } catch ConfirmError.unacknowledgedWarnings {
            confirmError = "Tap every warning to acknowledge it first."
        } catch ConfirmError.invalidFinalQuantity {
            confirmError = "Enter a final amount above 0."
        } catch let ConfirmError.clavulanateLimitExceeded(clav, limit) {
            confirmError = "Refused: \(fmt(clav)) mg/day clavulanic acid is above the limit of \(fmt(limit)) mg/day."
        } catch {
            confirmError = "\(error)"
        }
    }

    func reset() {
        weightText = ""; yearsText = ""; monthsText = ""; heightText = ""; kidneyProblem = false
        query = ""; drug = nil; rule = nil; product = nil; chosenValueText = ""; frequency = nil; manualMgText = ""
        outcomeChanged()
    }
}
