import { MotionConfig } from 'motion/react'
import raw from '../../data/drugs.json'
import { DrugDataLoadError, loadDrugData, type DrugDataFile } from './engine'
import { Calculator } from './ui/Calculator'

// Load and check the drug data once. If it fails, the calculator does not run at all.
function load(): { ok: true; data: DrugDataFile } | { ok: false; issues: string[] } {
  try {
    return { ok: true, data: loadDrugData(raw) }
  } catch (e) {
    return { ok: false, issues: e instanceof DrugDataLoadError ? e.issues : [String(e)] }
  }
}
const loaded = load()

export default function App() {
  return (
    // reducedMotion="user": with Reduce Motion on, movement is dropped and fades are kept.
    <MotionConfig reducedMotion="user">
      <div className="backdrop" aria-hidden />
      {loaded.ok ? <Calculator data={loaded.data} /> : <DataFailure issues={loaded.issues} />}
    </MotionConfig>
  )
}

function DataFailure({ issues }: { issues: string[] }) {
  return (
    <div className="app">
      <section className="card failure" role="alert">
        <h1>Drug data could not be loaded</h1>
        <p>The calculator is switched off until the data file is fixed. No dose is shown.</p>
        <ul>
          {issues.slice(0, 20).map((m) => <li key={m}>{m}</li>)}
          {issues.length > 20 && <li>…and {issues.length - 20} more</li>}
        </ul>
      </section>
    </div>
  )
}
