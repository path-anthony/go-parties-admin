import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { installNumberWheelGuard } from './lib/numberWheel'

// Block BUG-ITEM: number fields ignore the mouse wheel.
installNumberWheelGuard()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
