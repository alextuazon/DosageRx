# DosageRx

Pediatric and family medicine dose calculator and e-prescription app for iPhone (SwiftUI).
A tool for a licensed physician. It never suggests a drug; it only calculates the dose of the drug the doctor chose.

**Status: Milestone 1 (data and schema). All drug data is UNVERIFIED seed data. Not for patient care.**

## Layout

| Path | What |
|---|---|
| `data/drugs.json` | Versioned drug data: drugs, products, rounding profiles, dose rules. Every item ships `verified: false`; every missing or conflicting value has a `TODO(field)` note. |
| `data/sources/` | Source documents (PNF 8th ed. EML, research notes, the user-supplied rounding table). Kept on the developer's Mac only, not published in this repository. |
| `Packages/DoseEngine/` | Pure Swift package: data models, validation, (Milestone 2) dose engine. No UI. |
| `DosageRx/` | iPhone app (SwiftUI). |
| `project.yml` | XcodeGen spec. Run `xcodegen generate` after adding files. |

## Run

Tests (Mac, no simulator):

```bash
cd Packages/DoseEngine && swift test
```

App (simulator):

```bash
xcodegen generate
xcodebuild -project DosageRx.xcodeproj -scheme DosageRx -destination 'platform=iOS Simulator,name=iPhone 15 Pro Max' -derivedDataPath build CODE_SIGNING_ALLOWED=NO build
```

Or open `DosageRx.xcodeproj` in Xcode and press Run.

## Data sources

- Product strengths: Philippine National Formulary (PNF) Essential Medicines List, 8th ed., as of 2022-11-02. The PNF has no doses.
- Dose rules: 2021 PH pediatric CAP guideline (PAPP/PIDSP) for pneumonia; other values from research notes, marked `TODO: confirm vs BNFc`.
- Non-PNF products are marked `in_pnf: false` and need PH FDA registration checks.
