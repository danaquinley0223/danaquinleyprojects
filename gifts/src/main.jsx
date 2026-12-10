import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { GiftDataProvider } from './GiftData.jsx'
import App from './App.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <GiftDataProvider>
      <App />
    </GiftDataProvider>
  </StrictMode>,
)
