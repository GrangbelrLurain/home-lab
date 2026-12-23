import * as React from 'react'

type Handler = (() => void) | null

let activeHandler: Handler = null
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) {
    listener()
  }
}

export function useRegisterDirectAdd(handler: Handler) {
  const handlerRef = React.useRef<Handler>(handler)
  handlerRef.current = handler

  const hasHandler = handler !== null

  React.useEffect(() => {
    if (!hasHandler) {
      activeHandler = null
      emitChange()
      return
    }
    const wrapper = () => {
      handlerRef.current?.()
    }
    activeHandler = wrapper
    emitChange()
    return () => {
      if (activeHandler === wrapper) {
        activeHandler = null
        emitChange()
      }
    }
  }, [hasHandler])
}

export function useDirectAddTrigger(): (() => void) | null {
  const subscribe = React.useCallback((listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])

  const getSnapshot = React.useCallback(() => activeHandler, [])

  return React.useSyncExternalStore(subscribe, getSnapshot, () => null)
}
