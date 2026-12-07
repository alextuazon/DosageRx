import SwiftUI
import DoseEngine

@main
struct DosageRxApp: App {
    /// Drug data is loaded and validated once. If it fails, the app refuses to calculate.
    private let loaded: Result<DrugDataFile, Error> = Result {
        guard let url = Bundle.main.url(forResource: "drugs", withExtension: "json") else {
            throw DrugDataLoadError.decoding("drugs.json is missing from the app bundle")
        }
        return try DrugDataFile.load(from: Data(contentsOf: url))
    }

    var body: some Scene {
        WindowGroup {
            switch loaded {
            case let .success(data):
                CalculatorView(model: CalculatorModel(data: data))
            case let .failure(error):
                DataErrorView(error: error)
            }
        }
    }
}

struct DataErrorView: View {
    let error: Error
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                Text("Drug data failed to load").font(.title.bold()).foregroundStyle(.red)
                Text("The app will not calculate doses until the data file is fixed.")
                Text(String(describing: error)).font(.caption.monospaced())
            }
            .padding()
        }
    }
}
