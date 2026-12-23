import * as React from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { getSharedBottomSheetHistoryManager } from './bottom-sheet-history'

export interface BottomSheetProps {
  open: boolean
  onClose: () => void
  title: string
  children: React.ReactNode
  /** Rendered below the scroll area so primary actions stay visible on tall sheets. */
  footer?: React.ReactNode
}

export function BottomSheet({ open, onClose, title, children, footer }: BottomSheetProps) {
  const touchStartYRef = React.useRef<number | null>(null)
  const onCloseRef = React.useRef(onClose)
  onCloseRef.current = onClose

  React.useEffect(() => {
    if (!open) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKeyDown)

    // The history guard is owned by the shared manager so that swapping
    // sheets in one commit (close sheet A, open sheet B) cannot pop B's
    // history entry and immediately close it. See bottom-sheet-history.ts.
    const historyHandle = getSharedBottomSheetHistoryManager()?.acquire(() =>
      onCloseRef.current(),
    )

    return () => {
      window.removeEventListener('keydown', onKeyDown)
      historyHandle?.release()
    }
  }, [open])

  if (!open) return null

  function handleTouchStart(e: React.TouchEvent) {
    touchStartYRef.current = e.touches[0]?.clientY ?? null
  }

  function handleTouchEnd(e: React.TouchEvent) {
    if (touchStartYRef.current == null) return
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current
    if (endY - touchStartYRef.current > 70) {
      onClose()
    }
    touchStartYRef.current = null
  }

  // Portal into body so ancestor spacing (e.g. space-y-section-gap margins
  // on the page container) cannot offset the fixed backdrop, and so fixed
  // positioning is not clipped by ancestor transforms/filters.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-[1px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="w-full max-w-lg rounded-t-sheet border-t-stroke border-line bg-surface shadow-sheet sm:rounded-container sm:border-stroke max-h-[88dvh] flex flex-col">
        <div
          className="flex flex-col items-center pt-2.5 pb-2 px-section-x border-b-stroke border-line shrink-0 touch-pan-y"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div className="mb-2 h-1.5 w-10 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
          <div className="flex w-full items-center justify-between gap-inline">
            <h2 className="text-lg font-extrabold text-text">{title}</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="닫기"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-section-x pt-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t-stroke border-line px-section-x pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
