import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// Fonts are bundled with the app (no network): Figtree for the interface, Newsreader for headlines.
import '@fontsource-variable/figtree'
import '@fontsource/newsreader/500.css'
import './styles.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
