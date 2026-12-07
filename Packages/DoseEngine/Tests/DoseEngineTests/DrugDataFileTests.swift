import XCTest
@testable import DoseEngine

/// Loads the real shipped data file: app/data/drugs.json.
enum Fixture {
    static let dataURL = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent() // DoseEngineTests
        .deletingLastPathComponent() // Tests
        .deletingLastPathComponent() // DoseEngine
        .deletingLastPathComponent() // Packages
        .deletingLastPathComponent() // app
        .appendingPathComponent("data/drugs.json")

    static func file() throws -> DrugDataFile {
        try DrugDataFile.decode(from: Data(contentsOf: dataURL))
    }
}

/// Checks on the shipped data file itself.
final class ShippedDataTests: XCTestCase {
    func testShippedFileLoadsWithNoProblems() throws {
        let issues = try Fixture.file().validate()
        XCTAssertEqual(issues, [], "\n" + issues.joined(separator: "\n"))
        XCTAssertNoThrow(try DrugDataFile.load(from: Data(contentsOf: Fixture.dataURL)))
    }

    func testAllVersion1DrugsArePresent() throws {
        let ids = Set(try Fixture.file().drugs.map(\.id))
        let expected: Set = ["paracetamol", "ibuprofen", "amoxicillin", "co-amoxiclav", "cefuroxime",
                             "azithromycin", "clarithromycin", "cetirizine", "zinc"]
        XCTAssertEqual(ids, expected)
    }

    /// Safety rule: nothing ships verified. Only Doc Yee can verify, on the device.
    func testEverythingShipsUnverified() throws {
        let d = try Fixture.file()
        for drug in d.drugs { XCTAssertEqual(drug.verification, .unverified, "drug \(drug.id)") }
        for r in d.rules { XCTAssertEqual(r.verification, .unverified, "rule \(r.id)") }
        for p in d.products { XCTAssertEqual(p.verification, .unverified, "product \(p.id)") }
        for profile in d.roundingProfiles {
            switch profile {
            case let .volume(v): XCTAssertEqual(v.verification, .unverified, "profile \(v.id)")
            case let .unit(u): XCTAssertEqual(u.verification, .unverified, "profile \(u.id)")
            }
        }
    }

    func testNoVersion1DrugIsControlled() throws {
        for drug in try Fixture.file().drugs { XCTAssertEqual(drug.controlled, ControlledClass.none, drug.id) }
    }

    func testAntiInfectivesAreFlagged() throws {
        let flagged = Set(try Fixture.file().drugs.filter(\.isAntiInfective).map(\.id))
        XCTAssertEqual(flagged, ["amoxicillin", "co-amoxiclav", "cefuroxime", "azithromycin", "clarithromycin"])
    }

    func testEveryRuleHasAReference() throws {
        for r in try Fixture.file().rules {
            XCTAssertFalse(r.reference.name.trimmingCharacters(in: .whitespaces).isEmpty, r.id)
        }
    }

    /// mg/kg/dose and mg/kg/day decode to different cases and can never be confused.
    func testRuleTypesDecodeToTheRightCase() throws {
        let rules = Dictionary(uniqueKeysWithValues: try Fixture.file().rules.map { ($0.id, $0) })
        XCTAssertEqual(rules["paracetamol-fever-pain"]?.dose, .mgPerKgDose(ValueRange(min: 10, max: 15)))
        XCTAssertEqual(rules["amoxicillin-cap-high"]?.dose, .mgPerKgDay(ValueRange(min: 80, max: 90)))
        guard case let .fixedAgeBand(bands)? = rules["cetirizine-allergy"]?.dose else {
            return XCTFail("cetirizine should be a fixed age band rule")
        }
        XCTAssertEqual(bands.map(\.doseMg), [2.5, 5])
    }

    func testLiquidConcentrations() throws {
        let p = Dictionary(uniqueKeysWithValues: try Fixture.file().products.map { ($0.id, $0) })
        XCTAssertEqual(p["paracetamol-syrup-120-per-5"]?.strength.mgPerMl, 24)
        XCTAssertEqual(p["paracetamol-syrup-250-per-5"]?.strength.mgPerMl, 50)
        XCTAssertEqual(p["amoxicillin-susp-250-per-5"]?.strength.mgPerMl, 50)
        XCTAssertEqual(p["cetirizine-drops-10-per-1"]?.strength.mgPerMl, 10)
        XCTAssertNil(p["paracetamol-tab-500"]?.strength.mgPerMl)
    }

    func testCoAmoxiclavRatios() throws {
        let p = Dictionary(uniqueKeysWithValues: try Fixture.file().products.map { ($0.id, $0) })
        let ratio = { (id: String) in p[id]?.clavulanateRatio ?? -1 }
        XCTAssertEqual(ratio("co-amoxiclav-susp-125-31-25-per-5"), 4, accuracy: 0.01)
        XCTAssertEqual(ratio("co-amoxiclav-susp-250-62-5-per-5"), 4, accuracy: 0.01)
        XCTAssertEqual(ratio("co-amoxiclav-tab-500-125"), 4, accuracy: 0.01)
        XCTAssertEqual(ratio("co-amoxiclav-susp-200-28-5-per-5"), 7, accuracy: 0.05)
        XCTAssertEqual(ratio("co-amoxiclav-susp-400-57-per-5"), 7, accuracy: 0.05)
        XCTAssertEqual(ratio("co-amoxiclav-tab-875-125"), 7, accuracy: 0.01)
        XCTAssertEqual(ratio("co-amoxiclav-susp-600-42-9-per-5"), 14, accuracy: 0.05)
    }

    func testProductsOutsidePnfAreMarked() throws {
        let notInPnf = Set(try Fixture.file().products.filter { !$0.inPnf }.map(\.id))
        XCTAssertEqual(notInPnf, ["amoxicillin-susp-125-per-5", "amoxicillin-susp-500-per-5",
                                  "co-amoxiclav-susp-125-31-25-per-5", "co-amoxiclav-susp-250-62-5-per-5"])
    }
}

/// The validator must catch broken data. Each test breaks one thing in a copy of the real file.
final class ValidatorTests: XCTestCase {
    private func issues(_ change: (inout DrugDataFile) -> Void) throws -> [String] {
        var d = try Fixture.file()
        change(&d)
        return d.validate()
    }

    private func assertCaught(_ needle: String, file: StaticString = #filePath, line: UInt = #line,
                              _ change: (inout DrugDataFile) -> Void) throws {
        let found = try issues(change)
        XCTAssertTrue(found.contains { $0.contains(needle) },
                      "expected an issue containing \"\(needle)\", got:\n" + found.joined(separator: "\n"),
                      file: file, line: line)
    }

    private func ruleIndex(_ d: DrugDataFile, _ id: String) -> Int { d.rules.firstIndex { $0.id == id }! }
    private func productIndex(_ d: DrugDataFile, _ id: String) -> Int { d.products.firstIndex { $0.id == id }! }

    func testDuplicateId() throws {
        try assertCaught("duplicate id") { $0.rules.append($0.rules[0]) }
    }

    func testUnknownDrugId() throws {
        try assertCaught("unknown drug_id") { $0.rules[0].drugId = "no-such-drug" }
    }

    func testPerDoseTimesFrequencyAboveDailyCap() throws {
        // 15 mg/kg/dose x 4 = 60 mg/kg/day; a 50 mg/kg/day cap must be flagged.
        try assertCaught("exceeds max_mg_per_kg_day") { d in
            d.rules[ruleIndex(d, "paracetamol-fever-pain")].maxMgPerKgDay = 50
        }
    }

    func testNullCapWithoutTodo() throws {
        try assertCaught("max_dose_mg is null but no TODO") { d in
            let i = ruleIndex(d, "ibuprofen-fever-pain")
            d.rules[i].todos = d.rules[i].todos.filter { !$0.contains("max_dose_mg") }
        }
    }

    /// A TODO naming only adult_max_dose_mg must not cover a missing max_dose_mg.
    func testTodoFieldMustMatchExactly() throws {
        try assertCaught("max_dose_mg is null but no TODO") { d in
            let i = ruleIndex(d, "paracetamol-fever-pain")
            d.rules[i].maxDoseMg = nil
            d.rules[i].todos = ["TODO(adult_max_dose_mg): only the adult cap is named here."]
        }
    }

    func testTodoFieldParsing() {
        XCTAssertEqual(todoFields(["TODO(a_b, c.d): x", "TODO(e): y", "note without tag"]), ["a_b", "c.d", "e"])
    }

    func testVerifiedWithoutHash() throws {
        try assertCaught("verified item needs") { d in
            d.rules[0].verification = Verification(verified: true, verifiedBy: "Dr X", verifiedOn: "2026-12-07", valuesHash: nil)
        }
    }

    func testOverlappingAgeBands() throws {
        try assertCaught("must not overlap") { d in
            d.rules[ruleIndex(d, "cetirizine-allergy")].dose = .fixedAgeBand([
                AgeBand(minAgeMonths: 24, maxAgeMonths: 80, doseMg: 2.5),
                AgeBand(minAgeMonths: 72, maxAgeMonths: 144, doseMg: 5),
            ])
        }
    }

    func testAgeBandAboveDailyCap() throws {
        try assertCaught("exceeds max_daily_mg") { d in
            d.rules[ruleIndex(d, "cetirizine-allergy")].maxDailyMg = 8 // 5 mg x 2 = 10
        }
    }

    func testRangeMinAboveMax() throws {
        try assertCaught("min 20.0 > max 10.0") { d in
            d.rules[ruleIndex(d, "paracetamol-fever-pain")].dose = .mgPerKgDose(ValueRange(min: 20, max: 10))
        }
    }

    func testLiquidWithTabletStrength() throws {
        try assertCaught("liquid form needs per_volume") { d in
            d.products[productIndex(d, "paracetamol-syrup-250-per-5")].strength = .perUnit(amountMg: 250)
        }
    }

    func testWrongRoundingProfileKind() throws {
        try assertCaught("wrong kind") { d in
            d.products[productIndex(d, "paracetamol-syrup-250-per-5")].roundingProfileId = "tablet-halves"
        }
    }

    func testCoAmoxiclavProductMissingClavulanate() throws {
        try assertCaught("clavulanate_mg is required") { d in
            d.products[productIndex(d, "co-amoxiclav-susp-400-57-per-5")].clavulanateMg = nil
        }
    }

    func testNegativeDose() throws {
        try assertCaught("must be a positive number") { d in
            d.rules[ruleIndex(d, "amoxicillin-usual")].maxDoseMg = -1
        }
    }

    func testUnknownRuleTypeIsRejected() {
        let json = #"{"type": "mg_per_lb", "mg_per_lb": {"min": 1, "max": 2}}"#
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        XCTAssertThrowsError(try decoder.decode(RuleDose.self, from: Data(json.utf8)))
    }

    func testLoadThrowsOnInvalidData() throws {
        var d = try Fixture.file()
        d.rules[0].drugId = "no-such-drug"
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let data = try encoder.encode(d)
        XCTAssertThrowsError(try DrugDataFile.load(from: data)) { error in
            // Must fail validation, not decoding: proves the round trip works and the check ran.
            guard case let DrugDataLoadError.invalid(issues) = error else { return XCTFail("expected .invalid, got \(error)") }
            XCTAssertTrue(issues.contains { $0.contains("unknown drug_id") })
        }
    }
}
