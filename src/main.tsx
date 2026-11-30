import { createRoot } from 'react-dom/client'
import App from './App'
import './index.css'
import { registerPwaServiceWorker } from './utils/pwa'

registerPwaServiceWorker()
createRoot(document.getElementById('root')!).render(<App />)
