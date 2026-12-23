import * as React from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router'
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  List,
  Map as MapIcon,
  MapPin as MapPinIcon,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { formatTime } from '../../../core/lib/time-format'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { type MapPin, PinMap } from '../../components/map/PinMap'
import { SavedPlacePicker } from '../../components/saved-places/SavedPlacePicker'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { TimeField } from '../../components/ui/TimeField'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select, Textarea } from '../../components/ui/input'
import { ListRow, Section, SectionHeader } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type ItineraryItem,
  type PlaceItem,
  createItineraryItem,
  deleteItineraryItem,
  listItinerary,
  listPlaces,
  sortItineraryByTime,
  updateItineraryItem,
} from '../../lib/api-client'
import {
  formatDateWithWeekday,
  formatDayLabel,
  formatFullDateWithWeekday,
  formatLongDateWithWeekday,
} from '../../lib/format-date'
import { ExternalMapLinks } from '../../components/map/ExternalMapLinks'
import type { MapProviderType } from '../../lib/map-open'
import { savedPlaceToItineraryDraft } from '../../lib/saved-places-helpers'
import {
  buildItineraryEditPayload,
  buildItineraryPlaceReplacePayload,
  buildItineraryStartTimePayload,
  computeReorderTarget,
  computeTripDays,
  getAdjacentItineraryDay,
  getDayItineraryItems,
  getItineraryQuickMoveTarget,
  getItineraryUpdateErrorMessage,
  getUnassignedItineraryItems,
  isUnassignedItineraryItem,
  resolveActiveItineraryDay,
  resolveItinerarySwipeDirection,
  resolveUnassignedSectionMode,
  type TripDayInfo,
} from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

export function TripItineraryPage() {
  const { trip, canWrite, dataRevision } = useTripContext()
  const { timeFormat } = useTimeFormat()
  const [searchParams, setSearchParams] = useSearchParams()
  const canEdit = canWrite

  const [items, setItems] = React.useState<ItineraryItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)

  const [showAddForm, setShowAddForm] = React.useState(false)
  // Day the add sheet will create the item in; null targets the unassigned
  // section. Set when the sheet is opened (direct add → active day,
  // unassigned section "+" → null).
  const [addTargetDay, setAddTargetDay] = React.useState<number | null>(null)
  const [newTitle, setNewTitle] = React.useState('')
  const [newStartTime, setNewStartTime] = React.useState('')
  const [newPlaceName, setNewPlaceName] = React.useState('')
  const [newAddress, setNewAddress] = React.useState('')
  const [newMemo, setNewMemo] = React.useState('')
  const [newLat, setNewLat] = React.useState<number | null>(null)
  const [newLng, setNewLng] = React.useState<number | null>(null)
  const [newMapUrl, setNewMapUrl] = React.useState<string | null>(null)
  const [newMapProvider, setNewMapProvider] = React.useState<string | null>(null)
  const [submitting, setSubmitting] = React.useState(false)

  const [sortingByTime, setSortingByTime] = React.useState(false)

  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [draggedId, setDraggedId] = React.useState<string | null>(null)
  const [actionItem, setActionItem] = React.useState<ItineraryItem | null>(null)

  const [editingItem, setEditingItem] = React.useState<ItineraryItem | null>(null)
  const [editTitle, setEditTitle] = React.useState('')
  const [editStartTime, setEditStartTime] = React.useState('')
  const [editPlaceName, setEditPlaceName] = React.useState('')
  const [editMemo, setEditMemo] = React.useState('')
  const [editSaving, setEditSaving] = React.useState(false)
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editNotice, setEditNotice] = React.useState<string | null>(null)

  const [replaceItem, setReplaceItem] = React.useState<ItineraryItem | null>(null)
  const [candidatePlaces, setCandidatePlaces] = React.useState<PlaceItem[]>([])
  const [placesLoading, setPlacesLoading] = React.useState(false)
  const [placesError, setPlacesError] = React.useState<string | null>(null)
  const [placeQuery, setPlaceQuery] = React.useState('')
  const [replaceCandidate, setReplaceCandidate] = React.useState<PlaceItem | null>(null)
  const [replaceSaving, setReplaceSaving] = React.useState(false)
  const [replaceError, setReplaceError] = React.useState<string | null>(null)
  const [replaceNotice, setReplaceNotice] = React.useState<string | null>(null)

  const days = React.useMemo(
    () => computeTripDays(trip.startDate, trip.endDate),
    [trip.startDate, trip.endDate],
  )
  const dayNumbers = React.useMemo(() => days.map((d) => d.dayNumber), [days])

  const viewMode = searchParams.get('view') === 'map' ? 'map' : 'list'
  // The active day is always a trip day number now: the unassigned archive
  // is a section below the day list, not a selectable tab. Legacy
  // ?day=unassigned links fall back to the last day (see the helper).
  const activeDay = resolveActiveItineraryDay(searchParams.get('day'), dayNumbers)

  function openAddFormForDay(day: number) {
    setAddTargetDay(day)
    setShowAddForm(true)
  }

  function openAddFormForUnassigned() {
    setAddTargetDay(null)
    setShowAddForm(true)
  }

  // The floating direct-add button adds to the day currently being viewed.
  useRegisterDirectAdd(canEdit ? () => openAddFormForDay(activeDay) : null)

  const loadItems = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listItinerary(trip.id)
      setItems(rows)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '일정을 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [trip.id])

  React.useEffect(() => {
    loadItems()
  }, [loadItems, dataRevision])

  const dayItems = React.useMemo(
    () => getDayItineraryItems(items, activeDay),
    [items, activeDay],
  )

  // Unassigned items (no day, or archived by a trip date change) render in
  // the section directly below the active day's list, in creation order.
  const unassignedItems = React.useMemo(() => getUnassignedItineraryItems(items), [items])
  const unassignedCount = unassignedItems.length
  const unassignedSectionMode = resolveUnassignedSectionMode(unassignedCount)

  const activeDayLabel = formatLongDateWithWeekday(
    days.find((d) => d.dayNumber === activeDay)?.dateStr ?? '',
  )
  const addTargetDayLabel =
    addTargetDay !== null
      ? formatLongDateWithWeekday(days.find((d) => d.dayNumber === addTargetDay)?.dateStr ?? '')
      : null

  // The map follows the same day selection as the list (and the bottom
  // day chips): the selected trip day shows only that day's pins.
  // PinMap's selectedDay then re-applies the numeric filter.
  const mapPins = React.useMemo<MapPin[]>(() => {
    const sourceItems = items.filter((x) => x.dayNumber === activeDay && !x.isArchived)
    return sourceItems
      .filter((x) => x.lat != null && x.lng != null)
      .map((x) => ({
        id: x.id,
        dayNumber: x.dayNumber,
        dayDateStr: x.dayNumber
          ? (days.find((d) => d.dayNumber === x.dayNumber)?.dateStr ?? null)
          : null,
        title: x.title,
        placeName: x.placeName,
        address: x.address,
        lat: x.lat!,
        lng: x.lng!,
        mapProvider: (x.mapProvider as MapProviderType) || null,
        mapUrl: x.mapUrl,
        sortOrder: x.sortOrder,
      }))
  }, [items, days, activeDay])

  function setActiveDay(day: number) {
    const next = new URLSearchParams(searchParams)
    next.set('day', String(day))
    setSearchParams(next)
  }

  function setViewMode(mode: 'list' | 'map') {
    const next = new URLSearchParams(searchParams)
    if (mode === 'map') next.set('view', 'map')
    else next.delete('view')
    setSearchParams(next)
  }

  // Day swipe on the itinerary list area only. Touch travel is judged on
  // touchend (never preventDefault-ed), so native vertical scrolling and
  // the horizontal chip row (rendered outside this handler's element)
  // keep working; the handlers are not attached in map view, so panning
  // the map cannot change the day. BottomSheets render through a body
  // portal (see BottomSheet), outside this element in the React tree, so
  // touches on an open sheet never reach these handlers either.
  const swipeStartRef = React.useRef<{ id: number; x: number; y: number } | null>(null)
  const lastDaySwipeAtRef = React.useRef(0)

  // The day-chip bar renders through a portal into TripLayout's fixed
  // bottom stack slot, directly above the input bar. Stacking it in the
  // same container (instead of a hard-coded bottom offset) keeps it flush
  // with the input/tab bars on every device, font scale, and safe-area.
  // TripLayout always renders the slot above this page (useTripContext
  // already guarantees the layout ancestor), and layout effects run after
  // the layout's DOM is committed, so the slot is found on mount.
  const [bottomBarSlot, setBottomBarSlot] = React.useState<HTMLElement | null>(null)
  React.useLayoutEffect(() => {
    setBottomBarSlot(document.getElementById('trip-bottom-bar-slot'))
  }, [])

  function handleListTouchStart(e: React.TouchEvent) {
    const touch = e.touches.length === 1 ? e.touches[0] : undefined
    swipeStartRef.current = touch ? { id: touch.identifier, x: touch.clientX, y: touch.clientY } : null
  }

  function handleListTouchEnd(e: React.TouchEvent) {
    const start = swipeStartRef.current
    swipeStartRef.current = null
    if (!start) return
    const touch =
      Array.from(e.changedTouches).find((t) => t.identifier === start.id) ?? e.changedTouches[0]
    if (!touch) return
    const direction = resolveItinerarySwipeDirection(
      touch.clientX - start.x,
      touch.clientY - start.y,
    )
    if (!direction) return
    // Suppress the click synthesized after this swipe (it can land on
    // the row the finger started on) even at the sequence ends, where
    // the day does not change.
    lastDaySwipeAtRef.current = Date.now()
    const target = getAdjacentItineraryDay(activeDay, dayNumbers, direction)
    if (target !== null) setActiveDay(target)
  }

  function handleListClickCapture(e: React.MouseEvent) {
    if (Date.now() - lastDaySwipeAtRef.current < 400) {
      lastDaySwipeAtRef.current = 0
      e.preventDefault()
      e.stopPropagation()
    }
  }

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault()
    if (!newTitle.trim()) return
    setSubmitting(true)
    setActionError(null)
    try {
      const created = await createItineraryItem(trip.id, {
        dayNumber: addTargetDay,
        startTime: newStartTime.trim() || null,
        title: newTitle.trim(),
        placeName: newPlaceName.trim() || null,
        address: newAddress.trim() || null,
        lat: newLat,
        lng: newLng,
        mapProvider: newMapProvider,
        mapUrl: newMapUrl,
        memo: newMemo.trim() || null,
      })
      setItems((prev) => [...prev, created])
      setNewTitle('')
      setNewStartTime('')
      setNewPlaceName('')
      setNewAddress('')
      setNewMemo('')
      setNewLat(null)
      setNewLng(null)
      setNewMapUrl(null)
      setNewMapProvider(null)
      setShowAddForm(false)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '일정을 추가하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleReorder(fromIndex: number, toIndex: number) {
    const result = computeReorderTarget(dayItems, fromIndex, toIndex)
    if (!result) return
    setActionError(null)
    const { movedItem, beforeId, afterId } = result

    const reorderedIds = new Set(result.reordered.map((x) => x.id))
    const others = items.filter((x) => !reorderedIds.has(x.id))
    setItems([...others, ...result.reordered])

    try {
      const updated = await updateItineraryItem(trip.id, movedItem.id, {
        version: movedItem.version,
        beforeId,
        afterId,
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '순서 변경에 실패했습니다.')
      loadItems()
    }
  }

  async function handleMoveDay(item: ItineraryItem, targetDay: number | null) {
    setActionError(null)
    try {
      const updated = await updateItineraryItem(trip.id, item.id, {
        version: item.version,
        dayNumber: targetDay,
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setActionItem(null)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '날짜 이동에 실패했습니다.')
    }
  }

  // Quick start-time edit from the row action sheet: saves only startTime
  // and keeps the sheet open on the fresh row so further edits use the
  // bumped version.
  async function handleActionTimeChange(item: ItineraryItem, startTime: string) {
    setActionError(null)
    try {
      const updated = await updateItineraryItem(
        trip.id,
        item.id,
        buildItineraryStartTimePayload(item.version, startTime),
      )
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setActionItem(updated)
    } catch (err) {
      const { message, isConflict } = getItineraryUpdateErrorMessage(err)
      if (isConflict) {
        try {
          const latest = await listItinerary(trip.id)
          setItems(latest)
          const freshItem = latest.find((x) => x.id === item.id)
          if (freshItem) {
            setActionItem(freshItem)
            setActionError(message)
          } else {
            setActionItem(null)
            setActionError('다른 곳에서 일정이 삭제되어 목록을 새로고침했습니다.')
          }
        } catch {
          setActionError(message)
        }
      } else {
        setActionError(message)
      }
    }
  }

  async function handleSortByTime() {
    if (sortingByTime) return
    setSortingByTime(true)
    setActionError(null)
    try {
      await sortItineraryByTime(trip.id, activeDay)
      setItems(await listItinerary(trip.id))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '시간순 정렬에 실패했습니다.')
    } finally {
      setSortingByTime(false)
    }
  }

  function openEditSheet(item: ItineraryItem) {
    setActionItem(null)
    setEditingItem(item)
    setEditTitle(item.title)
    setEditStartTime(item.startTime ?? '')
    setEditPlaceName(item.placeName ?? '')
    setEditMemo(item.memo ?? '')
    setEditError(null)
    setEditNotice(null)
  }

  function closeEditSheet() {
    if (editSaving) return
    setEditingItem(null)
    setEditError(null)
    setEditNotice(null)
  }

  const loadCandidatePlaces = React.useCallback(async () => {
    setPlacesLoading(true)
    setPlacesError(null)
    try {
      setCandidatePlaces(await listPlaces(trip.id))
    } catch (err) {
      setPlacesError(err instanceof ApiError ? err.message : '장소 후보를 불러오지 못했습니다.')
    } finally {
      setPlacesLoading(false)
    }
  }, [trip.id])

  function openReplaceSheet(item: ItineraryItem) {
    setActionItem(null)
    setReplaceItem(item)
    setReplaceCandidate(null)
    setPlaceQuery('')
    setReplaceError(null)
    setReplaceNotice(null)
    void loadCandidatePlaces()
  }

  function closeReplaceSheet() {
    if (replaceSaving) return
    setReplaceItem(null)
    setReplaceCandidate(null)
    setReplaceError(null)
    setReplaceNotice(null)
  }

  async function handleReplacePlace() {
    if (!replaceItem || !replaceCandidate || replaceSaving) return
    setReplaceSaving(true)
    setReplaceError(null)
    setReplaceNotice(null)
    try {
      const updated = await updateItineraryItem(
        trip.id,
        replaceItem.id,
        buildItineraryPlaceReplacePayload(replaceItem.version, replaceCandidate),
      )
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setReplaceItem(null)
      setReplaceCandidate(null)
    } catch (err) {
      const { message, isConflict } = getItineraryUpdateErrorMessage(err)
      if (isConflict) {
        try {
          const latest = await listItinerary(trip.id)
          setItems(latest)
          const freshItem = latest.find((x) => x.id === replaceItem.id)
          if (freshItem) {
            setReplaceItem(freshItem)
            setReplaceNotice(message)
          } else {
            setReplaceItem(null)
            setReplaceCandidate(null)
            setActionError('다른 곳에서 일정이 삭제되어 목록을 새로고침했습니다.')
          }
        } catch {
          setReplaceError(message)
        }
      } else {
        setReplaceError(message)
      }
    } finally {
      setReplaceSaving(false)
    }
  }

  const filteredCandidatePlaces = React.useMemo(() => {
    const query = placeQuery.trim().toLowerCase()
    if (!query) return candidatePlaces
    return candidatePlaces.filter(
      (p) =>
        p.name.toLowerCase().includes(query) ||
        (p.address?.toLowerCase().includes(query) ?? false),
    )
  }, [candidatePlaces, placeQuery])

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editingItem || !editTitle.trim()) return
    setEditSaving(true)
    setEditError(null)
    setEditNotice(null)
    try {
      const payload = buildItineraryEditPayload(editingItem.version, {
        title: editTitle,
        startTime: editStartTime,
        placeName: editPlaceName,
        memo: editMemo,
      })
      const updated = await updateItineraryItem(trip.id, editingItem.id, payload)
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setEditingItem(null)
    } catch (err) {
      const { message, isConflict } = getItineraryUpdateErrorMessage(err)
      if (isConflict) {
        try {
          const latest = await listItinerary(trip.id)
          setItems(latest)
          const freshItem = latest.find((x) => x.id === editingItem.id)
          if (freshItem) {
            setEditingItem(freshItem)
            setEditTitle(freshItem.title)
            setEditStartTime(freshItem.startTime ?? '')
            setEditPlaceName(freshItem.placeName ?? '')
            setEditMemo(freshItem.memo ?? '')
            setEditNotice(message)
          } else {
            setEditingItem(null)
            setActionError('다른 곳에서 일정이 삭제되어 목록을 새로고침했습니다.')
          }
        } catch {
          setEditError(message)
        }
      } else {
        setEditError(message)
      }
    } finally {
      setEditSaving(false)
    }
  }

  async function handleDelete(item: ItineraryItem) {
    setActionError(null)
    setActionItem(null)
    try {
      await deleteItineraryItem(trip.id, item.id)
      setItems((prev) => prev.filter((x) => x.id !== item.id))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '일정을 삭제하지 못했습니다.')
    }
  }

  const actionItemIsUnassigned = actionItem ? isUnassignedItineraryItem(actionItem) : false
  const actionItemList = actionItemIsUnassigned ? unassignedItems : dayItems
  const actionItemIndex = actionItem ? actionItemList.findIndex((x) => x.id === actionItem.id) : -1
  // Manual reorder (drag and up/down buttons) applies to the day list only;
  // the unassigned section stays in creation order.
  const canReorderActionItem = canEdit && actionItem !== null && !actionItemIsUnassigned
  const actionQuickMoveTarget = actionItem
    ? getItineraryQuickMoveTarget(actionItem, activeDay)
    : null

  function renderItineraryRow(
    item: ItineraryItem,
    options: { reorderable: boolean; index: number },
  ) {
    const isExpanded = expandedId === item.id
    const itemDayDateStr = item.dayNumber
      ? days.find((d) => d.dayNumber === item.dayNumber)?.dateStr
      : undefined
    const reorderable = canEdit && options.reorderable
    return (
      <li
        key={item.id}
        draggable={reorderable}
        onDragStart={reorderable ? () => setDraggedId(item.id) : undefined}
        onDragOver={reorderable ? (e) => e.preventDefault() : undefined}
        onDrop={
          reorderable
            ? () => {
                if (!draggedId || draggedId === item.id) return
                const fromIdx = dayItems.findIndex((x) => x.id === draggedId)
                if (fromIdx >= 0) handleReorder(fromIdx, options.index)
                setDraggedId(null)
              }
            : undefined
        }
        onDragEnd={reorderable ? () => setDraggedId(null) : undefined}
        className={cn(
          'px-row-x py-row-y transition-colors',
          draggedId === item.id && 'bg-accent-soft/40 opacity-75',
        )}
      >
        <div className="flex items-start justify-between gap-inline">
          {/* Tapping the time/title body opens the same action sheet as the
              ⋯ button. Read-only members keep the existing rule (no ⋯
              button, no sheet), so the body stays a plain, unfocusable div
              for them. The comment/⋯ buttons and map chips below are
              siblings of this element, never inside it. */}
          <div
            role={canEdit ? 'button' : undefined}
            tabIndex={canEdit ? 0 : undefined}
            aria-label={canEdit ? `${item.title} 일정 작업 열기` : undefined}
            onClick={canEdit ? () => setActionItem(item) : undefined}
            onKeyDown={
              canEdit
                ? (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      setActionItem(item)
                    }
                  }
                : undefined
            }
            className={cn(
              'flex min-w-0 flex-1 items-baseline gap-stack pt-1.5',
              canEdit &&
                'cursor-pointer rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
            )}
          >
            <span
              className={cn(
                'flex shrink-0 flex-col',
                timeFormat === '12h' ? 'w-20' : 'w-16',
              )}
            >
              <span
                className={cn(
                  'text-sm tabular-nums',
                  timeFormat === '12h' && 'whitespace-nowrap',
                  item.startTime
                    ? 'font-extrabold text-accent'
                    : 'font-semibold text-muted',
                )}
              >
                {item.startTime ? formatTime(item.startTime, timeFormat) : '종일'}
              </span>
              {itemDayDateStr && (
                <span className="text-[11px] font-semibold whitespace-nowrap text-muted tabular-nums">
                  {formatDateWithWeekday(itemDayDateStr)}
                </span>
              )}
            </span>

            <div className="min-w-0 flex-1 space-y-0.5">
              <h3 className="text-base font-bold text-text">{item.title}</h3>
              {(item.placeName || item.address) && (
                <p className="text-sm text-text-secondary">
                  {[item.placeName, item.address].filter(Boolean).join(' · ')}
                </p>
              )}
              {item.memo && <p className="text-sm text-muted">{item.memo}</p>}
            </div>
          </div>

          <div className="flex shrink-0 items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setExpandedId(isExpanded ? null : item.id)
              }}
              aria-label={`${item.title} 댓글`}
              aria-expanded={isExpanded}
              title="댓글"
              className={cn(
                'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-surface-subtle cursor-pointer',
                isExpanded ? 'text-accent bg-accent-soft' : 'text-text-secondary',
              )}
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  setActionItem(item)
                }}
                aria-label={`${item.title} 작업 더보기`}
                title="더보기"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text cursor-pointer"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        <div onClick={(e) => e.stopPropagation()}>
          <ExternalMapLinks
            className="mt-2"
            title={item.title}
            target={{
              title: item.title,
              placeName: item.placeName,
              address: item.address,
              lat: item.lat,
              lng: item.lng,
              mapProvider: (item.mapProvider as MapProviderType) || null,
              mapUrl: item.mapUrl,
            }}
          />
        </div>

        {isExpanded && (
          <CommentSheet entityType="itinerary" entityId={item.id} title="일정 댓글" />
        )}
      </li>
    )
  }

  return (
    // Bottom padding clears the fixed bottom day-chip bar (see
    // ItineraryBottomBar) so the last row can scroll above it.
    <div className="space-y-section-gap pb-[84px]">
      <div className="flex items-center justify-between gap-inline px-1">
        <p className="min-w-0 truncate text-sm font-semibold text-text-secondary tabular-nums">
          {activeDayLabel ? `Day ${activeDay} · ${activeDayLabel}` : `Day ${activeDay}`}
        </p>
        <div className="flex shrink-0 items-center gap-inline">
          <span className="text-sm font-semibold text-text-secondary tabular-nums">
            {dayItems.length}건
          </span>
          {canEdit && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sortingByTime}
              onClick={() => void handleSortByTime()}
              aria-label="시간순 정렬"
            >
              <ArrowUpDown className="h-4 w-4" aria-hidden="true" />
              {sortingByTime ? '정렬 중...' : '시간순 정렬'}
            </Button>
          )}
        </div>
      </div>

      {actionError && (
        <Section bordered className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
          {actionError}
        </Section>
      )}

      <BottomSheet
        open={showAddForm}
        onClose={() => setShowAddForm(false)}
        title={
          addTargetDay === null
            ? '미배정 보관함에 추가'
            : `Day ${addTargetDay}${addTargetDayLabel ? ` (${addTargetDayLabel})` : ''} 일정 추가`
        }
      >
        <form onSubmit={handleAddItem} className="space-y-stack">
          <div className="grid grid-cols-1 gap-inline sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-sm font-bold text-text">시간 (선택)</label>
              <TimeField value={newStartTime} onChange={setNewStartTime} ariaLabel="시작 시간" />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-sm font-bold text-text">일정 제목 (필수)</label>
              <Input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="예: 중앙시장 점심"
                aria-label="일정 제목"
                required
              />
            </div>
          </div>
          <SavedPlacePicker
            hostFamilyId={trip.hostFamilyId}
            disabled={submitting}
            onSelect={(place) => {
              const copied = savedPlaceToItineraryDraft(place)
              setNewTitle(copied.title)
              setNewPlaceName(copied.placeName)
              setNewAddress(copied.address)
              setNewLat(copied.lat)
              setNewLng(copied.lng)
              setNewMapUrl(copied.mapUrl)
              setNewMapProvider(copied.mapProvider)
            }}
          />
          <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
            <Input
              value={newPlaceName}
              onChange={(e) => setNewPlaceName(e.target.value)}
              placeholder="장소명 (선택)"
              aria-label="장소명"
            />
            <Input
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="주소 (선택)"
              aria-label="주소"
            />
          </div>
          <Input
            value={newMemo}
            onChange={(e) => setNewMemo(e.target.value)}
            placeholder="메모 (선택)"
            aria-label="메모"
          />
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={submitting || !newTitle.trim()}>
              {submitting ? '추가 중...' : '일정 저장'}
            </Button>
            <Button type="button" size="lg" variant="outline" onClick={() => setShowAddForm(false)}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={actionItem !== null}
        onClose={() => {
          setActionItem(null)
          setActionError(null)
        }}
        title={actionItem ? actionItem.title : '일정 작업'}
      >
        {actionItem && (
          <div className="space-y-stack">
            {actionError && (
              <p
                role="alert"
                className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
              >
                {actionError}
              </p>
            )}
            {canReorderActionItem && (
              <div className="grid grid-cols-2 gap-inline">
                <Button
                  variant="outline"
                  disabled={actionItemIndex <= 0}
                  onClick={() => {
                    if (actionItemIndex > 0) {
                      void handleReorder(actionItemIndex, actionItemIndex - 1)
                      setActionItem(null)
                    }
                  }}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  위로 이동
                </Button>
                <Button
                  variant="outline"
                  disabled={actionItemIndex < 0 || actionItemIndex >= dayItems.length - 1}
                  onClick={() => {
                    if (actionItemIndex >= 0 && actionItemIndex < dayItems.length - 1) {
                      void handleReorder(actionItemIndex, actionItemIndex + 1)
                      setActionItem(null)
                    }
                  }}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                  아래로 이동
                </Button>
              </div>
            )}

            {canEdit && (
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => void handleMoveDay(actionItem, actionQuickMoveTarget)}
              >
                {actionItemIsUnassigned ? `Day ${activeDay}로 이동` : '미배정으로 이동'}
              </Button>
            )}

            <div>
              <label className="mb-1 block text-xs font-bold text-text-secondary">시간</label>
              {canEdit ? (
                <TimeField
                  value={actionItem.startTime ?? ''}
                  onChange={(next) => void handleActionTimeChange(actionItem, next)}
                  ariaLabel="시간"
                  placeholder="시간 없음"
                />
              ) : (
                <div
                  className="inline-flex min-h-[44px] w-full items-center rounded-control border-stroke border-line bg-surface-subtle px-3.5 py-2 text-base font-semibold text-text tabular-nums"
                  aria-label="시간"
                  role="status"
                >
                  {actionItem.startTime ? formatTime(actionItem.startTime, timeFormat) : '시간 없음'}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="action-move-day" className="mb-1 block text-xs font-bold text-text-secondary">
                날짜 이동
              </label>
              <Select
                id="action-move-day"
                aria-label="날짜 이동"
                value={actionItem.dayNumber ?? ''}
                onChange={(e) => {
                  const val = e.target.value
                  void handleMoveDay(actionItem, val ? Number(val) : null)
                }}
              >
                <option value="">미배정 보관함</option>
                {days.map((d) => (
                  <option key={d.dayNumber} value={d.dayNumber}>
                    {formatDayLabel(d.dayNumber, d.dateStr)}
                  </option>
                ))}
              </Select>
            </div>

            {canEdit && (
              <div className="space-y-inline pt-1">
                <div className="grid grid-cols-2 gap-inline">
                  <Button variant="secondary" onClick={() => openEditSheet(actionItem)}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    일정 수정
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void handleDelete(actionItem)}
                    className="text-danger border-danger-border hover:bg-danger-soft"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    일정 삭제
                  </Button>
                </div>
                <Button variant="outline" className="w-full" onClick={() => openReplaceSheet(actionItem)}>
                  <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                  장소 후보로 교체
                </Button>
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={replaceItem !== null} onClose={closeReplaceSheet} title="장소 후보로 교체">
        {replaceItem && (
          <div className="space-y-stack">
            {replaceNotice && (
              <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">
                {replaceNotice}
              </p>
            )}
            {replaceError && (
              <p className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
                {replaceError}
              </p>
            )}
            {!replaceCandidate ? (
              <>
                <p className="text-sm text-text-secondary">
                  교체할 장소 후보를 선택하세요. 제목·시간·메모는 그대로 유지됩니다.
                </p>
                <Input
                  value={placeQuery}
                  onChange={(e) => setPlaceQuery(e.target.value)}
                  placeholder="장소 후보 이름·주소 검색"
                  aria-label="장소 후보 검색"
                />
                {placesLoading ? (
                  <p role="status" className="text-sm text-text-secondary">
                    장소 후보를 불러오는 중입니다...
                  </p>
                ) : placesError ? (
                  <div className="space-y-inline">
                    <p role="alert" className="text-sm font-medium text-danger">
                      {placesError}
                    </p>
                    <Button type="button" variant="outline" size="sm" onClick={() => void loadCandidatePlaces()}>
                      다시 시도
                    </Button>
                  </div>
                ) : filteredCandidatePlaces.length === 0 ? (
                  <p className="text-sm text-text-secondary">
                    {candidatePlaces.length === 0
                      ? '등록된 장소 후보가 없습니다. 장소 후보 탭에서 먼저 등록해 주세요.'
                      : '검색 결과가 없습니다.'}
                  </p>
                ) : (
                  <div className="max-h-72 overflow-y-auto rounded-container border-stroke border-line bg-surface-subtle p-2">
                    <ul className="divide-stroke">
                      {filteredCandidatePlaces.map((place) => (
                        <li key={place.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setReplaceCandidate(place)
                              setReplaceError(null)
                              setReplaceNotice(null)
                            }}
                            className="flex min-h-[44px] w-full items-center gap-stack rounded-control px-2 py-2 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
                          >
                            <MapPinIcon className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-bold text-text">{place.name}</span>
                              {place.address && (
                                <span className="block truncate text-xs text-text-secondary">{place.address}</span>
                              )}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Button type="button" variant="outline" className="w-full" disabled={placesLoading} onClick={closeReplaceSheet}>
                  취소
                </Button>
              </>
            ) : (
              <div className="space-y-stack">
                <p className="text-base font-bold text-text">
                  &lsquo;{replaceItem.placeName ?? replaceItem.title}&rsquo; 장소를 &lsquo;
                  {replaceCandidate.name}&rsquo;으로 바꿉니다.
                </p>
                {replaceCandidate.address && (
                  <p className="flex items-center gap-1 text-sm text-text-secondary">
                    <MapPinIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {replaceCandidate.address}
                  </p>
                )}
                <p className="text-sm text-text-secondary">
                  제목·시간·메모는 그대로 유지되며, 장소 후보 자체는 삭제되지 않습니다.
                </p>
                <div className="flex gap-inline pt-1">
                  <Button
                    type="button"
                    size="lg"
                    className="flex-1"
                    disabled={replaceSaving}
                    onClick={() => void handleReplacePlace()}
                  >
                    {replaceSaving ? '교체 중...' : '교체하기'}
                  </Button>
                  <Button type="button" size="lg" variant="outline" disabled={replaceSaving} onClick={closeReplaceSheet}>
                    취소
                  </Button>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  disabled={replaceSaving}
                  onClick={() => {
                    setReplaceCandidate(null)
                    setReplaceError(null)
                    setReplaceNotice(null)
                  }}
                >
                  다른 장소 후보 선택
                </Button>
              </div>
            )}
          </div>
        )}
      </BottomSheet>

      <BottomSheet open={editingItem !== null} onClose={closeEditSheet} title="일정 수정">
        <form onSubmit={handleSaveEdit} className="space-y-stack">
          {editNotice && (
            <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">
              {editNotice}
            </p>
          )}
          {editError && (
            <p className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
              {editError}
            </p>
          )}
          <div>
            <label htmlFor="edit-itinerary-title" className="mb-1 block text-sm font-bold text-text">
              일정 제목 (필수)
            </label>
            <Input
              id="edit-itinerary-title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="예: 중앙시장 점심"
              aria-label="수정할 일정 제목"
              required
            />
          </div>
          <div>
            <label htmlFor="edit-itinerary-time" className="mb-1 block text-sm font-bold text-text">
              시작 시간 (선택)
            </label>
            <TimeField
              id="edit-itinerary-time"
              value={editStartTime}
              onChange={setEditStartTime}
              ariaLabel="수정할 시작 시간"
            />
          </div>
          <div>
            <label htmlFor="edit-itinerary-place" className="mb-1 block text-sm font-bold text-text">
              장소명 (선택)
            </label>
            <Input
              id="edit-itinerary-place"
              value={editPlaceName}
              onChange={(e) => setEditPlaceName(e.target.value)}
              placeholder="장소명 (선택)"
              aria-label="수정할 장소명"
            />
          </div>
          <div>
            <label htmlFor="edit-itinerary-memo" className="mb-1 block text-sm font-bold text-text">
              메모 (선택)
            </label>
            <Textarea
              id="edit-itinerary-memo"
              rows={3}
              value={editMemo}
              onChange={(e) => setEditMemo(e.target.value)}
              placeholder="메모 (선택)"
              aria-label="수정할 메모"
            />
          </div>
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={editSaving || !editTitle.trim()}>
              {editSaving ? '저장 중...' : '수정 저장'}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={editSaving} onClick={closeEditSheet}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      <div
        onTouchStart={viewMode === 'map' ? undefined : handleListTouchStart}
        onTouchEnd={viewMode === 'map' ? undefined : handleListTouchEnd}
        onClickCapture={viewMode === 'map' ? undefined : handleListClickCapture}
      >
      {loading ? (
        <LoadingState message="일정을 불러오는 중입니다..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadItems} />
      ) : viewMode === 'map' ? (
        <div className="space-y-2">
          <SectionHeader
            title="일정 동선 지도"
            action={<Badge variant="default">좌표 핀 {mapPins.length}개</Badge>}
          />
          <Section className="p-section-x">
            <PinMap
              pins={mapPins}
              selectedDay={activeDay}
            />
          </Section>
        </div>
      ) : (
        <>
          {dayItems.length === 0 ? (
            <EmptyState
              title={`${formatDayLabel(activeDay, days.find((d) => d.dayNumber === activeDay)?.dateStr ?? '')} 일정이 없습니다`}
              description="하단 입력 버튼으로 일정을 추가하거나 장소 후보 탭에서 장소를 승격해 보세요."
            />
          ) : (
            <Section>
              <ul className="divide-stroke">
                {dayItems.map((item, idx) =>
                  renderItineraryRow(item, { reorderable: true, index: idx }),
                )}
              </ul>
            </Section>
          )}

          <section aria-label={`미배정 ${unassignedCount}건`} className="space-y-inline">
            <div className="flex min-h-[44px] items-center justify-between gap-inline px-1">
              <h2 className="text-base font-extrabold tracking-tight text-text">
                미배정{' '}
                <span className="text-sm font-semibold text-text-secondary tabular-nums">
                  {unassignedCount}건
                </span>
              </h2>
              {canEdit && unassignedSectionMode === 'expanded' && (
                <button
                  type="button"
                  onClick={openAddFormForUnassigned}
                  aria-label="미배정에 일정 추가"
                  title="미배정에 일정 추가"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <Plus className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
            {unassignedSectionMode === 'collapsed' ? (
              canEdit ? (
                <button
                  type="button"
                  onClick={openAddFormForUnassigned}
                  aria-label="미배정에 일정 추가"
                  className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-container border-stroke border-line bg-surface-subtle px-3 py-2 text-sm font-bold text-text-secondary hover:text-text cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  미배정 +
                </button>
              ) : (
                <div className="flex min-h-[44px] items-center justify-center rounded-container border-stroke border-line bg-surface-subtle px-3 py-2 text-sm font-semibold text-text-secondary">
                  미배정 0건
                </div>
              )
            ) : (
              <Section>
                <ul className="divide-stroke">
                  {unassignedItems.map((item, idx) =>
                    renderItineraryRow(item, { reorderable: false, index: idx }),
                  )}
                </ul>
              </Section>
            )}
          </section>
        </>
      )}
      </div>

      {bottomBarSlot
        ? createPortal(
            <ItineraryBottomBar
              days={days}
              activeDay={activeDay}
              viewMode={viewMode}
              canEdit={canEdit}
              onViewModeChange={setViewMode}
              onDayChange={setActiveDay}
            />,
            bottomBarSlot,
          )
        : null}
    </div>
  )
}

/**
 * Thumb-zone bar for the itinerary tab: a compact list/map icon segment
 * on the left and the horizontally scrolling day chips (trip days in
 * date order only — the unassigned archive is a section at the bottom of
 * the day list, not a chip) to its right.
 *
 * Rendered through a portal into TripLayout's fixed bottom stack, directly
 * above the input bar, so it is flush with that stack by construction —
 * no pixel offset to drift when bar heights, font scale, or the safe-area
 * inset change. On mobile it is a full-width strip; on desktop it becomes
 * a content-width (max-w-4xl) card sitting directly above the floating
 * input buttons (read-only members have no input row, so the card lifts
 * by mb-6 to where those buttons would sit). The active chip uses the
 * accent-solid token pair so white text keeps contrast in dark mode,
 * where --accent itself is a light blue.
 */
function ItineraryBottomBar({
  days,
  activeDay,
  viewMode,
  canEdit,
  onViewModeChange,
  onDayChange,
}: {
  days: TripDayInfo[]
  activeDay: number
  viewMode: 'list' | 'map'
  canEdit: boolean
  onViewModeChange: (mode: 'list' | 'map') => void
  onDayChange: (day: number) => void
}) {
  const chipRowRef = React.useRef<HTMLDivElement | null>(null)
  const chipRefs = React.useRef(new Map<number, HTMLButtonElement>())

  // Keep the selected chip visible inside the horizontal chip row
  // without scrolling the page itself.
  React.useEffect(() => {
    const row = chipRowRef.current
    const chip = chipRefs.current.get(activeDay)
    if (!row || !chip || typeof row.scrollTo !== 'function') return
    const rowRect = row.getBoundingClientRect()
    const chipRect = chip.getBoundingClientRect()
    const left =
      row.scrollLeft + (chipRect.left - rowRect.left) - (rowRect.width - chipRect.width) / 2
    row.scrollTo({ left: Math.max(0, left), behavior: 'smooth' })
  }, [activeDay])

  const viewOptions = [
    { value: 'list' as const, label: '목록 보기', Icon: List },
    { value: 'map' as const, label: '지도 보기', Icon: MapIcon },
  ]

  return (
    <div
      className={cn(
        'pointer-events-auto w-full bg-surface/95 backdrop-blur-xs md:bg-transparent md:backdrop-blur-none',
        !canEdit && 'md:mb-6',
      )}
    >
      <div className="mx-auto flex w-full max-w-4xl items-center gap-inline border-t-stroke border-line px-3 py-2 md:rounded-container md:border-stroke md:bg-surface md:shadow-float">
        <div
          role="group"
          aria-label="보기 전환"
          className="flex shrink-0 items-center gap-1 rounded-container bg-surface-subtle p-1"
        >
          {viewOptions.map(({ value, label, Icon }) => {
            const active = viewMode === value
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                aria-label={label}
                onClick={() => onViewModeChange(value)}
                className={cn(
                  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control px-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  active
                    ? 'bg-surface font-bold text-text shadow-float'
                    : 'font-semibold text-text-secondary hover:text-text',
                )}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
              </button>
            )
          })}
        </div>

        <div
          ref={chipRowRef}
          role="group"
          aria-label="일정 날짜 선택"
          className="flex min-w-0 flex-1 items-stretch gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {days.map((d) => {
            const active = activeDay === d.dayNumber
            return (
              <button
                key={d.dayNumber}
                ref={(el) => {
                  if (el) chipRefs.current.set(d.dayNumber, el)
                  else chipRefs.current.delete(d.dayNumber)
                }}
                type="button"
                aria-pressed={active}
                aria-label={`${d.dayNumber}일차 ${formatFullDateWithWeekday(d.dateStr)}`}
                onClick={() => onDayChange(d.dayNumber)}
                className={cn(
                  'inline-flex min-h-[44px] shrink-0 flex-col items-center justify-center rounded-control border-stroke px-3 py-1.5 leading-tight transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                  active
                    ? 'border-accent-solid bg-accent-solid font-bold text-on-accent shadow-float'
                    : 'border-line bg-surface-subtle font-semibold text-text-secondary hover:text-text',
                )}
              >
                <span className="text-sm whitespace-nowrap">Day {d.dayNumber}</span>
                <span className="text-[11px] font-semibold whitespace-nowrap tabular-nums opacity-75">
                  {formatDateWithWeekday(d.dateStr)}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
