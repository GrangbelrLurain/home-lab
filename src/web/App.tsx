import * as React from 'react'
import { BrowserRouter } from 'react-router'
import { FontScaleProvider } from './components/layout/FontScaleProvider'
import { TimeFormatProvider } from './components/layout/TimeFormatProvider'
import { registerServiceWorker } from './lib/offline-cache'
import { WebRoutes } from './routes'
import './web.css'

export default function WebApp() {
  React.useEffect(() => {
    void registerServiceWorker()
  }, [])

  return (
    <FontScaleProvider>
      <TimeFormatProvider>
        <BrowserRouter>
          <WebRoutes />
        </BrowserRouter>
      </TimeFormatProvider>
    </FontScaleProvider>
  )
}
