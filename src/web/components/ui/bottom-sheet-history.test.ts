import { describe, expect, it, vi } from 'vitest'
import {
  createBottomSheetHistoryManager,
  type BottomSheetHistoryHost,
} from './bottom-sheet-history'

/** In-memory browser history: back() moves the index and queues a popstate
 * that the test delivers explicitly, mirroring the browser's async traversal. */
class FakeHistoryHost implements BottomSheetHistoryHost {
  entries: unknown[] = [null]
  index = 0
  pushCalls = 0
  backCalls = 0
  private listeners = new Set<() => void>()
  private microtasks: Array<() => void> = []
  private popstatePending = false

  queueMicrotask(task: () => void) {
    this.microtasks.push(task)
  }

  flushMicrotasks() {
    while (this.microtasks.length > 0) {
      const task = this.microtasks.shift()!
      task()
    }
  }

  pushState(state: unknown) {
    this.pushCalls++
    this.entries = this.entries.slice(0, this.index + 1)
    this.entries.push(state)
    this.index++
  }

  back() {
    this.backCalls++
    if (this.index > 0) {
      this.index--
      this.popstatePending = true
    }
  }

  deliverPopstate() {
    if (!this.popstatePending) return
    this.popstatePending = false
    for (const listener of [...this.listeners]) listener()
  }

  simulateUserBack() {
    this.back()
    this.deliverPopstate()
  }

  getState() {
    return this.entries[this.index]
  }

  onPopState(listener: () => void) {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get listenerCount() {
    return this.listeners.size
  }
}

function setup() {
  const host = new FakeHistoryHost()
  const manager = createBottomSheetHistoryManager(host)
  return { host, manager }
}

describe('bottom sheet history manager', () => {
  it('removes the guard entry on a normal close and ignores its popstate', () => {
    const { host, manager } = setup()
    const onClose = vi.fn()
    const handle = manager.acquire(onClose)
    expect(host.pushCalls).toBe(1)
    expect(host.index).toBe(1)

    handle.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(1)

    host.deliverPopstate()
    expect(onClose).not.toHaveBeenCalled()
    expect(host.index).toBe(0)
    expect(host.listenerCount).toBe(0)
  })

  it('keeps the sheet opened in the same commit as a close (sheet swap regression)', () => {
    const { host, manager } = setup()
    const actionClose = vi.fn()
    const editClose = vi.fn()

    // Action sheet opens, user taps "edit": action releases and edit
    // acquires in the same commit, before any microtask runs.
    const action = manager.acquire(actionClose)
    action.release()
    const edit = manager.acquire(editClose)

    host.flushMicrotasks()
    expect(editClose).not.toHaveBeenCalled()
    expect(host.backCalls).toBe(0)
    expect(host.pushCalls).toBe(1) // guard entry reused, not duplicated
    expect(host.index).toBe(1)

    // The swapped-in sheet later closes normally.
    edit.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(1)
    host.deliverPopstate()
    expect(editClose).not.toHaveBeenCalled()
    expect(host.index).toBe(0)
    expect(host.listenerCount).toBe(0)
  })

  it('closes the top sheet on a user Back press and release becomes a no-op', () => {
    const { host, manager } = setup()
    const onClose = vi.fn()
    const handle = manager.acquire(onClose)

    host.simulateUserBack()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(host.listenerCount).toBe(0)

    handle.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(1) // only the simulated user navigation
  })

  it('closes nested sheets one at a time on repeated Back presses', () => {
    const { host, manager } = setup()
    const outerClose = vi.fn()
    const innerClose = vi.fn()
    const outer = manager.acquire(outerClose)
    const inner = manager.acquire(innerClose)
    expect(host.pushCalls).toBe(1)

    host.simulateUserBack()
    expect(innerClose).toHaveBeenCalledTimes(1)
    expect(outerClose).not.toHaveBeenCalled()
    expect(host.pushCalls).toBe(2) // re-guarded for the remaining sheet

    host.simulateUserBack()
    expect(outerClose).toHaveBeenCalledTimes(1)

    inner.release()
    outer.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(2)
  })

  it('abandons the guard instead of popping an entry pushed above it', () => {
    const { host, manager } = setup()
    const handle = manager.acquire(vi.fn())
    handle.release()
    // Navigation pushes a new entry above the guard before the deferred
    // back runs; popping it would undo that navigation.
    host.pushState({ pathname: '/next' })
    host.flushMicrotasks()
    expect(host.backCalls).toBe(0)
    expect(host.index).toBe(2)
    expect(host.listenerCount).toBe(0)
  })

  it('does not close a sheet opened between the programmatic back and its popstate', () => {
    const { host, manager } = setup()
    const firstClose = vi.fn()
    const secondClose = vi.fn()

    const first = manager.acquire(firstClose)
    first.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(1)

    // New sheet opens after back() was requested but before popstate arrives.
    const second = manager.acquire(secondClose)
    expect(host.pushCalls).toBe(2)
    host.deliverPopstate()
    expect(secondClose).not.toHaveBeenCalled()

    second.release()
    host.flushMicrotasks()
    expect(host.backCalls).toBe(2)
    host.deliverPopstate()
    expect(secondClose).not.toHaveBeenCalled()
    expect(host.listenerCount).toBe(0)
  })
})
