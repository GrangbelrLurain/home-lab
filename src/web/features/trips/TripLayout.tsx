import * as React from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate, useParams } from 'react-router'
import {
  ArrowLeft,
  CalendarDays,
  Check,
  CheckSquare,
  Copy,
  Download,
  FileDown,
  FileUp,
  Home,
  KeyRound,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Ticket,
  Trash2,
  UserPlus,
  Wallet,
  WifiOff,
} from 'lucide-react'
import { OfflineBanner } from '../../components/layout/OfflineBanner'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section } from '../../components/ui/section'
import { ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type TripImportApplyResponse,
  type TripParticipantItem,
  type TripSummary,
  type UserProfile,
  createTripGuestInvite,
  deleteTrip,
  getCurrentUser,
  getFamily,
  getTrip,
  listFamilyMembers,
  listTripParticipants,
  previewTripDateChange,
  type TripDateChangePreview,
  updateTrip,
} from '../../lib/api-client'
import {
  formatDateRangeWithWeekday,
  formatLongDateWithWeekday,
} from '../../lib/format-date'
import { copyShareText } from '../../lib/kakao-share'
import {
  cacheTripOffline,
  listCachedTrips,
  removeTripOfflineCache,
} from '../../lib/offline-cache'
import {
  ALL_TRIP_TOOL_KEYS,
  TRIP_TOOL_LABELS,
  buildTripSaveNotice,
  formatVisibleFeatureList,
  canDeleteTrip,
  canEditTripContent,
  computeDDayLabel,
  getDeleteTripErrorMessage,
  getTripUpdateErrorMessage,
  isItineraryChangedError,
  normalizeEnabledTools,
  normalizeTripKind,
  pickFreshTrip,
  refreshTripContext,
  resolveTripDisplayInfo,
  resolveVisibleTripTabKeys,
  shouldShowTripTabBar,
  tripEditDatesChanged,
  validateTripEditForm,
  type TripKind,
  type TripToolKey,
} from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { TripTodayOverview } from './TripTodayOverview'
import { TripExportSheet, TripImportSheet } from './TripIoSheets'
import { TripApiKeysSheet } from './TripApiKeysSheet'
import { VoiceInputSheet } from './VoiceInputSheet'
import { useDirectAddTrigger } from './trip-direct-add'

export interface TripContextValue {
  trip: TripSummary
  participants: TripParticipantItem[]
  userNames: Record<string, string>
  familyNames: Record<string, string>
  currentUser: UserProfile | null
  canWrite: boolean
  dataRevision: number
  openAiInput: () => void
  reloadTrip: () => Promise<TripSummary | undefined>
  reloadParticipants: () => Promise<void>
}

const TripContext = React.createContext<TripContextValue | null>(null)

export function useTripContext(): TripContextValue {
  const ctx = React.useContext(TripContext)
  if (!ctx) throw new Error('useTripContext must be used inside TripLayout')
  return ctx
}

const MODULE_TABS = [
  { key: 'itinerary', label: '일정', icon: CalendarDays },
  { key: 'places', label: '장소 후보', icon: MapPin },
  { key: 'bookings', label: '예약', icon: Ticket },
  { key: 'checklists', label: '준비물', icon: CheckSquare },
  { key: 'expenses', label: '정산', icon: Wallet },
] as const

const TOOL_LABELS: Record<TripToolKey, string> = TRIP_TOOL_LABELS

function initialsFor(name: string): string {
  const trimmed = name.trim()
  if (!trimmed) return '?'
  return trimmed.slice(0, 2).toUpperCase()
}

export function TripLayout() {
  const { tripId = '' } = useParams()
  const navigate = useNavigate()
  const location = useLocation()

  const [trip, setTrip] = React.useState<TripSummary | null>(null)
  const [participants, setParticipants] = React.useState<TripParticipantItem[]>([])
  const [userNames, setUserNames] = React.useState<Record<string, string>>({})
  const [familyNames, setFamilyNames] = React.useState<Record<string, string>>({})
  const [currentUser, setCurrentUser] = React.useState<UserProfile | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)

  const [showInviteModal, setShowInviteModal] = React.useState(false)
  const [inviteLink, setInviteLink] = React.useState<string | null>(null)
  const [inviteLoading, setInviteLoading] = React.useState(false)
  const [inviteCopied, setInviteCopied] = React.useState(false)
  const [inviteError, setInviteError] = React.useState<string | null>(null)

  const [isCached, setIsCached] = React.useState(false)
  const [cacheBusy, setCacheBusy] = React.useState(false)
  const [cacheMessage, setCacheMessage] = React.useState<string | null>(null)
  const [aiInputOpen, setAiInputOpen] = React.useState(false)
  const [dataRevision, setDataRevision] = React.useState(0)
  const onDirectAdd = useDirectAddTrigger()

  const [menuOpen, setMenuOpen] = React.useState(false)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const [tripNotice, setTripNotice] = React.useState<string | null>(null)

  const [showEditTripSheet, setShowEditTripSheet] = React.useState(false)
  const [editTitle, setEditTitle] = React.useState('')
  const [editStartDate, setEditStartDate] = React.useState('')
  const [editEndDate, setEditEndDate] = React.useState('')
  const [editBudget, setEditBudget] = React.useState('')
  const [editKind, setEditKind] = React.useState<TripKind>('TRIP')
  const [editEnabledTools, setEditEnabledTools] = React.useState<TripToolKey[]>([...ALL_TRIP_TOOL_KEYS])
  const [enablingTool, setEnablingTool] = React.useState<TripToolKey | null>(null)
  const [editErrors, setEditErrors] = React.useState<Record<string, string>>({})
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editSaving, setEditSaving] = React.useState(false)
  const [dateChangePreview, setDateChangePreview] = React.useState<TripDateChangePreview | null>(null)

  const [showDeleteTripSheet, setShowDeleteTripSheet] = React.useState(false)
  const [deletingTrip, setDeletingTrip] = React.useState(false)
  const [deleteError, setDeleteError] = React.useState<string | null>(null)

  const [showExportSheet, setShowExportSheet] = React.useState(false)
  const [showImportSheet, setShowImportSheet] = React.useState(false)
  const [showApiKeysSheet, setShowApiKeysSheet] = React.useState(false)

  const currentParticipant = React.useMemo(
    () => (currentUser ? participants.find((p) => p.userId === currentUser.id) : undefined),
    [participants, currentUser],
  )
  const canWrite = canEditTripContent(currentParticipant?.role ?? null)
  const canDelete = canDeleteTrip(currentParticipant?.role ?? null)

  React.useEffect(() => {
    if (!menuOpen) return
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [menuOpen])

  const openAiInput = React.useCallback(() => {
    if (canWrite) setAiInputOpen(true)
  }, [canWrite])

  const loadAll = React.useCallback(async () => {
    if (!tripId) return
    setLoading(true)
    setError(null)
    try {
      const [tripData, participantRows, me] = await Promise.all([
        getTrip(tripId),
        listTripParticipants(tripId),
        getCurrentUser().catch(() => null),
      ])
      setTrip(tripData)
      setParticipants(participantRows)
      setCurrentUser(me)

      const uNames: Record<string, string> = {}
      const fNames: Record<string, string> = {}
      if (me) uNames[me.id] = me.name

      try {
        const [family, members] = await Promise.all([
          getFamily(tripData.hostFamilyId),
          listFamilyMembers(tripData.hostFamilyId),
        ])
        fNames[family.id] = family.name
        for (const m of members) {
          uNames[m.id] = m.name
        }
      } catch {
        // Guest users may not have access to hostFamily details
      }

      for (const p of participantRows) {
        if (!uNames[p.userId]) {
          uNames[p.userId] = p.role === 'GUEST' ? `게스트 (${p.userId.slice(0, 4)})` : `참가자 (${p.userId.slice(0, 4)})`
        }
      }

      setUserNames(uNames)
      setFamilyNames(fNames)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [tripId])

  React.useEffect(() => {
    loadAll()
  }, [loadAll])

  React.useEffect(() => {
    if (!tripId) return
    listCachedTrips()
      .then((ids) => setIsCached(ids.includes(tripId)))
      .catch(() => {})
  }, [tripId])

  const reloadTrip = React.useCallback(async (): Promise<TripSummary | undefined> => {
    if (!tripId) return undefined
    const updated = await getTrip(tripId)
    setTrip(updated)
    return updated
  }, [tripId])

  const handleAiSaved = React.useCallback(async () => {
    await refreshTripContext(reloadTrip, () => setDataRevision((v) => v + 1))
  }, [reloadTrip])

  const reloadParticipants = React.useCallback(async () => {
    if (!tripId) return
    const rows = await listTripParticipants(tripId)
    setParticipants(rows)
  }, [tripId])

  const buildOfflineUrls = React.useCallback((target: TripSummary) => {
    const visible = resolveTripDisplayInfo(target).visibleTools
    const id = encodeURIComponent(target.id)
    return [
      `/trips/${id}`,
      `/trips/${id}/itinerary`,
      ...visible.map((tool) => `/trips/${id}/${tool}`),
      `/api/v1/trips/${id}`,
      `/api/v1/trips/${id}/itinerary`,
      ...visible.map((tool) => `/api/v1/trips/${id}/${tool}`),
    ]
  }, [])

  async function handleEnableTool(tool: TripToolKey) {
    if (!trip || !canWrite || enablingTool) return
    setEnablingTool(tool)
    setTripNotice(null)
    try {
      const enabled = resolveTripDisplayInfo(trip).enabledTools
      const res = await updateTrip(trip.id, {
        version: trip.version,
        enabledTools: [...new Set([...enabled, tool])],
      })
      try {
        await reloadTrip()
      } catch {
        setTrip(res.trip)
      }
      setDataRevision((v) => v + 1)
      setTripNotice(`${TOOL_LABELS[tool]} 기능을 켰어요.`)
    } catch (err) {
      setTripNotice(getTripUpdateErrorMessage(err).message)
    } finally {
      setEnablingTool(null)
    }
  }

  async function handleIssueGuestInvite() {
    if (!trip) return
    setShowInviteModal(true)
    setInviteLoading(true)
    setInviteError(null)
    setInviteCopied(false)
    try {
      const invite = await createTripGuestInvite(trip.id, {
        maxUses: 10,
        expiresAt: null,
      })
      const url = `${window.location.origin}/invite/trip/${encodeURIComponent(invite.token)}`
      setInviteLink(url)
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : '게스트 초대 링크를 만들지 못했습니다.')
    } finally {
      setInviteLoading(false)
    }
  }

  async function handleCopyInvite() {
    if (!inviteLink) return
    await copyShareText(inviteLink)
    setInviteCopied(true)
    window.setTimeout(() => setInviteCopied(false), 2000)
  }

  async function handleToggleOfflineSave() {
    if (!trip) return
    setCacheBusy(true)
    setCacheMessage(null)
    try {
      if (isCached) {
        await removeTripOfflineCache(trip.id)
        setIsCached(false)
        setCacheMessage('오프라인 저장을 해제했습니다.')
      } else {
        await cacheTripOffline(trip.id, buildOfflineUrls(trip))
        setIsCached(true)
        setCacheMessage('오프라인 열람용으로 저장했습니다.')
      }
    } catch (err) {
      setCacheMessage(err instanceof Error ? err.message : '오프라인 저장에 실패했습니다.')
    } finally {
      setCacheBusy(false)
    }
  }

  function openEditTripSheet() {
    if (!trip || !canWrite) return
    setMenuOpen(false)
    setEditTitle(trip.title)
    setEditStartDate(trip.startDate)
    setEditEndDate(trip.endDate)
    setEditBudget(trip.budgetAmount != null ? String(trip.budgetAmount) : '')
    setEditKind(normalizeTripKind(trip.kind))
    setEditEnabledTools(normalizeEnabledTools(trip.enabledTools))
    setEditErrors({})
    setEditError(null)
    setDateChangePreview(null)
    setShowEditTripSheet(true)
  }

  function openDeleteTripSheet() {
    if (!trip || !canDelete) return
    setMenuOpen(false)
    setDeleteError(null)
    setShowDeleteTripSheet(true)
  }

  function openExportSheet() {
    if (!trip || !canWrite) return
    setMenuOpen(false)
    setShowExportSheet(true)
  }

  function openImportSheet() {
    if (!trip || !canWrite) return
    setMenuOpen(false)
    setShowImportSheet(true)
  }

  function openApiKeysSheet() {
    if (!trip || !canDelete) return
    setMenuOpen(false)
    setShowApiKeysSheet(true)
  }

  async function handleImportApplied(applied: TripImportApplyResponse['applied']) {
    if (!trip) return
    setDataRevision((v) => v + 1)
    const freshTrip = pickFreshTrip(await reloadTrip().catch(() => undefined), trip)
    if (isCached) {
      await cacheTripOffline(trip.id, buildOfflineUrls(freshTrip)).catch(() =>
        removeTripOfflineCache(trip.id).catch(() => {}),
      )
    }
    const parts: string[] = []
    if (applied.added > 0) parts.push(`추가 ${applied.added}건`)
    if (applied.updated > 0) parts.push(`수정 ${applied.updated}건`)
    if (applied.deleted > 0) parts.push(`삭제 ${applied.deleted}건`)
    const summary = parts.length > 0 ? parts.join(', ') : '변경사항'
    const conflictNote =
      applied.skippedConflicts > 0 ? ` (충돌 ${applied.skippedConflicts}건 제외)` : ''
    setTripNotice(`JSON 가져오기를 적용했습니다: ${summary}${conflictNote}.`)
  }

  async function performTripSave(expectedUnassignedItemIds?: string[]) {
    if (!trip) return
    const res = await updateTrip(trip.id, {
      version: trip.version,
      title: editTitle.trim(),
      startDate: editStartDate,
      endDate: editEndDate,
      budgetAmount: editBudget.trim() ? Number(editBudget.trim()) : null,
      kind: editKind,
      enabledTools: editEnabledTools,
      ...(expectedUnassignedItemIds !== undefined ? { expectedUnassignedItemIds } : {}),
    })
    // The save has landed at this point; a reload failure must not be
    // reported as a save failure. Fall back to the response trip, then bump
    // the revision so itinerary pages refetch against the new trip together.
    setShowEditTripSheet(false)
    setDateChangePreview(null)
    let reloadFailed = false
    try {
      await reloadTrip()
    } catch {
      reloadFailed = true
      setTrip(res.trip)
    }
    setDataRevision((v) => v + 1)
    if (reloadFailed) {
      setTripNotice('저장은 완료됐지만 최신 일정 정보를 불러오지 못했습니다. 새로고침해 주세요.')
    } else {
      const notice = buildTripSaveNotice(res)
      if (notice) setTripNotice(notice)
    }
  }

  async function reopenPreviewAfterItineraryChanged() {
    if (!trip) return
    try {
      const preview = await previewTripDateChange(trip.id, {
        startDate: editStartDate,
        endDate: editEndDate,
      })
      const expected = preview.willUnassign.map((item) => item.id)
      if (expected.length > 0) {
        setDateChangePreview(preview)
        setShowEditTripSheet(false)
        setEditError(null)
        return
      }
      await performTripSave(expected)
    } catch (err) {
      await handleTripSaveError(err)
    }
  }

  async function handleSaveFailure(err: unknown) {
    if (isItineraryChangedError(err)) {
      await reopenPreviewAfterItineraryChanged()
      return
    }
    await handleTripSaveError(err)
  }

  async function handleTripSaveError(err: unknown) {
    const { message, isConflict } = getTripUpdateErrorMessage(err)
    if (isConflict && trip) {
      try {
        const latest = await getTrip(trip.id)
        setTrip(latest)
        setEditTitle(latest.title)
        setEditStartDate(latest.startDate)
        setEditEndDate(latest.endDate)
        setEditBudget(latest.budgetAmount != null ? String(latest.budgetAmount) : '')
        setEditKind(normalizeTripKind(latest.kind))
        setEditEnabledTools(normalizeEnabledTools(latest.enabledTools))
      } catch {
        // ignore reload failure and still show conflict message
      }
    }
    setDateChangePreview(null)
    setShowEditTripSheet(true)
    setEditError(message)
  }

  async function handleSaveTripEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!trip || !canWrite) return
    const validation = validateTripEditForm({
      title: editTitle,
      startDate: editStartDate,
      endDate: editEndDate,
      budgetAmount: editBudget.trim() || null,
    })
    if (!validation.ok) {
      setEditErrors(validation.errors)
      return
    }
    setEditErrors({})
    setEditSaving(true)
    setEditError(null)
    setTripNotice(null)
    try {
      // Dates unchanged: skip the preview round trip entirely.
      if (
        !tripEditDatesChanged(
          { startDate: trip.startDate, endDate: trip.endDate },
          { startDate: editStartDate, endDate: editEndDate },
        )
      ) {
        await performTripSave(undefined)
        return
      }
      const preview = await previewTripDateChange(trip.id, {
        startDate: editStartDate,
        endDate: editEndDate,
      })
      const expected = preview.willUnassign.map((item) => item.id)
      if (expected.length > 0) {
        setDateChangePreview(preview)
        setShowEditTripSheet(false)
        return
      }
      await performTripSave(expected)
    } catch (err) {
      await handleSaveFailure(err)
    } finally {
      setEditSaving(false)
    }
  }

  async function handleConfirmDateChange() {
    if (!trip || !canWrite || !dateChangePreview) return
    setEditSaving(true)
    setEditError(null)
    try {
      await performTripSave(dateChangePreview.willUnassign.map((item) => item.id))
    } catch (err) {
      await handleSaveFailure(err)
    } finally {
      setEditSaving(false)
    }
  }

  function cancelDateChangeConfirm() {
    if (editSaving) return
    setDateChangePreview(null)
    setShowEditTripSheet(true)
  }

  async function handleConfirmDeleteTrip() {
    if (!trip || !canDelete) return
    setDeletingTrip(true)
    setDeleteError(null)
    try {
      await deleteTrip(trip.id)
      await removeTripOfflineCache(trip.id).catch(() => {})
      navigate('/trips', { replace: true })
    } catch (err) {
      setDeleteError(getDeleteTripErrorMessage(err))
    } finally {
      setDeletingTrip(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-dvh bg-canvas p-page-x">
        <div className="mx-auto max-w-4xl">
          <LoadingState message="정보를 불러오는 중입니다..." />
        </div>
      </div>
    )
  }

  if (error || !trip) {
    return (
      <div className="min-h-dvh bg-canvas p-page-x">
        <div className="mx-auto max-w-4xl space-y-stack">
          <Button variant="outline" onClick={() => navigate('/trips')}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            목록으로
          </Button>
          <ErrorState message={error || '찾을 수 없습니다.'} onRetry={loadAll} />
        </div>
      </div>
    )
  }

  const dDay = computeDDayLabel(trip.startDate, trip.endDate)
  const basePath = `/trips/${encodeURIComponent(trip.id)}`
  const isOverview = location.pathname === basePath || location.pathname === `${basePath}/`
  const displayInfo = resolveTripDisplayInfo(trip)
  const visibleTabKeys = resolveVisibleTripTabKeys(trip)
  const showTabBar = shouldShowTripTabBar(trip)
  const visibleModuleTabs = MODULE_TABS.filter((tab) => visibleTabKeys.includes(tab.key))
  const disabledTools = ALL_TRIP_TOOL_KEYS.filter((tool) => !displayInfo.visibleTools.includes(tool))
  const currentSegment = location.pathname.startsWith(`${basePath}/`)
    ? location.pathname.slice(basePath.length + 1).split('/')[0] ?? ''
    : ''
  const disabledToolGuide =
    (ALL_TRIP_TOOL_KEYS as readonly string[]).includes(currentSegment) &&
    !displayInfo.visibleTools.includes(currentSegment as TripToolKey)
      ? (currentSegment as TripToolKey)
      : null

  return (
    <TripContext.Provider
      value={{
        trip,
        participants,
        userNames,
        familyNames,
        currentUser,
        canWrite,
        dataRevision,
        openAiInput,
        reloadTrip,
        reloadParticipants,
      }}
    >
      <div className="min-h-dvh bg-canvas text-text flex flex-col">
        <header className="sticky top-0 z-20 border-b-stroke border-line bg-surface/95 backdrop-blur-xs shadow-float">
          <div className="mx-auto w-full max-w-4xl px-3 py-1.5 space-y-1">
            <div className="flex items-center justify-between gap-inline">
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <button
                  type="button"
                  onClick={() => navigate('/trips')}
                  aria-label="목록으로"
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <Link
                  to={basePath}
                  className="inline-flex min-h-[44px] min-w-0 items-center truncate text-lg font-extrabold tracking-tight text-text hover:underline"
                >
                  <span className="truncate">{trip.title}</span>
                </Link>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Button
                  variant={isCached ? 'secondary' : 'outline'}
                  size="sm"
                  onClick={handleToggleOfflineSave}
                  disabled={cacheBusy}
                  aria-label="오프라인 저장"
                  title="오프라인 저장"
                >
                  {isCached ? (
                    <WifiOff className="h-4 w-4 text-accent" aria-hidden="true" />
                  ) : (
                    <Download className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">
                    {isCached ? '오프라인 저장됨' : '오프라인 저장'}
                  </span>
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleIssueGuestInvite}
                  aria-label="게스트 초대"
                  title="게스트 초대"
                >
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">게스트 초대</span>
                </Button>
                {(canWrite || canDelete) && (
                  <div className="relative" ref={menuRef}>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setMenuOpen((v) => !v)}
                      aria-label="더보기"
                      aria-haspopup="menu"
                      aria-expanded={menuOpen}
                      title="더보기"
                    >
                      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    {menuOpen && (
                      <div
                        role="menu"
                        aria-label="관리 메뉴"
                        className="absolute right-0 top-full z-40 mt-1.5 w-48 rounded-container border-stroke border-line-strong bg-surface p-1.5 shadow-float"
                      >
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={openEditTripSheet}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm font-bold text-text hover:bg-surface-subtle cursor-pointer"
                            >
                              <Pencil className="h-4 w-4 text-accent" aria-hidden="true" />
                              <span>수정</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={openExportSheet}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm font-bold text-text hover:bg-surface-subtle cursor-pointer"
                            >
                              <FileDown className="h-4 w-4 text-accent" aria-hidden="true" />
                              <span>JSON 내보내기</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={openImportSheet}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm font-bold text-text hover:bg-surface-subtle cursor-pointer"
                            >
                              <FileUp className="h-4 w-4 text-accent" aria-hidden="true" />
                              <span>JSON 가져오기</span>
                            </button>
                          </>
                        )}
                        {canDelete && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={openApiKeysSheet}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm font-bold text-text hover:bg-surface-subtle cursor-pointer"
                            >
                              <KeyRound className="h-4 w-4 text-accent" aria-hidden="true" />
                              <span>API 키 · AI 연동</span>
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              onClick={openDeleteTripSheet}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-control px-3 py-2 text-left text-sm font-bold text-danger hover:bg-danger-soft cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                              <span>삭제</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="flex min-w-0 items-center justify-between gap-inline pl-1">
              <div className="flex min-w-0 flex-1 items-center gap-inline">
                <Badge variant="accent" className="shrink-0 whitespace-nowrap">{dDay}</Badge>
                {canWrite ? (
                  <button
                    type="button"
                    onClick={openEditTripSheet}
                    aria-label="기간 수정"
                    className="inline-flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-control px-1.5 text-left text-xs font-medium text-text-secondary hover:bg-surface-subtle hover:text-text cursor-pointer"
                  >
                    <span className="truncate tabular-nums">
                      {formatDateRangeWithWeekday(trip.startDate, trip.endDate)}
                      {trip.destination ? ` · ${trip.destination}` : ''}
                    </span>
                    <Pencil className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                  </button>
                ) : (
                  <p className="min-w-0 truncate text-xs font-medium text-text-secondary tabular-nums">
                    {formatDateRangeWithWeekday(trip.startDate, trip.endDate)}
                    {trip.destination ? ` · ${trip.destination}` : ''}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <div className="flex -space-x-1.5">
                  {participants.slice(0, 3).map((p) => {
                    const name = userNames[p.userId] || p.userId
                    return (
                      <span
                        key={p.id}
                        title={`${name} (${p.role})`}
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-stroke border-surface bg-surface-subtle text-[10px] font-bold text-text-secondary"
                      >
                        {initialsFor(name)}
                      </span>
                    )
                  })}
                </div>
                <span className="text-xs font-semibold text-text-secondary whitespace-nowrap tabular-nums">
                  {participants.length}명
                </span>
              </div>
            </div>

            {cacheMessage && (
              <p className="pl-1 text-xs font-semibold text-accent">{cacheMessage}</p>
            )}

            {/* PC 상단 탭 */}
            {showTabBar && (
            <nav aria-label="모듈 탭 (데스크톱)" className="hidden md:flex gap-1 pt-1">
              <NavLink
                to={basePath}
                end
                className={({ isActive }) =>
                  cn(
                    'inline-flex min-h-[44px] items-center gap-inline rounded-control px-4 py-2 text-sm font-bold transition-colors',
                    isActive
                      ? 'bg-accent-soft text-accent'
                      : 'text-text-secondary hover:bg-surface-subtle hover:text-text',
                  )
                }
              >
                <Home className="h-4 w-4" aria-hidden="true" />
                <span>오늘</span>
              </NavLink>
              {visibleModuleTabs.map((tab) => {
                const Icon = tab.icon
                return (
                  <NavLink
                    key={tab.key}
                    to={`${basePath}/${tab.key}`}
                    className={({ isActive }) =>
                      cn(
                        'inline-flex min-h-[44px] items-center gap-inline rounded-control px-4 py-2 text-sm font-bold transition-colors',
                        isActive
                          ? 'bg-accent-soft text-accent'
                          : 'text-text-secondary hover:bg-surface-subtle hover:text-text',
                      )
                    }
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </NavLink>
                )
              })}
            </nav>
            )}
          </div>
          <OfflineBanner />
        </header>

        <BottomSheet
          open={showInviteModal}
          onClose={() => setShowInviteModal(false)}
          title="게스트 초대 링크"
        >
          <div className="space-y-stack">
            <p className="text-sm text-text-secondary">
              이 링크로 합류한 게스트는 「{trip.title}」의 {formatVisibleFeatureList(trip)}만 볼 수 있습니다.
            </p>
            {inviteLoading ? (
              <p className="text-sm text-text-secondary">초대 링크를 생성하는 중...</p>
            ) : inviteError ? (
              <p className="text-sm font-medium text-danger">{inviteError}</p>
            ) : inviteLink ? (
              <div className="flex gap-inline">
                <Input value={inviteLink} readOnly aria-label="게스트 초대 링크" />
                <Button onClick={handleCopyInvite} className="shrink-0">
                  {inviteCopied ? (
                    <>
                      <Check className="h-4 w-4" aria-hidden="true" />
                      복사됨
                    </>
                  ) : (
                    <>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      복사
                    </>
                  )}
                </Button>
              </div>
            ) : null}
          </div>
        </BottomSheet>

        <main className="w-full flex-1">
          <div
            className={cn(
              'mx-auto w-full max-w-4xl px-page-x py-page-y',
              canWrite || onDirectAdd ? 'pb-40 md:pb-24' : 'pb-24 md:pb-8',
            )}
          >
            {tripNotice && (
              <Section bordered className="mb-4 flex items-center justify-between gap-inline border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">
                <span>{tripNotice}</span>
                <button
                  type="button"
                  onClick={() => setTripNotice(null)}
                  aria-label="안내 닫기"
                  className="shrink-0 rounded-control px-2 py-1 text-xs font-bold hover:bg-surface-subtle cursor-pointer"
                >
                  닫기
                </button>
              </Section>
            )}
            {canWrite && disabledTools.length > 0 && (
              <Section bordered className="mb-4 space-y-2 p-3">
                <p className="text-sm font-bold text-text">기능 추가</p>
                <div className="flex flex-wrap gap-inline">
                  {disabledTools.map((tool) => (
                    <Button
                      key={tool}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={enablingTool !== null}
                      onClick={() => void handleEnableTool(tool)}
                    >
                      {enablingTool === tool ? '켜는 중...' : `${TOOL_LABELS[tool]} 켜기`}
                    </Button>
                  ))}
                </div>
              </Section>
            )}
            {isOverview ? (
              <TripTodayOverview />
            ) : disabledToolGuide ? (
              <Section bordered className="space-y-3 p-4">
                <p className="text-base font-bold text-text">꺼져 있는 기능이에요.</p>
                <p className="text-sm text-text-secondary">
                  {TOOL_LABELS[disabledToolGuide]} 기능을 켜면 바로 사용할 수 있어요.
                </p>
                {canWrite && (
                  <Button
                    type="button"
                    disabled={enablingTool !== null}
                    onClick={() => void handleEnableTool(disabledToolGuide)}
                  >
                    {enablingTool === disabledToolGuide ? '켜는 중...' : `${TOOL_LABELS[disabledToolGuide]} 켜기`}
                  </Button>
                )}
              </Section>
            ) : (
              <Outlet />
            )}
          </div>
        </main>

        <BottomSheet
          open={showEditTripSheet}
          onClose={() => {
            if (!editSaving) setShowEditTripSheet(false)
          }}
          title="수정"
        >
          <form onSubmit={handleSaveTripEdit} className="space-y-stack" noValidate>
            {editError && (
              <p
                role="alert"
                className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
              >
                {editError}
              </p>
            )}
            <div>
              <label htmlFor="edit-trip-title" className="mb-1 block text-sm font-bold text-text">
                제목
              </label>
              <Input
                id="edit-trip-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="제목"
                aria-label="제목"
              />
              {editErrors.title && (
                <p className="mt-1 text-xs font-semibold text-danger">{editErrors.title}</p>
              )}
            </div>
            <div className="grid grid-cols-2 gap-inline">
              <div>
                <label htmlFor="edit-trip-start" className="mb-1 block text-sm font-bold text-text">
                  시작일
                </label>
                <Input
                  id="edit-trip-start"
                  type="date"
                  value={editStartDate}
                  onChange={(e) => setEditStartDate(e.target.value)}
                  aria-label="시작일"
                />
                {editStartDate && (
                  <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                    {formatLongDateWithWeekday(editStartDate)}
                  </p>
                )}
                {editErrors.startDate && (
                  <p className="mt-1 text-xs font-semibold text-danger">
                    {editErrors.startDate}
                  </p>
                )}
              </div>
              <div>
                <label htmlFor="edit-trip-end" className="mb-1 block text-sm font-bold text-text">
                  종료일
                </label>
                <Input
                  id="edit-trip-end"
                  type="date"
                  value={editEndDate}
                  onChange={(e) => setEditEndDate(e.target.value)}
                  aria-label="종료일"
                />
                {editEndDate && (
                  <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                    {formatLongDateWithWeekday(editEndDate)}
                  </p>
                )}
                {editErrors.endDate && (
                  <p className="mt-1 text-xs font-semibold text-danger">
                    {editErrors.endDate}
                  </p>
                )}
              </div>
            </div>
            <div>
              <label htmlFor="edit-trip-budget" className="mb-1 block text-sm font-bold text-text">
                총 예산 ({trip.baseCurrency})
              </label>
              <Input
                id="edit-trip-budget"
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                min={0}
                value={editBudget}
                onChange={(e) => setEditBudget(e.target.value)}
                placeholder="총 예산 (선택)"
                aria-label="총 예산"
              />
              {editErrors.budgetAmount && (
                <p className="mt-1 text-xs font-semibold text-danger">
                  {editErrors.budgetAmount}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="edit-trip-kind" className="mb-1 block text-sm font-bold text-text">
                이름표
              </label>
              <Select
                id="edit-trip-kind"
                value={editKind}
                onChange={(e) => setEditKind(e.target.value as TripKind)}
                aria-label="이름표"
              >
                <option value="GATHERING">모임</option>
                <option value="TRIP">여행</option>
              </Select>
            </div>
            <div>
              <p className="mb-1 text-sm font-bold text-text">도구</p>
              <div className="space-y-1">
                {ALL_TRIP_TOOL_KEYS.map((tool) => (
                  <label
                    key={tool}
                    className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text"
                  >
                    <input
                      type="checkbox"
                      checked={editEnabledTools.includes(tool)}
                      onChange={(e) =>
                        setEditEnabledTools((prev) =>
                          e.target.checked
                            ? ALL_TRIP_TOOL_KEYS.filter((t) => [...prev, tool].includes(t))
                            : prev.filter((t) => t !== tool),
                        )
                      }
                      className="h-5 w-5 shrink-0 accent-accent"
                      aria-label={`${TOOL_LABELS[tool]} 켜기`}
                    />
                    <span>{TOOL_LABELS[tool]}</span>
                  </label>
                ))}
              </div>
              <p className="mt-1 text-xs font-medium text-text-secondary">
                일정은 항상 켜져 있어요.
              </p>
            </div>
            <div className="flex gap-inline pt-1">
              <Button type="submit" size="lg" className="flex-1" disabled={editSaving}>
                {editSaving ? '저장 중...' : '변경사항 저장'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={editSaving}
                onClick={() => setShowEditTripSheet(false)}
              >
                취소
              </Button>
            </div>
          </form>
        </BottomSheet>

        <BottomSheet
          open={dateChangePreview !== null}
          onClose={cancelDateChangeConfirm}
          title="일정 이동 확인"
        >
          {dateChangePreview && (
            <div className="space-y-stack">
              <p className="text-sm font-medium text-text">
                {dateChangePreview.willUnassign.length}개 일정이 미배정 보관함으로 이동합니다.
                날짜를 다시 늘리면 복원돼요.
              </p>
              {dateChangePreview.willRestore.length > 0 && (
                <p className="text-sm text-text-secondary">
                  {dateChangePreview.willRestore.length}개 일정은 원래 날짜로 복원됩니다.
                </p>
              )}
              <ul className="space-y-2">
                {dateChangePreview.willUnassign.slice(0, 5).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-baseline justify-between gap-inline rounded-control border-stroke border-line bg-surface-subtle px-3 py-2"
                  >
                    <span className="min-w-0 truncate text-sm font-semibold text-text">
                      {item.title}
                    </span>
                    <span className="shrink-0 text-xs font-medium text-text-secondary tabular-nums">
                      {formatLongDateWithWeekday(item.date)}
                    </span>
                  </li>
                ))}
              </ul>
              {dateChangePreview.willUnassign.length > 5 && (
                <p className="text-xs font-medium text-text-secondary">
                  외 {dateChangePreview.willUnassign.length - 5}개 일정이 더 이동합니다.
                </p>
              )}
              <div className="flex gap-inline pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  className="flex-1"
                  disabled={editSaving}
                  onClick={cancelDateChangeConfirm}
                >
                  취소
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  size="lg"
                  className="flex-1"
                  disabled={editSaving}
                  onClick={handleConfirmDateChange}
                >
                  {editSaving ? '저장 중...' : '미배정으로 이동하고 저장'}
                </Button>
              </div>
            </div>
          )}
        </BottomSheet>

        <BottomSheet
          open={showDeleteTripSheet}
          onClose={() => {
            if (!deletingTrip) setShowDeleteTripSheet(false)
          }}
          title="삭제 확인"
        >
          <div className="space-y-4">
            <div className="space-y-1.5">
              <p className="text-base font-extrabold text-text">{trip.title}</p>
              <p className="text-sm text-text-secondary">
                삭제하면 일정·예약·지출까지 삭제되며 되돌릴 수 없습니다.
              </p>
            </div>

            {deleteError && (
              <p
                role="alert"
                className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
              >
                {deleteError}
              </p>
            )}

            <div className="flex gap-inline pt-1">
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="flex-1"
                disabled={deletingTrip}
                onClick={() => setShowDeleteTripSheet(false)}
              >
                취소
              </Button>
              <Button
                type="button"
                variant="danger"
                size="lg"
                className="flex-1"
                disabled={deletingTrip}
                onClick={handleConfirmDeleteTrip}
              >
                {deletingTrip ? '삭제 중...' : '삭제하기'}
              </Button>
            </div>
          </div>
        </BottomSheet>

        {/*
          하단 고정 스택 (위→아래): 일정 탭 전용 칩 줄 슬롯 → 입력 바(AI/직접) → 모바일 탭바.
          칩 줄은 이 컨테이너 안에서 쌓이므로 높이를 하드코딩할 필요가 없고 기기·폰트 스케일과
          어긋나지 않습니다. 데스크톱에서는 컨테이너가 전체 폭을 차지하되 입력 버튼만
          오른쪽 아래(pr-6/pb-6)에 배치해 기존 FAB 위치를 유지합니다.
        */}
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex flex-col">
          {/* 일정 탭이 Day 칩 줄을 포털로 꽂는 슬롯. 다른 탭에서는 내용이 없어 높이가 0입니다. */}
          <div id="trip-bottom-bar-slot" className="contents" />
          {(canWrite || onDirectAdd) && (
            <div className="pointer-events-auto border-t-stroke border-line bg-surface/95 px-3 py-2 backdrop-blur-xs shadow-float md:pointer-events-none md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none md:shadow-none">
              <div className="mx-auto flex max-w-2xl items-center gap-inline md:mx-0 md:max-w-none md:justify-end md:pb-6 md:pr-6">
                {canWrite && (
                  <Button
                    type="button"
                    size="lg"
                    onClick={() => setAiInputOpen(true)}
                    aria-label="AI 입력"
                    className="min-h-[48px] flex-1 text-base md:pointer-events-auto md:flex-initial md:rounded-full md:px-6 md:shadow-float"
                  >
                    <Sparkles className="h-5 w-5" aria-hidden="true" />
                    AI 입력
                  </Button>
                )}
                {onDirectAdd && (
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={onDirectAdd}
                    aria-label="직접 입력"
                    className="min-h-[48px] shrink-0 text-base md:pointer-events-auto md:rounded-full md:px-5 md:shadow-float"
                  >
                    <Plus className="h-5 w-5" aria-hidden="true" />
                    직접 입력
                  </Button>
                )}
              </div>
            </div>
          )}

          {showTabBar && (
          <nav
            aria-label="모듈 탭 (모바일)"
            className="pointer-events-auto border-t-stroke border-line bg-surface/95 backdrop-blur-xs pb-[env(safe-area-inset-bottom)] md:hidden"
          >
            <div
              className="mx-auto grid max-w-2xl"
              style={{ gridTemplateColumns: `repeat(${visibleModuleTabs.length + 1}, minmax(0, 1fr))` }}
            >
              <NavLink
                to={basePath}
                end
                className={({ isActive }) =>
                  cn(
                    'flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[13px] font-bold transition-colors',
                    isActive ? 'text-accent' : 'text-text-secondary hover:text-text',
                  )
                }
              >
                <Home className="h-5 w-5" aria-hidden="true" />
                <span>오늘</span>
              </NavLink>
              {visibleModuleTabs.map((tab) => {
                const Icon = tab.icon
                return (
                  <NavLink
                    key={tab.key}
                    to={`${basePath}/${tab.key}`}
                    className={({ isActive }) =>
                      cn(
                        'flex min-h-[58px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[13px] font-bold transition-colors',
                        isActive ? 'text-accent' : 'text-text-secondary hover:text-text',
                      )
                    }
                  >
                    <Icon className="h-5 w-5" aria-hidden="true" />
                    <span>{tab.label}</span>
                  </NavLink>
                )
              })}
            </div>
          </nav>
          )}
        </div>

        {canWrite && (
          <>
            <VoiceInputSheet
              open={aiInputOpen}
              onClose={() => setAiInputOpen(false)}
              trip={trip}
              participants={participants}
              currentUser={currentUser}
              onSaved={handleAiSaved}
            />
            <TripExportSheet
              open={showExportSheet}
              onClose={() => setShowExportSheet(false)}
              trip={trip}
            />
            <TripImportSheet
              open={showImportSheet}
              onClose={() => setShowImportSheet(false)}
              trip={trip}
              onApplied={handleImportApplied}
            />
          </>
        )}
        {canDelete && (
          <TripApiKeysSheet
            open={showApiKeysSheet}
            onClose={() => setShowApiKeysSheet(false)}
            tripId={trip.id}
          />
        )}
      </div>
    </TripContext.Provider>
  )
}
