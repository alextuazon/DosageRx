import SwiftUI
import DoseEngine

/// One screen: patient, drug, indication, product, dose choices, result, confirm.
struct CalculatorView: View {
    @State var model: CalculatorModel
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                if !(model.outcome?.result?.dataVerified ?? false) {
                    Section { UnverifiedBanner() }.listRowInsets(EdgeInsets())
                }
                patientSection
                drugSection
                if model.drug != nil { ruleSection }
                if model.rule != nil { productSection }
                if model.rule != nil, model.product != nil { choicesSection }
                resultSection
                Section {
                    Text("This tool helps a licensed physician calculate a dose. It does not choose the drug and does not replace clinical judgment.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle("Dose calculator")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("New patient", action: model.reset) }
                ToolbarItemGroup(placement: .keyboard) { Spacer(); Button("Done") { focused = false } }
            }
            .onChange(of: model.outcome) { model.outcomeChanged() }
        }
    }

    // MARK: sections

    private var patientSection: some View {
        Section("Patient") {
            LabeledContent("Weight") {
                HStack {
                    TextField("0", text: $model.weightText).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                        .accessibilityIdentifier("weight")
                    Text("kg").foregroundStyle(.secondary)
                }
            }
            LabeledContent("Age") {
                HStack {
                    TextField("0", text: $model.yearsText).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                        .frame(width: 44).accessibilityIdentifier("years")
                    Text("y").foregroundStyle(.secondary)
                    TextField("0", text: $model.monthsText).keyboardType(.numberPad).multilineTextAlignment(.trailing)
                        .frame(width: 44).accessibilityIdentifier("months")
                    Text("m").foregroundStyle(.secondary)
                }
            }
            LabeledContent("Height (optional)") {
                HStack {
                    TextField("0", text: $model.heightText).keyboardType(.decimalPad).multilineTextAlignment(.trailing)
                    Text("cm").foregroundStyle(.secondary)
                }
            }
            Toggle("Kidney problem", isOn: $model.kidneyProblem)
            if !model.weightText.isEmpty && model.patient == nil {
                Text("Check weight, age and height: numbers only, months 0–11.").font(.footnote).foregroundStyle(.red)
            }
        }
        .focused($focused)
    }

    private var drugSection: some View {
        Section("Drug (generic name)") {
            if let drug = model.drug {
                HStack {
                    VStack(alignment: .leading) {
                        Text(drug.genericName).font(.headline)
                        if !drug.brandNames.isEmpty {
                            Text(drug.brandNames.joined(separator: ", ")).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    Button("Change") { model.drug = nil }
                }
            } else {
                TextField("Search generic or brand name", text: $model.query)
                    .textInputAutocapitalization(.never).autocorrectionDisabled()
                    .focused($focused).accessibilityIdentifier("search")
                ForEach(model.searchHits.prefix(model.query.isEmpty ? 9 : 6), id: \.drug.id) { hit in
                    Button { model.choose(hit.drug) } label: {
                        VStack(alignment: .leading) {
                            Text(hit.drug.genericName).foregroundStyle(.primary)
                            if hit.matchedBy != .generic {
                                Text("matched \(hit.matchedBy == .brand ? "brand" : "name") “\(hit.matchedName)”")
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                if !model.query.isEmpty && model.searchHits.isEmpty {
                    Text("No drug found.").foregroundStyle(.secondary)
                }
            }
        }
    }

    private var ruleSection: some View {
        Section("Indication") {
            ForEach(model.rules) { rule in
                Button { model.rule = rule } label: {
                    HStack {
                        Text(rule.indication).foregroundStyle(.primary).multilineTextAlignment(.leading)
                        Spacer()
                        if model.rule?.id == rule.id { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
            }
        }
    }

    private var productSection: some View {
        Section("Product strength") {
            ForEach(model.products) { p in
                Button { model.product = p } label: {
                    HStack(alignment: .firstTextBaseline) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(strengthHeadline(p)).font(.title3.bold()).foregroundStyle(.primary)
                            Text(p.labelText).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.leading)
                            HStack(spacing: 6) {
                                Tag(text: p.inPnf ? "PNF" : "Not in PNF", color: p.inPnf ? .blue : .orange)
                                if !p.isVerified { Tag(text: "Unverified", color: .red) }
                            }
                        }
                        Spacer()
                        if model.product?.id == p.id { Image(systemName: "checkmark").foregroundStyle(.tint) }
                    }
                }
            }
        }
    }

    private func strengthHeadline(_ p: Product) -> String {
        switch p.strength {
        case let .perVolume(amount, perMl):
            let perMlMg = amount / perMl
            return perMl == 1 ? "\(fmt(perMlMg)) mg/mL" : "\(fmt(perMlMg)) mg/mL  (\(fmt(amount)) mg/\(fmt(perMl)) mL)"
        case let .perUnit(amount):
            return "\(fmt(amount)) mg \(p.form == .capsule ? "capsule" : "tablet")"
        }
    }

    @ViewBuilder private var choicesSection: some View {
        if model.valueRange != nil || (model.rule?.frequencyOptions.count ?? 0) > 1 {
            Section("Dose choices") {
                if let (range, unit) = model.valueRange {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Range \(fmt(range.min))–\(fmt(range.max)) \(unit). Choose a value.").font(.subheadline)
                        HStack {
                            ForEach([range.min, (range.min + range.max) / 2, range.max], id: \.self) { v in
                                Button(fmt(v)) { model.chosenValueText = fmt(v) }
                                    .buttonStyle(.bordered)
                                    .tint(Double(model.chosenValueText) == v ? .accentColor : .gray)
                            }
                            TextField(unit, text: $model.chosenValueText).keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing).focused($focused)
                                .accessibilityIdentifier("chosenValue")
                        }
                    }
                }
                if let options = model.rule?.frequencyOptions, options.count > 1 {
                    Picker("How often", selection: $model.frequency) {
                        Text("Choose").tag(FrequencyOption?.none)
                        ForEach(options, id: \.self) { Text($0.label).tag(Optional($0)) }
                    }
                    .pickerStyle(.inline)
                }
            }
        }
    }

    @ViewBuilder private var resultSection: some View {
        if let outcome = model.outcome {
            switch outcome {
            case let .blocked(blocks, warnings):
                Section {
                    ForEach(blocks, id: \.self) { b in
                        Label(b.message, systemImage: "xmark.octagon.fill").foregroundStyle(.red)
                    }
                    ForEach(warnings, id: \.self) { w in
                        Label(w.message, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.orange).font(.subheadline)
                    }
                } header: { Text("Cannot calculate") }
                if outcome.manualDoseAllowed {
                    Section("Manual dose (doctor-entered)") {
                        LabeledContent("mg per dose") {
                            TextField("0", text: $model.manualMgText).keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing).focused($focused)
                        }
                    }
                }
            case let .calculated(r):
                ResultCard(result: r)
                if r.isManual {
                    Section("Manual dose (doctor-entered)") {
                        LabeledContent("mg per dose") {
                            TextField("0", text: $model.manualMgText).keyboardType(.decimalPad)
                                .multilineTextAlignment(.trailing).focused($focused)
                        }
                    }
                }
                warningsSection(r)
                confirmSection(r)
            }
        } else if model.drug != nil || model.patient != nil {
            Section {
                Text(missingHint).foregroundStyle(.secondary)
            }
        }
    }

    private var missingHint: String {
        if model.patient == nil { return "Enter weight and age." }
        if model.drug == nil { return "Search and choose a drug." }
        if model.rule == nil { return "Choose the indication." }
        return "Choose the product strength."
    }

    @ViewBuilder private func warningsSection(_ r: DoseResult) -> some View {
        if !r.warnings.isEmpty {
            Section {
                ForEach(r.warnings, id: \.self) { w in
                    Button { model.toggle(w.code) } label: {
                        HStack(alignment: .top) {
                            Image(systemName: model.acknowledged.contains(w.code) ? "checkmark.square.fill" : "square")
                                .foregroundStyle(model.acknowledged.contains(w.code) ? .green : .orange)
                                .font(.title3)
                            Text(w.message).foregroundStyle(.primary).font(.subheadline).multilineTextAlignment(.leading)
                        }
                    }
                    .accessibilityIdentifier("warning-\(w.code.rawValue)")
                }
            } header: {
                Text("Warnings: tap each to acknowledge")
            }
        }
    }

    @ViewBuilder private func confirmSection(_ r: DoseResult) -> some View {
        Section("Final dose") {
            LabeledContent("Amount per dose") {
                HStack {
                    TextField("", text: $model.finalQuantityText).keyboardType(.decimalPad)
                        .multilineTextAlignment(.trailing).focused($focused)
                        .accessibilityIdentifier("finalQuantity")
                    Text(unitLabel(r)).foregroundStyle(.secondary)
                }
            }
            Button {
                model.confirm()
            } label: {
                Text("Confirm dose").frame(maxWidth: .infinity).bold()
            }
            .buttonStyle(.borderedProminent)
            .disabled(!model.allWarningsAcknowledged)
            .accessibilityIdentifier("confirm")
            if let err = model.confirmError { Text(err).foregroundStyle(.red).font(.footnote) }
            if let c = model.confirmed {
                VStack(alignment: .leading, spacing: 4) {
                    Label("Confirmed: \(fmt(c.finalQuantity)) \(unitLabel(r)) = \(fmt(c.finalMgPerDose)) mg per dose, \(r.frequencyLabel)", systemImage: "checkmark.seal.fill")
                        .foregroundStyle(.green).bold()
                    Text("Calculated \(fmt(r.quantity.amount)) \(unitLabel(r)) (\(fmt(r.deliveredMgPerDose)) mg). \(c.editedByDoctor ? "Edited by doctor." : "Not edited.")")
                        .font(.footnote)
                    if c.finalExceedsCap { Text("Final dose is above the \(fmt(r.ceilingMgPerDose)) mg cap (doctor override).").font(.footnote).bold().foregroundStyle(.red) }
                    if c.finalExceedsRuleMaximum, let max = r.ruleMaximumMgPerDose { Text("Final dose is above the rule's maximum of \(fmt(max)) mg (doctor override).").font(.footnote).foregroundStyle(.orange) }
                    Text("Adding to a prescription arrives in Milestone 5.").font(.caption).foregroundStyle(.secondary)
                }
            }
        }
    }

    private func unitLabel(_ r: DoseResult) -> String {
        if case .volume = r.quantity { return "mL" }
        return "tablet(s)"
    }
}

// MARK: - Components

struct UnverifiedBanner: View {
    var body: some View {
        VStack(spacing: 4) {
            Text("NOT VERIFIED BY A PHYSICIAN").font(.headline.bold())
            Text("Dose data is draft. Not for patient care.").font(.caption)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: .infinity)
        .padding(.vertical, 12)
        .background(.red)
        .accessibilityIdentifier("unverifiedBanner")
    }
}

struct Tag: View {
    let text: String
    let color: Color
    var body: some View {
        Text(text).font(.caption2.bold()).padding(.horizontal, 6).padding(.vertical, 2)
            .background(color.opacity(0.15)).foregroundStyle(color).clipShape(Capsule())
    }
}

struct ResultCard: View {
    let result: DoseResult

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                if result.isManual { Tag(text: "DOCTOR-ENTERED DOSE", color: .purple) }
                Text(amountText).font(.system(size: 44, weight: .bold)).accessibilityIdentifier("resultAmount")
                Text("per dose · \(result.frequencyLabel)").font(.headline)
                Text("\(fmt(result.deliveredMgPerDose)) mg \(result.strengthBasis) per dose").font(.title3)
            }
            .padding(.vertical, 4)
            LabeledContent("Per day", value: "\(fmt(result.deliveredMgPerDay)) mg (\(result.dosesPerDay) doses)")
            LabeledContent("Interval", value: intervalText)
            if let d = result.durationDays { LabeledContent("Duration", value: d.min == d.max ? "\(fmt(d.min)) days" : "\(fmt(d.min))–\(fmt(d.max)) days") }
            if let clav = result.deliveredClavulanateMgPerDay, let limit = result.clavulanateLimitMgPerDay {
                LabeledContent("Clavulanic acid", value: "\(fmt(clav)) of max \(fmt(limit)) mg/day")
            }
            LabeledContent("Product", value: result.productLabel)
            DisclosureGroup("Formula") {
                ForEach(Array(result.formula.enumerated()), id: \.offset) { _, line in
                    Text(line).font(.caption.monospaced())
                }
            }
            VStack(alignment: .leading, spacing: 2) {
                Text("Reference").font(.caption.bold())
                Text(result.reference.name).font(.caption)
                if let s = result.reference.section { Text(s).font(.caption2).foregroundStyle(.secondary) }
                if let u = result.reference.url, let url = URL(string: u) { Link(u, destination: url).font(.caption2) }
            }
        } header: {
            Text("Dose")
        }
    }

    private var amountText: String {
        switch result.quantity {
        case let .volume(_, ml, _): "\(fmt(ml)) mL"
        case let .units(_, count, _): "\(fmt(count)) \(count == 1 ? "tablet" : "tablets")"
        }
    }

    private var intervalText: String {
        let i = result.intervalHours
        return i.min == i.max ? "every \(fmt(i.min)) h" : "every \(fmt(i.min))–\(fmt(i.max)) h"
    }
}
