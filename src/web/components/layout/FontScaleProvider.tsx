import * as React from 'react'
import { type FontScale, updateFontScalePreference } from '../../lib/api-client'

interface FontScaleContextValue {
  fontScale: FontScale
  setFontScale: (scale: FontScale, syncRemote?: boolean) => void
}

const STORAGE_KEY = 'family_app_font_scale'

const FontScaleContext = React.createContext<FontScaleContextValue | null>(null)

function readInitialScale(): FontScale {
  if (typeof window === 'undefined') return 'normal'
  const saved = window.localStorage.getItem(STORAGE_KEY)
  if (saved === 'large' || saved === 'xlarge' || saved === 'normal') return saved
  return 'normal'
}

export function FontScaleProvider({ children }: { children: React.ReactNode }) {
  const [fontScale, setFontScaleState] = React.useState<FontScale>(readInitialScale)

  React.useEffect(() => {
    document.documentElement.setAttribute('data-font-scale', fontScale)
    window.localStorage.setItem(STORAGE_KEY, fontScale)
  }, [fontScale])

  const setFontScale = React.useCallback((scale: FontScale, syncRemote = false) => {
    setFontScaleState(scale)
    if (syncRemote) {
      void updateFontScalePreference(scale).catch(() => undefined)
    }
  }, [])

  const value = React.useMemo(() => ({ fontScale, setFontScale }), [fontScale, setFontScale])

  return <FontScaleContext.Provider value={value}>{children}</FontScaleContext.Provider>
}

export function useFontScale() {
  const ctx = React.useContext(FontScaleContext)
  if (!ctx) {
    throw new Error('useFontScale must be used inside FontScaleProvider')
  }
  return ctx
}
