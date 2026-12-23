import * as React from 'react'
import {
  DEFAULT_TIME_FORMAT,
  resolveTimeFormat,
  TIME_FORMAT_STORAGE_KEY,
  type TimeFormat,
} from '../../../core/lib/time-format'

interface TimeFormatContextValue {
  timeFormat: TimeFormat
  setTimeFormat: (format: TimeFormat) => void
}

const TimeFormatContext = React.createContext<TimeFormatContextValue | null>(null)

function readInitialFormat(): TimeFormat {
  if (typeof window === 'undefined') return DEFAULT_TIME_FORMAT
  return resolveTimeFormat(window.localStorage.getItem(TIME_FORMAT_STORAGE_KEY))
}

export function TimeFormatProvider({ children }: { children: React.ReactNode }) {
  const [timeFormat, setTimeFormatState] = React.useState<TimeFormat>(readInitialFormat)

  React.useEffect(() => {
    window.localStorage.setItem(TIME_FORMAT_STORAGE_KEY, timeFormat)
  }, [timeFormat])

  const setTimeFormat = React.useCallback((format: TimeFormat) => {
    setTimeFormatState(format)
  }, [])

  const value = React.useMemo(() => ({ timeFormat, setTimeFormat }), [timeFormat, setTimeFormat])

  return <TimeFormatContext.Provider value={value}>{children}</TimeFormatContext.Provider>
}

export function useTimeFormat() {
  const ctx = React.useContext(TimeFormatContext)
  if (!ctx) {
    throw new Error('useTimeFormat must be used inside TimeFormatProvider')
  }
  return ctx
}
