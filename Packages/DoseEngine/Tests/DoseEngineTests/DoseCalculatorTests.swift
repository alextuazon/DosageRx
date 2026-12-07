import XCTest
@testable import DoseEngine

/// Dose engine tests against the real shipped data file.
final class DoseCalculatorTests: XCTestCase {
    var data: DrugDataFile!

    override func setUpWithError() throws { data = try Fixture.file() }

    // MARK: helpers

    func outcome(_ patient: Patient, _ ruleId: String, _ productId: String,
                 value: Double? = nil, frequency: String? = nil,
                 change: ((inout DoseRequest) -> Void)? = nil) throws -> DoseOutcome {
        var req = try XCTUnwrap(data.request(patient: patient, ruleId: ruleId, productId: productId, chosenValue: value),
                                "unknown rule/product \(ruleId) / \(productId)")
        if let frequency {
            req.frequency = try XCTUnwrap(req.rule.frequencyOptions.first { $0.label == frequency }, "no frequency \(frequency)")
        }
        change?(&req)
        return DoseCalculator.calculate(req)
    }

    func result(_ patient: Patient, _ ruleId: String, _ productId: String,
                value: Double? = nil, frequency: String? = nil,
                file: StaticString = #filePath, line: UInt = #line) throws -> DoseResult {
        let o = try outcome(patient, ruleId, productId, value: value, frequency: frequency)
        return try XCTUnwrap(o.result, "blocked: \(o.blocks.map(\.message))", file: file, line: line)
    }

    func codes(_ issues: [DoseIssue]) -> Set<DoseIssue.Code> { Set(issues.map(\.code)) }

    let q6 = "every 6 hours (max 4 doses in 24 h)"
    let child12kg = Patient(weightKg: 12, years: 2, months: 6)

    // MARK: brief test cases

    /// 12 kg, paracetamol 15 mg/kg -> 180 mg -> 7.5 mL of 120 mg/5 mL, or 3.6 mL of 250 mg/5 mL.
    func testParacetamol12kg() throws {
        let a = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-120-per-5", value: 15, frequency: q6)
        XCTAssertEqual(a.targetMgPerDose, 180)
        XCTAssertEqual(a.quantity, .volume(rawMl: 7.5, ml: 7.5, stepMl: 0.5))
        XCTAssertEqual(a.deliveredMgPerDose, 180)
        XCTAssertEqual(a.deliveredMgPerDay, 720)
        XCTAssertEqual(a.dosesPerDay, 4)

        let b = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertEqual(b.quantity.amount, 3.6)       // tiered rounding (user decision), not 3.5
        XCTAssertEqual(b.deliveredMgPerDose, 180)
        XCTAssertTrue(b.formula.contains { $0.contains("15 mg/kg/dose × 12 kg = 180 mg per dose") }, "\(b.formula)")
        XCTAssertTrue(b.formula.contains { $0.contains("180 mg ÷ 50 mg/mL") })
        XCTAssertFalse(b.dataVerified)
        XCTAssertTrue(codes(b.warnings).contains(.unverifiedData))
        XCTAssertFalse(b.reference.name.isEmpty)
    }

    /// Heavy child hits the 1000 mg per dose cap.
    func testHeavyChildCappedAtMaxDose() throws {
        let teen = Patient(weightKg: 80, years: 14, months: 0)
        let r = try result(teen, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertEqual(r.uncappedMgPerDose, 1200)
        XCTAssertEqual(r.targetMgPerDose, 1000)
        XCTAssertEqual(r.quantity.amount, 20)
        XCTAssertEqual(r.deliveredMgPerDose, 1000)
        XCTAssertLessThanOrEqual(r.deliveredMgPerDay, 4000)
        XCTAssertTrue(codes(r.warnings).contains(.cappedAtMax))
    }

    /// Obese child: warned as heavy for age, and the warning says the cap was applied.
    func testObeseChildShowsCapApplied() throws {
        let tenYear = Patient(weightKg: 70, years: 10, months: 0) // APLS expected 37 kg
        let r = try result(tenYear, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertEqual(r.targetMgPerDose, 1000) // 1050 capped
        let heavy = try XCTUnwrap(r.warnings.first { $0.code == .weightHeavy })
        XCTAssertTrue(heavy.message.contains("cap was applied"), heavy.message)
    }

    func testIbuprofenBlockedAt2Months() throws {
        let baby = Patient(weightKg: 5.5, ageMonths: 2)
        let o = try outcome(baby, "ibuprofen-fever-pain", "ibuprofen-susp-100-per-5", frequency: q6)
        XCTAssertNil(o.result)
        XCTAssertTrue(codes(o.blocks).contains(.belowMinAge))
    }

    func testIbuprofenBlockedUnder5kg() throws {
        let small = Patient(weightKg: 4.6, ageMonths: 4)
        let o = try outcome(small, "ibuprofen-fever-pain", "ibuprofen-susp-100-per-5", frequency: q6)
        XCTAssertEqual(codes(o.blocks), [.belowMinWeight])
    }

    func testCetirizineBlockedUnder1Year() throws {
        let baby = Patient(weightKg: 9, ageMonths: 11)
        let o = try outcome(baby, "cetirizine-allergy", "cetirizine-soln-1-per-1", frequency: "once daily")
        XCTAssertTrue(codes(o.blocks).contains(.belowMinAge))
    }

    func testCetirizineAge1To2WarnsAndNeedsPrescriber() throws {
        let toddler = Patient(weightKg: 11, ageMonths: 18)
        let o = try outcome(toddler, "cetirizine-allergy", "cetirizine-soln-1-per-1", frequency: "once daily")
        XCTAssertEqual(codes(o.blocks), [.noAgeBand])
        XCTAssertTrue(codes(o.warnings).contains(.ageWarning))
    }

    func testCetirizineAgeBand() throws {
        let r = try result(Patient(weightKg: 14, years: 3, months: 0), "cetirizine-allergy", "cetirizine-soln-1-per-1", frequency: "twice daily")
        XCTAssertEqual(r.deliveredMgPerDose, 2.5)
        XCTAssertEqual(r.quantity.amount, 2.5)
        XCTAssertEqual(r.deliveredMgPerDay, 5)
        let older = try result(Patient(weightKg: 25, years: 8, months: 0), "cetirizine-allergy", "cetirizine-drops-10-per-1", frequency: "once daily")
        XCTAssertEqual(older.quantity.amount, 0.5) // 5 mg of 10 mg/mL drops
    }

    /// Co-amoxiclav 90 mg/kg/day refused with a 4:1 product; names the ratio that fits (14:1).
    func testCoAmoxiclav90WithFourToOneRefused() throws {
        let o = try outcome(child12kg, "co-amoxiclav-cap", "co-amoxiclav-susp-250-62-5-per-5", value: 90)
        XCTAssertNil(o.result)
        let block = try XCTUnwrap(o.blocks.first { $0.code == .clavulanateLimitExceeded })
        XCTAssertTrue(block.message.contains("14:1"), block.message)
        XCTAssertFalse(block.message.contains("7:1"), "7:1 gives 154 mg/day > 150 limit at 12 kg: \(block.message)")
        XCTAssertTrue(block.message.contains("600 mg + 42.9 mg"), block.message)
    }

    func testCoAmoxiclav90WithFourteenToOneAllowed() throws {
        let r = try result(child12kg, "co-amoxiclav-cap", "co-amoxiclav-susp-600-42-9-per-5", value: 90)
        XCTAssertEqual(r.targetMgPerDose, 540)
        XCTAssertEqual(r.quantity.amount, 4.5)     // 540 / 120 mg/mL
        let clav = try XCTUnwrap(r.deliveredClavulanateMgPerDay)
        XCTAssertLessThanOrEqual(clav, 150)        // 12.5 mg/kg/day x 12 kg
    }

    func testCoAmoxiclav80WithSevenToOneAllowed() throws {
        // 80 mg/kg/day / 7 = 11.4 mg/kg/day clavulanate, under 12.5.
        XCTAssertNotNil(try outcome(child12kg, "co-amoxiclav-cap", "co-amoxiclav-susp-400-57-per-5", value: 80).result)
    }

    /// mg/kg/day is divided by doses; mg/kg/dose is not.
    func testPerDayAndPerDoseNeverMixedUp() throws {
        let day = try result(child12kg, "amoxicillin-cap-high", "amoxicillin-susp-250-per-5", value: 90)
        XCTAssertEqual(day.targetMgPerDose, 540)   // 90 x 12 / 2, not 1080
        XCTAssertEqual(day.dosesPerDay, 2)
        // 540 / 50 = 10.8 mL; over 5 mL the step is 0.5, so 11 mL (550 mg). That is over the rule's
        // 90 mg/kg/day top, which only warns (user decision); there is no explicit cap to step down for.
        XCTAssertEqual(day.quantity.amount, 11)
        XCTAssertEqual(day.deliveredMgPerDose, 550)
        XCTAssertEqual(day.deliveredMgPerDay, 1100)
        XCTAssertTrue(codes(day.warnings).contains(.aboveRuleMaximum))

        let dose = try result(child12kg, "amoxicillin-usual", "amoxicillin-susp-250-per-5", value: 25)
        XCTAssertEqual(dose.targetMgPerDose, 300)  // 25 x 12, not divided
        XCTAssertEqual(dose.deliveredMgPerDay, 900)
        XCTAssertEqual(dose.dosesPerDay, 3)
    }

    func testDangerousDrugEPrescriptionBlocked() throws {
        var drug = try XCTUnwrap(data.drug("paracetamol"))
        XCTAssertEqual(ElectronicRxPolicy.check(drug), .allowed)
        for cls in [ControlledClass.a1, .s2Personalized, .a2] {
            drug.controlled = cls
            guard case let .blocked(msg) = ElectronicRxPolicy.check(drug) else { return XCTFail("\(cls) must be blocked") }
            XCTAssertTrue(msg.contains("cannot be e-prescribed"))
        }
        drug.controlled = .a1
        if case let .blocked(msg) = ElectronicRxPolicy.check(drug) { XCTAssertTrue(msg.contains("Yellow Rx")) }
    }

    // MARK: rounding safety

    /// Rounding up must never push the delivered dose over a cap: step down instead.
    func testRoundingUpOverCapStepsDown() throws {
        // Ibuprofen 5 mg/kg x 13.9 kg = 69.5 mg; 69.5 / 20 mg/mL = 3.475 mL rounds to 3.5 mL = 70 mg,
        // which is over both the 5 mg/kg rule max and 20 mg/kg/day ÷ 4. Must step down to 3.4 mL.
        let r = try result(Patient(weightKg: 13.9, years: 3, months: 0), "ibuprofen-fever-pain", "ibuprofen-susp-100-per-5", frequency: q6)
        XCTAssertEqual(r.quantity.amount, 3.4)
        XCTAssertEqual(r.deliveredMgPerDose, 68)
        XCTAssertLessThanOrEqual(r.deliveredMgPerDay, 20 * 13.9)
        XCTAssertTrue(r.formula.contains { $0.contains("stepped down") })
    }

    func testRoundingToNearestWhenUnderCap() throws {
        // 10 mg/kg x 12.3 kg = 123 mg / 50 = 2.46 mL -> 2.5 mL = 125 mg, which is under 15 mg/kg (184.5 mg).
        let r = try result(Patient(weightKg: 12.3, years: 2, months: 6), "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 10, frequency: q6)
        XCTAssertEqual(r.quantity.amount, 2.5)
        XCTAssertEqual(r.deliveredMgPerDose, 125)
    }

    func testTabletOverRuleMaximumWarnsNotBlocks() throws {
        // 15 mg/kg x 30 kg = 450 mg; one unscored 500 mg tablet (16.7 mg/kg) is over the rule's 15 mg/kg
        // but under every explicit cap (1000 mg/dose; 75 mg/kg/day / 4 = 562.5 mg): warn only.
        let r = try result(Patient(weightKg: 30, years: 9, months: 0), "paracetamol-fever-pain", "paracetamol-tab-500", value: 15, frequency: q6)
        XCTAssertEqual(r.quantity.amount, 1)
        XCTAssertEqual(r.deliveredMgPerDose, 500)
        XCTAssertTrue(codes(r.warnings).contains(.aboveRuleMaximum))
    }

    func testTabletOverExplicitCapCannotMeasure() throws {
        // 5 kg: 15 mg/kg = 75 mg; 75 mg/kg/day / 4 = 93.75 mg cap; one 500 mg tablet is over it.
        let o = try outcome(Patient(weightKg: 5, ageMonths: 4), "paracetamol-fever-pain", "paracetamol-tab-500", value: 15, frequency: q6)
        XCTAssertEqual(codes(o.blocks), [.cannotMeasure])
        XCTAssertTrue(o.manualDoseAllowed)
    }

    func testWholeTablets() throws {
        let r = try result(Patient(weightKg: 40, years: 12, months: 0), "amoxicillin-usual", "amoxicillin-cap-500", value: 25)
        XCTAssertEqual(r.quantity, .units(raw: 2, count: 2, step: 1)) // 1000 mg = 2 capsules (cap 1000)
        XCTAssertEqual(r.deliveredMgPerDose, 1000)
    }

    func testRoundingTierBoundaries() throws {
        guard case let .volume(profile)? = data.roundingProfile("oral-liquid-tiered") else { return XCTFail() }
        func r(_ ml: Double) -> Double? { Rounding.roundVolume(ml, profile: profile)?.ml }
        XCTAssertEqual(r(0.746), 0.75)
        XCTAssertEqual(r(0.745), 0.75)   // exact half rounds up
        XCTAssertEqual(r(0.999), 1.0)
        XCTAssertEqual(r(1.0), 1.0)      // 1.00 belongs to the 1-3 mL tier (0.1 steps)
        XCTAssertEqual(r(1.04), 1.0)
        XCTAssertEqual(r(2.34), 2.3)
        XCTAssertEqual(r(3.0), 3.0)
        XCTAssertEqual(r(3.67), 3.7)
        XCTAssertEqual(r(5.0), 5.0)      // 5.00 belongs to the over-3-to-5 tier
        XCTAssertEqual(r(5.2), 5.0)      // over 5: 0.5 steps
        XCTAssertEqual(r(6.4), 6.5)
        XCTAssertEqual(r(7.74), 7.5)
        XCTAssertEqual(Rounding.volumeStep(for: 0.99, tiers: profile.tiers), 0.01)
        XCTAssertEqual(Rounding.volumeStep(for: 1.0, tiers: profile.tiers), 0.1)
        XCTAssertEqual(Rounding.volumeStep(for: 5.0, tiers: profile.tiers), 0.1)
        XCTAssertEqual(Rounding.volumeStep(for: 5.01, tiers: profile.tiers), 0.5)
    }

    // MARK: doctor choices

    func testRangeValueMustBeChosen() throws {
        let o = try outcome(child12kg, "amoxicillin-usual", "amoxicillin-susp-250-per-5")
        XCTAssertEqual(codes(o.blocks), [.valueNotChosen])
    }

    func testRangeValueMustBeInsideRange() throws {
        let o = try outcome(child12kg, "amoxicillin-usual", "amoxicillin-susp-250-per-5", value: 30)
        XCTAssertEqual(codes(o.blocks), [.valueOutOfRange])
    }

    func testSingleValueRuleNeedsNoChoice() throws {
        let r = try result(child12kg, "amoxicillin-severe", "amoxicillin-susp-250-per-5")
        XCTAssertEqual(r.targetMgPerDose, 360)
    }

    func testFrequencyMustBeChosenWhenSeveral() throws {
        let o = try outcome(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15)
        XCTAssertEqual(codes(o.blocks), [.frequencyNotChosen])
    }

    func testIbuprofenThreeDoseFrequency() throws {
        let r = try result(child12kg, "ibuprofen-fever-pain", "ibuprofen-susp-100-per-5", frequency: "every 6 to 8 hours (max 3 doses in 24 h)")
        XCTAssertEqual(r.targetMgPerDose, 60)
        XCTAssertEqual(r.deliveredMgPerDay, 180)
    }

    func testAzithromycinOnceDaily() throws {
        let r = try result(child12kg, "azithromycin-cap-3-day", "azithromycin-susp-200-per-5")
        XCTAssertEqual(r.dosesPerDay, 1)
        XCTAssertEqual(r.targetMgPerDose, 120)
        XCTAssertEqual(r.quantity.amount, 3.0)
    }

    /// PCAP / PPS-PIDSP maxima: azithromycin 500 mg/day, clarithromycin 1000 mg/day.
    func testMacrolideDailyCaps() throws {
        let big = Patient(weightKg: 60, years: 14, months: 0)
        let azi = try result(big, "azithromycin-cap-3-day", "azithromycin-susp-200-per-5")
        XCTAssertEqual(azi.targetMgPerDose, 500)          // 600 capped
        XCTAssertTrue(codes(azi.warnings).contains(.cappedAtMax))
        let clari = try result(Patient(weightKg: 80, years: 15, months: 0), "clarithromycin-cap", "clarithromycin-susp-250-per-5")
        XCTAssertEqual(clari.targetMgPerDose, 500)        // 15 x 80 / 2 = 600, capped to 1000/2
        XCTAssertLessThanOrEqual(clari.deliveredMgPerDay, 1000)
    }

    func testNoAbsoluteMaximumWarns() throws {
        let teen = Patient(weightKg: 60, years: 14, months: 0)
        let r = try result(teen, "amoxicillin-cap-high", "amoxicillin-susp-250-per-5", value: 90)
        XCTAssertEqual(r.targetMgPerDose, 2700)
        XCTAssertTrue(codes(r.warnings).contains(.noAbsoluteMaximum))
        let para = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertFalse(codes(para.warnings).contains(.noAbsoluteMaximum))
        let zinc = try result(Patient(weightKg: 10, ageMonths: 14), "zinc-diarrhea", "zinc-syrup-sulfate-20-per-5")
        XCTAssertFalse(codes(zinc.warnings).contains(.noAbsoluteMaximum), "age-band doses are fixed, not weight-based")
    }

    func testStrengthMixupRisk() throws {
        let cet = try result(Patient(weightKg: 25, years: 8, months: 0), "cetirizine-allergy", "cetirizine-drops-10-per-1", frequency: "once daily")
        let w = try XCTUnwrap(cet.warnings.first { $0.code == .strengthMixupRisk })
        XCTAssertTrue(w.message.contains("1 mg/mL solution (1 mg/mL) would need 5 mL"), w.message)
        let para = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertFalse(codes(para.warnings).contains(.strengthMixupRisk), "nearest sibling is only 2x")
    }

    func testPcapAgeWarningUnder3Months() throws {
        let o = try outcome(Patient(weightKg: 5, ageMonths: 2), "amoxicillin-cap-standard", "amoxicillin-drops-100-per-1", value: 45)
        XCTAssertTrue(codes(o.warnings).contains(.ageWarning))
    }

    func testZincAgeBands() throws {
        let infant = try result(Patient(weightKg: 6, ageMonths: 4), "zinc-diarrhea", "zinc-drops-10-per-1")
        XCTAssertEqual(infant.deliveredMgPerDose, 10)
        XCTAssertEqual(infant.quantity.amount, 1.0)
        let older = try result(Patient(weightKg: 10, ageMonths: 14), "zinc-diarrhea", "zinc-syrup-sulfate-20-per-5")
        XCTAssertEqual(older.deliveredMgPerDose, 20)
        XCTAssertEqual(older.quantity.amount, 5.0)
    }

    // MARK: warnings and blocks

    func testKidneyFlagUnknownClearance() throws {
        let p = Patient(weightKg: 12, years: 2, months: 6, kidneyProblem: true)
        let r = try result(p, "amoxicillin-severe", "amoxicillin-susp-250-per-5")
        XCTAssertTrue(codes(r.warnings).contains(.kidneyUnknown))
    }

    func testKidneyFlagRenallyCleared() throws {
        let p = Patient(weightKg: 12, years: 2, months: 6, kidneyProblem: true)
        let o = try outcome(p, "amoxicillin-severe", "amoxicillin-susp-250-per-5") { $0.drug.renallyCleared = true }
        XCTAssertTrue(codes(o.warnings).contains(.kidneyRenallyCleared))
    }

    func testImplausibleWeight() throws {
        let r = try result(Patient(weightKg: 40, years: 2, months: 0), "amoxicillin-severe", "amoxicillin-susp-250-per-5")
        XCTAssertTrue(codes(r.warnings).contains(.weightImplausible))
    }

    func testAboveMaxWeightWarns() throws {
        let p = Patient(weightKg: 45, years: 12, months: 0)
        let o = try outcome(p, "co-amoxiclav-aom-sinusitis-bites", "co-amoxiclav-tab-875-125")
        XCTAssertTrue(codes(o.warnings).contains(.aboveMaxWeight))
    }

    func testInvalidInputs() throws {
        for bad in [Patient(weightKg: 0, ageMonths: 24), Patient(weightKg: -3, ageMonths: 24),
                    Patient(weightKg: .nan, ageMonths: 24), Patient(weightKg: 12, ageMonths: -1),
                    Patient(weightKg: 12, ageMonths: 24, heightCm: 5)] {
            let o = try outcome(bad, "amoxicillin-severe", "amoxicillin-susp-250-per-5")
            XCTAssertTrue(codes(o.blocks).contains(.invalidInput), "\(bad)")
        }
    }

    func testMismatchedProductBlocked() throws {
        let o = try outcome(child12kg, "amoxicillin-severe", "amoxicillin-susp-250-per-5") {
            $0.product = self.data.product("paracetamol-syrup-250-per-5")!
        }
        XCTAssertTrue(codes(o.blocks).contains(.mismatchedData))
    }

    func testBsaRuleNeedsHeight() throws {
        let o = try outcome(child12kg, "amoxicillin-severe", "amoxicillin-susp-250-per-5") {
            $0.rule.dose = .bsa(mgPerM2Dose: ValueRange(min: 100, max: 100))
        }
        XCTAssertEqual(codes(o.blocks), [.heightRequired])
    }

    func testBsaRule() throws {
        let p = Patient(weightKg: 16, years: 4, months: 0, heightCm: 100) // BSA 0.6667 m²
        let o = try outcome(p, "amoxicillin-severe", "amoxicillin-susp-250-per-5") {
            $0.rule.dose = .bsa(mgPerM2Dose: ValueRange(min: 300, max: 300))
        }
        XCTAssertEqual(try XCTUnwrap(o.result).targetMgPerDose, 200, accuracy: 0.01)
    }

    func testMosteller() {
        XCTAssertEqual(mostellerBSA(heightCm: 100, weightKg: 16), 0.6667, accuracy: 0.0001)
        XCTAssertEqual(mostellerBSA(heightCm: 180, weightKg: 80), 2.0, accuracy: 0.0001)
    }

    func testAplsExpectedWeight() {
        XCTAssertEqual(WeightCheck.aplsExpectedKg(ageMonths: 6), 7)
        XCTAssertEqual(WeightCheck.aplsExpectedKg(ageMonths: 30), 12)  // 2 y: 2x2+8
        XCTAssertEqual(WeightCheck.aplsExpectedKg(ageMonths: 120), 37) // 10 y: 3x10+7
    }

    // MARK: confirmation

    func testConfirmRequiresAllWarningsAcknowledged() throws {
        let r = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        XCTAssertThrowsError(try DoseCalculator.confirm(r, acknowledged: []))
        let all = Set(r.warnings.map(\.code))
        let c = try DoseCalculator.confirm(r, acknowledged: all)
        XCTAssertEqual(c.finalQuantity, 3.6)
        XCTAssertEqual(c.finalMgPerDose, 180)
        XCTAssertFalse(c.editedByDoctor)
        XCTAssertFalse(c.finalExceedsCap)
        XCTAssertFalse(c.finalExceedsRuleMaximum)
    }

    func testConfirmStoresDoctorEditAndFlagsAboveCeiling() throws {
        let r = try result(child12kg, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", value: 15, frequency: q6)
        let all = Set(r.warnings.map(\.code))
        let edited = try DoseCalculator.confirm(r, acknowledged: all, finalQuantity: 4)
        XCTAssertTrue(edited.editedByDoctor)
        XCTAssertEqual(edited.finalMgPerDose, 200)
        XCTAssertTrue(edited.finalExceedsRuleMaximum)  // 200 mg > 15 mg/kg x 12 kg
        XCTAssertFalse(edited.finalExceedsCap)         // under 75 mg/kg/day / 4 = 225 mg
        XCTAssertEqual(edited.calculated.deliveredMgPerDose, 180) // calculated kept
        XCTAssertThrowsError(try DoseCalculator.confirm(r, acknowledged: all, finalQuantity: 0))
    }

    // MARK: manual dose

    func manual(_ patient: Patient, _ ruleId: String, _ productId: String, mg: Double,
                frequency: String? = nil) throws -> DoseOutcome {
        var req = try XCTUnwrap(data.request(patient: patient, ruleId: ruleId, productId: productId))
        if let frequency { req.frequency = req.rule.frequencyOptions.first { $0.label == frequency } }
        return DoseCalculator.manual(req, mgPerDose: mg)
    }

    func testManualDoseWhenNoAgeBand() throws {
        let toddler = Patient(weightKg: 11, ageMonths: 18)
        let blocked = try outcome(toddler, "cetirizine-allergy", "cetirizine-soln-1-per-1", frequency: "once daily")
        XCTAssertTrue(blocked.manualDoseAllowed)
        let r = try XCTUnwrap(try manual(toddler, "cetirizine-allergy", "cetirizine-soln-1-per-1", mg: 2.5, frequency: "once daily").result)
        XCTAssertTrue(r.isManual)
        XCTAssertEqual(r.quantity.amount, 2.5)
        XCTAssertTrue(codes(r.warnings).isSuperset(of: [.manualDose, .ageWarning, .unverifiedData]))
        XCTAssertNil(r.ruleMaximumMgPerDose)
    }

    func testManualDoseStillHardBlockedByAge() throws {
        let baby = Patient(weightKg: 9, ageMonths: 11)
        let blocked = try outcome(baby, "cetirizine-allergy", "cetirizine-soln-1-per-1", frequency: "once daily")
        XCTAssertFalse(blocked.manualDoseAllowed)
        let o = try manual(baby, "cetirizine-allergy", "cetirizine-soln-1-per-1", mg: 2.5, frequency: "once daily")
        XCTAssertTrue(codes(o.blocks).contains(.belowMinAge))
    }

    func testManualDoseAboveCapWarnsNotReduced() throws {
        let teen = Patient(weightKg: 80, years: 14, months: 0)
        let r = try XCTUnwrap(try manual(teen, "paracetamol-fever-pain", "paracetamol-syrup-250-per-5", mg: 1200, frequency: q6).result)
        XCTAssertEqual(r.deliveredMgPerDose, 1200)
        XCTAssertTrue(codes(r.warnings).contains(.manualAboveCap))
    }

    func testManualDoseClavulanateStillRefused() throws {
        // 540 mg x 2 / 4 = 270 mg/day clavulanate > 150 at 12 kg.
        let o = try manual(child12kg, "co-amoxiclav-cap", "co-amoxiclav-susp-250-62-5-per-5", mg: 540)
        XCTAssertTrue(codes(o.blocks).contains(.clavulanateLimitExceeded))
    }

    func testConfirmRefusesEditAboveClavulanateLimit() throws {
        let r = try result(child12kg, "co-amoxiclav-cap", "co-amoxiclav-susp-400-57-per-5", value: 80) // 480 mg = 6 mL
        let all = Set(r.warnings.map(\.code))
        XCTAssertNoThrow(try DoseCalculator.confirm(r, acknowledged: all))
        // 10 mL x 11.4 mg/mL x 2 = 228 mg/day > 150 limit.
        XCTAssertThrowsError(try DoseCalculator.confirm(r, acknowledged: all, finalQuantity: 10)) { e in
            guard case ConfirmError.clavulanateLimitExceeded = e else { return XCTFail("\(e)") }
        }
    }

    // MARK: verification

    func testVerificationFollowsValuesHash() throws {
        var rule = try XCTUnwrap(data.rule("amoxicillin-usual"))
        XCTAssertFalse(rule.isVerified)
        rule.verification = Verification(verified: true, verifiedBy: "Dr Yee", verifiedOn: "2026-12-08", valuesHash: ValuesHash.of(rule))
        XCTAssertTrue(rule.isVerified)
        rule.notes.append("editing a note keeps verification")
        rule.todos = []
        XCTAssertTrue(rule.isVerified)
        rule.maxDoseMg = 900
        XCTAssertFalse(rule.isVerified, "changing a value must drop verification")
    }

    func testAllVerifiedDataClearsUnverifiedWarning() throws {
        let o = try outcome(child12kg, "amoxicillin-severe", "amoxicillin-susp-250-per-5") { req in
            func v(_ h: String) -> Verification { Verification(verified: true, verifiedBy: "Dr Yee", verifiedOn: "2026-12-08", valuesHash: h) }
            req.drug.verification = v(ValuesHash.of(req.drug))
            req.rule.verification = v(ValuesHash.of(req.rule))
            req.product.verification = v(ValuesHash.of(req.product))
            if case var .volume(p) = req.rounding {
                p.verification = v(ValuesHash.of(req.rounding)); req.rounding = .volume(p)
            }
        }
        let r = try XCTUnwrap(o.result)
        XCTAssertTrue(r.dataVerified)
        XCTAssertFalse(codes(r.warnings).contains(.unverifiedData))
    }

    func testHashIsStable() throws {
        let rule = try XCTUnwrap(data.rule("paracetamol-fever-pain"))
        XCTAssertEqual(ValuesHash.of(rule), ValuesHash.of(rule))
        XCTAssertEqual(ValuesHash.of(rule).count, 64)
    }
}
