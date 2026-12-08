# DosageRx (web)

Pediatric dose calculator for a licensed physician, as an installable web app (PWA).
Patient data stays on the device. Drug data is draft (`verified=false`) and the app says so.

## Run

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN, for a phone on the same Wi-Fi)
npm test           # engine + screen-state tests (Vitest)
npm run build      # production build with service worker, in dist/
npm run preview    # serve dist/ to check install and offline
```

## Layout

- `src/engine/`: dose engine, a port of the Swift `Packages/DoseEngine` (tests ported 1:1).
- `src/screen/state.ts`: screen state as pure functions; confirmation is tied to the outcome it was made for.
- `src/ui/`: screens. `Wizard.tsx` holds the one-question-per-screen flow (doctor setup, Home, patient and medicine questions, prescription review); animated with `motion/react`.
- Drug data: `../data/drugs.json`. If it fails to load or validate, the calculator does not run.

## Patient data (M4)

- Stored only on the device, in IndexedDB, encrypted with AES-GCM (WebCrypto). The key is wrapped by
  the passcode (PBKDF2-SHA256, 600k iterations) and optionally by a Face ID passkey (WebAuthn PRF).
- No passcode recovery. Backups are encrypted files made from Profile, Backup.
- On iPhone, set up from the Home Screen app: Safari and the Home Screen app keep separate storage.

## Deploy

`.github/workflows/pages.yml` tests, builds and publishes `web/dist` to GitHub Pages on push to `main`.
Every Pages site under one `username.github.io` shares one origin (and so one IndexedDB): use an account
or organisation that hosts nothing else, or a custom domain. Moving to another address later leaves the
data and the Face ID passkey behind on the old one.

## Prescriptions (M5)

- Confirm a dose for a **saved patient**, then "Add to prescription". The dose must use the patient's latest saved weight and their age today; otherwise adding is blocked.
- An over-maximum, manual or edited dose needs a written reason (kept with the record, not printed).
- Rx tab: drafts (days, total to dispense, note; directions are generated from the dose and cannot be rewritten), finalize, issued list, void.
- Dangerous drugs (RA 9165) are refused when adding, at finalize, and by the record schema.
- Antibiotics/anti-infectives/antivirals: a prescription that has one is valid 1 week counted inclusive of the issue day (COVID-era FDA rule, status unconfirmed; applied as the cautious choice). The same rule's "one anti-infective per prescription" is no longer applied (user decision, 2026-12-08).
- Finalize and void write the record and a hash-chained log entry in one IndexedDB transaction. The log is tamper-evident, not tamper-proof: someone with the passcode could rebuild it. The short log hash printed on each prescription anchors paper copies.
- Backups include drafts, prescriptions, voids and the log; restoring an older backup asks for typed confirmation.

## Photo, PDF, QR (M6)

- "Save photo" (the main button) draws the prescription as a PNG on the phone (`src/rx/rxImage.ts`, canvas at 3x A5, about 1259 x 1786 px) and opens the share sheet, where iOS offers "Save Image" to Photos; falls back to a download. File name `Rx-<serial>.png`. The photo and the PDF use one layout (`src/rx/rxLayout.ts`, `drawRx` on a drawing surface), so they always match.
- "Share PDF" builds an A5 PDF on the phone (pdf-lib, lazy-loaded, precached) and opens the share sheet; falls back to a download. File name `Rx-<serial>.pdf`, no patient name in metadata.
- There is no Print button (2026-12-08: nobody prints). The browser's own print still uses the print-only styles.
- QR is text only: Rx number, verification code, issue date, validity, clinic number, log hash. No URL, no patient data.
- DRAFT watermark while any value it used is not physician-verified; VOID replaces it once voided.

## Reference data review (M7)

- Profile → Reference data: each drug, rule, product, rounding profile and the weight check, with its source, open TODOs and every value.
- Verify one item at a time (no "verify all"); override a number with a source and reason. Each action asks for the passcode again (used instead of a separate doctor PIN).
- Stored in the vault as an overlay over the bundled `drugs.json`, included in backups. Changes that fail the data check are refused when saved.
- A verification stores the values hash: any later change to the values un-verifies the item. Issued prescriptions stay frozen and record any overridden values they used.
- Known limitation: an override keeps replacing a value even if a new bundled data version changes it.

## End-to-end tests, export and erase (M8)

- `npm run e2e` builds the app, serves it on port 5299 and runs Playwright in WebKit (closest to iPhone Safari) and the installed Google Chrome. Each test starts with empty storage; the dev server's data is never touched. First time: `npx playwright install webkit`.
- `e2e/full-flow.spec.ts`: first launch → doctor setup and signature → new patient through the wizard → paracetamol and amoxicillin on one prescription → finalize → PDF download (A5, title, nothing drawn off the page) → void → encrypted backup → erase (no data left in browser storage) → new passcode → restore with the backup's passcode → same log, intact.
- `e2e/guards.spec.ts`: all of a patient's medicines, antibiotics included, go on one prescription and the same drug twice is refused; a retyped weight is saved for today and printed on the prescription; a tampered log shows the broken-log banner and finalize is refused; patient record PDF.
- Patient sheet → "Export record (PDF)": the child's details, consent, weight history and prescriptions, for the parent or guardian (RA 10173 right of access). File name `Patient-record-<date>.pdf`, no name in the file name or properties.
- Deleting a patient keeps their issued prescriptions (medical record); the profile, weights and drafts go.
- Erase removes the whole database. The Face ID passkey stays in iCloud Keychain (Passwords app); a web page cannot delete it.
- `e2e/my-medicine.spec.ts`: the doctor adds their own medicine from the medicine search, it calculates and goes on a prescription, a dangerous drug name is refused, and removing it in Settings leaves the issued prescription alone. `full-flow` also saves the photo and checks its size.
- Not covered by these tests: the iOS share sheet, printing, Face ID, and how long iOS keeps the storage.

## Simpler flow (redesign, 2026-12-08)

- One question per screen, few buttons. Home has one big "New prescription" button, the unfinished drafts, and links to Patients, Issued prescriptions and Settings.
- First launch: passcode, then the doctor's name, licence numbers, clinic and signature, one screen each ("Do this later" is allowed; finalizing asks for them).
- New prescription: pick a saved patient or add one (name, birth date, sex, address, consent), then today's weight, then the medicine: search, reason (if more than one), bottle or tablet (skipped if only one), dose, days. Then "Add another medicine" or "Done: see the prescription".
- The dose screen shows only "Give X mL every N hours" with the mg and weight under it. "Change dose" opens the mg/kg value. Source references and warning lists are gone from this flow. If the engine limits a dose to the maximum, one plain line says so.
- Ranged doses start at a placeholder value picked inside the source range (`default_value`, `default_duration_days` in `drugs.json`, each with a TODO). These will be replaced with the teacher's / Doc Yee's values. The data check fails if a default is outside its range or a ranged dose has none.
- No reason is needed when the doctor changes a dose.
- One patient, one prescription: every medicine added goes on the patient's open draft, antibiotics included, so one PDF holds them all (a long list continues on a second page). The same drug cannot go on twice. If the draft has an antibiotic, the whole prescription is valid 1 week.
- The PDF stays marked DRAFT until the reference values are verified (Settings → Reference data).
- A medicine that is half-way through its questions is not saved. Each medicine is saved as a draft when it is added.
- Prescription records are hashed as stored. Reading a record must not add or drop fields (no zod `.default()` in `RxSchema`), or older prescriptions would look changed.
- Home: the date small, a greeting as the title ("Good morning, Dr. <name>"; morning 5–12, afternoon 12–18, evening otherwise; `src/ui/greeting.ts`), a large "New prescription" card with a small bottle-and-syringe picture, the latest draft and issued prescription with medicine counts, and shortcuts to all drafts or the issued history. On phones the header stays in place and longer records scroll inside the screen or sheet.
- Prescription layout (PDF and screen): label-and-line patient fields (Name | Date, Address | Age, Sex, Weight), a large Rx mark with the medicines numbered beside it, each with "Sig:" and "Dispense:" lines, and a light diagonal watermark of patient, date and Rx number.

## Look and motion (2026-12-08)

- Colour: one forest-green accent (`#1f4d3b`) on neutral greys (`#fafafa` page, white cards, `#f4f4f5` fields). Tokens are at the top of `src/styles.css`. Icons and `theme_color` use the same green.
- Type: Figtree for the interface, Newsreader for questions, the date and the dose. Both are bundled with `@fontsource` and precached, so they work offline. Weights stay at 400–600.
- Icons: `lucide-react`, 18 px, stroke 1.5 (`IC` in `src/ui/common.tsx`).
- Design and test new motion for taps on iPhone Safari and Android Chrome first. Validate both system motion preferences. Hover and desktop-only effects have lower priority.
- Dose screen: the amount and the oral syringe (1, 3, 5 or 10 mL) update together. No syringe above 10 mL.
- The prescription wizard shows Patient, Medicine, and Review. A check draws when a stage is completed, a medicine is saved, or a prescription is issued. With Reduce Motion on, checks appear immediately. The tick scale is used in doctor setup.

## The doctor's own medicines (2026-12-08)

- "Add your own medicine" under the medicine search, or Settings → Your medicines. The doctor types every value: generic name, brands, antibiotic or not, liquid/tablet/capsule and strength, the dose as mg/kg per dose, mg/kg per day or a fixed mg dose (the same for every weight, for medicines not dosed by weight; stored as one `fixed_age_band` covering all ages), how often (4, 6, 8, 12 h or daily), and optional most per dose, most per day and usual days. Nothing is pre-filled.
- Saved as a normal drug, product and dose rule (`src/store/customMedicine.ts`) in the overlay, encrypted in the vault and in backups. They pass the same data check, are marked verified by the doctor who entered them, and carry TODOs for the values not asked (renal clearance, FDA registration, age limits, missing maximums).
- A weight-based dose can switch to a fixed mg dose from an age ("Fixed dose from an age?", whole years 1–17). That saves two rules on one medicine: "Under N years" by weight (`max_age_months`) and "N years and over" fixed (`min_age_months`). When a drug's rules all have age limits that do not overlap, the wizard picks the one for the child's age and skips the "which dose" question (`ruleForAge` in `src/screen/state.ts`). No bundled drug qualifies (a unit test checks), so bundled drugs still ask.
- Dangerous drugs (RA 9165) are refused by name (`DANGEROUS` list, matched by word in the generic and brand names), and the doctor must tick "This is not a dangerous drug under RA 9165".
- Removing one changes no draft or issued prescription: each prescription line keeps its own copy of the medicine, strength and dose.
