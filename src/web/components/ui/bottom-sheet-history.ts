/**
 * Coordinates the browser-history guard shared by every BottomSheet.
 *
 * Each open sheet used to push its own history entry and call
 * history.back() from its effect cleanup. When two sheets swap in the same
 * commit (close the action sheet, open the edit sheet), the closing sheet's
 * cleanup ran `history.back()` and the opening sheet then pushed its own
 * entry; the queued traversal popped the *new* entry and fired popstate,
 * which closed the sheet that had just opened.
 *
 * This manager owns one shared guard entry for the whole stack:
 * - the first acquire pushes it, later acquires reuse it;
 * - a release that empties the stack defers `history.back()` to a microtask,
 *   so an acquire in the same commit (a sheet swap) cancels it and reuses
 *   the entry instead of being popped by it;
 * - a user Back press closes only the top sheet, then re-pushes the guard
 *   while other sheets remain open;
 * - the popstate caused by our own programmatic `history.back()` is ignored.
 */

export interface BottomSheetHistoryHost {
  pushState(state: unknown): void
  back(): void
  getState(): unknown
  onPopState(listener: () => void): () => void
  queueMicrotask(task: () => void): void
}

export interface BottomSheetHistoryHandle {
  release: () => void
}

export interface BottomSheetHistoryManager {
  acquire: (onClose: () => void) => BottomSheetHistoryHandle
}

const MARKER_KEY = '__orcaBottomSheet'

function markerId(state: unknown): number | null {
  if (typeof state !== 'object' || state === null) return null
  const record = state as Record<string, unknown>
  if (record[MARKER_KEY] !== true) return null
  return typeof record.id === 'number' ? record.id : -1
}

export function createBottomSheetHistoryManager(
  host: BottomSheetHistoryHost,
): BottomSheetHistoryManager {
  const stack: Array<{ onClose: () => void }> = []
  let nextGuardId = 1
  let pushedGuardId: number | null = null
  let pendingBackGeneration: number | null = null
  let generation = 0
  let expectingProgrammaticPopstate = false
  let removePopStateListener: (() => void) | null = null

  function ensurePopStateListener() {
    if (removePopStateListener) return
    removePopStateListener = host.onPopState(handlePopState)
  }

  function detachListenerIfIdle() {
    if (
      stack.length === 0 &&
      pushedGuardId === null &&
      !expectingProgrammaticPopstate &&
      removePopStateListener
    ) {
      removePopStateListener()
      removePopStateListener = null
    }
  }

  function pushGuard() {
    const id = nextGuardId++
    host.pushState({ [MARKER_KEY]: true, id })
    pushedGuardId = id
  }

  function handlePopState() {
    if (expectingProgrammaticPopstate) {
      expectingProgrammaticPopstate = false
      // We landed on an earlier entry; adopt its guard id if it is one of ours.
      const landedGuardId = markerId(host.getState())
      if (landedGuardId !== null) pushedGuardId = landedGuardId
      detachListenerIfIdle()
      return
    }
    if (pushedGuardId === null) return
    // The user pressed Back: the guard entry is consumed, close only the top.
    pushedGuardId = null
    const top = stack.pop()
    if (!top) {
      detachListenerIfIdle()
      return
    }
    if (stack.length > 0) pushGuard()
    top.onClose()
    detachListenerIfIdle()
  }

  function acquire(onClose: () => void): BottomSheetHistoryHandle {
    ensurePopStateListener()
    const entry = { onClose }
    stack.push(entry)
    if (pendingBackGeneration !== null) {
      // A closing sheet scheduled history.back(), but a new sheet opened in
      // the same commit (sheet swap). Cancel the deferred back and reuse
      // the guard entry instead of letting it pop this sheet.
      pendingBackGeneration = null
      generation++
    } else if (pushedGuardId === null) {
      pushGuard()
    }

    let released = false
    return {
      release() {
        if (released) return
        released = true
        const index = stack.indexOf(entry)
        if (index === -1) return // already closed by a user Back press
        stack.splice(index, 1)
        if (stack.length === 0 && pushedGuardId !== null) {
          const scheduledGeneration = ++generation
          pendingBackGeneration = scheduledGeneration
          host.queueMicrotask(() => {
            if (pendingBackGeneration !== scheduledGeneration) return
            pendingBackGeneration = null
            if (stack.length !== 0 || pushedGuardId === null) return
            if (markerId(host.getState()) !== pushedGuardId) {
              // Another entry was pushed above the guard (e.g. navigation):
              // abandon the guard instead of popping someone else's entry.
              pushedGuardId = null
              detachListenerIfIdle()
              return
            }
            pushedGuardId = null
            expectingProgrammaticPopstate = true
            host.back()
            detachListenerIfIdle()
          })
        }
        detachListenerIfIdle()
      },
    }
  }

  return { acquire }
}

let sharedManager: BottomSheetHistoryManager | null = null

function browserHost(): BottomSheetHistoryHost {
  return {
    pushState: (state) => window.history.pushState(state, ''),
    back: () => window.history.back(),
    getState: () => window.history.state,
    onPopState: (listener) => {
      window.addEventListener('popstate', listener)
      return () => window.removeEventListener('popstate', listener)
    },
    queueMicrotask: (task) => queueMicrotask(task),
  }
}

/** Lazily created singleton bound to the real browser history. */
export function getSharedBottomSheetHistoryManager(): BottomSheetHistoryManager | null {
  if (typeof window === 'undefined' || !window.history?.pushState) return null
  sharedManager ??= createBottomSheetHistoryManager(browserHost())
  return sharedManager
}
