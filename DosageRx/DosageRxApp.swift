import SwiftUI
import DoseEngine

@main
struct DosageRxApp: App {
    var body: some Scene {
        WindowGroup { ContentView() }
    }
}

/// Milestone 1 placeholder: proves the bundled drug data loads and validates.
/// The calculator UI arrives in Milestone 3.
struct ContentView: View {
    private let result: Result<DrugDataFile, Error> = Result {
        guard let url = Bundle.main.url(forResource: "drugs", withExtension: "json") else {
            throw DrugDataLoadError.decoding("drugs.json is missing from the app bundle")
        }
        return try DrugDataFile.load(from: Data(contentsOf: url))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Text("NOT VERIFIED BY A PHYSICIAN")
                .font(.headline.bold())
                .foregroundStyle(.white)
                .frame(maxWidth: .infinity)
                .padding()
                .background(.red)
            Text("DosageRx").font(.largeTitle.bold())
            switch result {
            case let .success(data):
                Text("Drug data v\(data.dataVersion)")
                Text("\(data.drugs.count) drugs · \(data.products.count) products · \(data.rules.count) dose rules")
                    .foregroundStyle(.secondary)
                Text("No calculator yet (Milestone 1).").foregroundStyle(.secondary)
            case let .failure(error):
                Text("Drug data failed to load. The app will not calculate doses.")
                    .foregroundStyle(.red).bold()
                Text(String(describing: error)).font(.caption.monospaced())
            }
            Spacer()
        }
        .padding()
    }
}
