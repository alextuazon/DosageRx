// swift-tools-version: 6.0
// DoseEngine: pure dose logic and drug-data models. No UI, no storage.
// Tests run on the Mac with `swift test` (no simulator needed).
import PackageDescription

let package = Package(
    name: "DoseEngine",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [
        .library(name: "DoseEngine", targets: ["DoseEngine"]),
    ],
    targets: [
        .target(name: "DoseEngine"),
        .testTarget(name: "DoseEngineTests", dependencies: ["DoseEngine"]),
    ]
)
