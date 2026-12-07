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
- `src/ui/`: the calculator screen and animated visuals (`motion/react`).
- Drug data: `../data/drugs.json`. If it fails to load or validate, the calculator does not run.
