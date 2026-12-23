import * as React from 'react'
import { useSearchParams } from 'react-router'
import { Cake, ChevronLeft, ChevronRight, Gift, Plus, Trash2 } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { TimeField } from '../../components/ui/TimeField'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select, Textarea } from '../../components/ui/input'
import { Section, SectionHeader } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  createFamilyEvent,
  deleteFamilyEvent,
  type FamilyEventItem,
  type FamilyEventKind,
  type FamilyEventOccurrenceItem,
  type FamilyMemberItem,
  type FamilySummary,
  type UpcomingFamilyEventItem,
  getCurrentUser,
  getFamilyEvent,
  listFamilyEvents,
  listFamilyMembers,
  listFamilies,
  listUpcomingFamilyEvents,
  updateFamily,
  updateFamilyEvent,
} from '../../lib/api-client'
import { hasCalendarFeature, toggleFeature } from '../../lib/family-features'
import { formatDateRangeWithWeekday, formatLongDateWithWeekday } from '../../lib/format-date'
import {
  buildMonthGrid,
  defaultRepeatForKind,
  monthCursorOf,
  shiftMonth,
  shouldReleaseCalendarInitialLoading,
  todayInKst,
  type MonthCursor,
} from '../../../core/lib/calendar'
import { formatTime } from '../../../core/lib/time-format'
import {
  calendarEventFormFromEvent,
  calendarEventFormTimeError,
  calendarEventPayloadFromForm,
  defaultCalendarEventForm,
  familyEventKindLabel,
  groupOccurrencesByDate,
  monthTitleLabel,
  personDisplayLabel,
  type EventFormState,
} from '../../lib/calendar-helpers'
import { cn } from '../../lib/utils'

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const

function KindIcon({ kind, className }: { kind: FamilyEventKind; className?: string }) {
  if (kind === 'BIRTHDAY') return <Cake className={className} aria-hidden="true" />
  if (kind === 'ANNIVERSARY') return <Gift className={className} aria-hidden="true" />
  return null
}

export function CalendarPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const familyParam = searchParams.get('familyId') || ''
  const { timeFormat } = useTimeFormat()

  // "Today" follows KST everywhere (grid highlight, selection, D-day), matching the server.
  const [today, setToday] = React.useState(() => todayInKst())

  // Keep "today" fresh across KST midnight while the page stays open:
  // re-check on focus/visibility regain and once a minute.
  React.useEffect(() => {
    const refreshToday = () => {
      const next = todayInKst()
      setToday((prev) => (prev === next ? prev : next))
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refreshToday()
    }
    window.addEventListener('focus', refreshToday)
    document.addEventListener('visibilitychange', onVisibilityChange)
    const intervalId = window.setInterval(refreshToday, 60_000)
    return () => {
      window.removeEventListener('focus', refreshToday)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.clearInterval(intervalId)
    }
  }, [])
  const [cursor, setCursor] = React.useState<MonthCursor>(() => monthCursorOf(today) ?? { year: 2026, month: 12 })
  const [selectedDate, setSelectedDate] = React.useState(today)

  const [families, setFamilies] = React.useState<FamilySummary[]>([])
  const [selectedId, setSelectedId] = React.useState('')
  const [occurrences, setOccurrences] = React.useState<FamilyEventOccurrenceItem[]>([])
  const [upcoming, setUpcoming] = React.useState<UpcomingFamilyEventItem[]>([])
  const [members, setMembers] = React.useState<FamilyMemberItem[]>([])
  const [meId, setMeId] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [familiesInitialized, setFamiliesInitialized] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [featureDisabled, setFeatureDisabled] = React.useState(false)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [membersError, setMembersError] = React.useState(false)
  const [enabling, setEnabling] = React.useState(false)

  const [daySheetOpen, setDaySheetOpen] = React.useState(false)
  const [formOpen, setFormOpen] = React.useState(false)
  const [editingEvent, setEditingEvent] = React.useState<Pick<FamilyEventItem, 'id' | 'version'> | null>(null)
  const [form, setForm] = React.useState<EventFormState>(() => defaultCalendarEventForm(today))
  const [formError, setFormError] = React.useState<string | null>(null)
  const [formNotice, setFormNotice] = React.useState<string | null>(null)
  const [formSaving, setFormSaving] = React.useState(false)

  const loadSeq = React.useRef(0)

  const grid = React.useMemo(() => buildMonthGrid(cursor.year, cursor.month), [cursor])
  const rangeFrom = grid[0]![0]!.date
  const rangeTo = grid[grid.length - 1]![6]!.date
  const byDate = React.useMemo(
    () => groupOccurrencesByDate(occurrences, rangeFrom, rangeTo),
    [occurrences, rangeFrom, rangeTo],
  )
  const selectedDayEvents = byDate.get(selectedDate) ?? []

  const defaultFamily = React.useMemo(
    () => families.find((f) => hasCalendarFeature(f.enabledFeatures)) ?? families[0] ?? null,
    [families],
  )
  const selectedFamily =
    families.find((f) => f.id === familyParam) ??
    families.find((f) => f.id === selectedId) ??
    defaultFamily
  const familyId = selectedFamily?.id ?? ''

  const myRole = React.useMemo(
    () => members.find((m) => m.id === meId)?.role ?? null,
    [members, meId],
  )
  const canEdit = myRole === 'OWNER' || myRole === 'MEMBER'
  const isOwner = myRole === 'OWNER'
  const calendarEnabled = selectedFamily ? hasCalendarFeature(selectedFamily.enabledFeatures) && !featureDisabled : false

  const loadFamilies = React.useCallback(async (): Promise<FamilySummary[] | null> => {
    try {
      const [familyRows, me] = await Promise.all([listFamilies(), getCurrentUser().catch(() => null)])
      setFamilies(familyRows)
      setMeId(me?.id ?? null)
      return familyRows
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '가족 목록을 불러오지 못했습니다.')
      return null
    }
  }, [])

  const loadData = React.useCallback(async (targetFamilyId: string, from: string, to: string) => {
    const seq = ++loadSeq.current
    if (!targetFamilyId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    setFeatureDisabled(false)
    setMembersError(false)
    let membersFailed = false
    try {
      const [eventRows, upcomingRows, memberRows] = await Promise.all([
        listFamilyEvents(targetFamilyId, from, to),
        listUpcomingFamilyEvents(targetFamilyId, 5),
        listFamilyMembers(targetFamilyId).catch(() => {
          membersFailed = true
          return [] as FamilyMemberItem[]
        }),
      ])
      if (loadSeq.current !== seq) return
      setOccurrences(eventRows)
      setUpcoming(upcomingRows)
      setMembers(memberRows)
      setMembersError(membersFailed)
    } catch (err) {
      if (loadSeq.current !== seq) return
      if (err instanceof ApiError && err.code === 'FEATURE_DISABLED') {
        setFeatureDisabled(true)
        setOccurrences([])
        setUpcoming([])
        try {
          const fetchedMembers = await listFamilyMembers(targetFamilyId)
          if (loadSeq.current !== seq) return
          setMembers(fetchedMembers)
          setMembersError(false)
        } catch {
          if (loadSeq.current !== seq) return
          setMembers([])
          setMembersError(true)
        }
      } else {
        setLoadError(err instanceof ApiError ? err.message : '캘린더를 불러오지 못했습니다.')
      }
    } finally {
      if (loadSeq.current === seq) setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    let cancelled = false
    void loadFamilies().then((rows) => {
      if (cancelled) return
      setFamiliesInitialized(true)
      // No family selected yet (load failed or the user belongs to none):
      // release the initial loading flag so ErrorState/EmptyState can render.
      if (
        shouldReleaseCalendarInitialLoading({
          initialized: true,
          hasSelectedFamily: Boolean(rows?.length),
          failed: rows === null,
        })
      ) {
        setLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadFamilies])

  React.useEffect(() => {
    if (!familiesInitialized) return
    if (!familyId) {
      setLoading(false)
      return
    }
    void loadData(familyId, rangeFrom, rangeTo)
  }, [familiesInitialized, familyId, rangeFrom, rangeTo, loadData])

  async function handleRetryLoad() {
    setLoading(true)
    setLoadError(null)
    if (!familiesInitialized || !familyId) {
      const rows = await loadFamilies()
      setFamiliesInitialized(true)
      if (!rows?.length) setLoading(false)
      return
    }
    await loadData(familyId, rangeFrom, rangeTo)
  }

  function changeFamily(nextId: string) {
    setSelectedId(nextId)
    const next = new URLSearchParams(searchParams)
    next.set('familyId', nextId)
    setSearchParams(next)
  }

  async function handleEnableCalendar() {
    if (!selectedFamily) return
    setEnabling(true)
    setActionError(null)
    try {
      const updated = await updateFamily(selectedFamily.id, {
        enabledFeatures: toggleFeature(selectedFamily.enabledFeatures, 'calendar', true),
        version: selectedFamily.version,
      })
      setFamilies((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
      setFeatureDisabled(false)
      await loadData(updated.id, rangeFrom, rangeTo)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '캘린더 모듈을 켜지 못했습니다. (Owner 권한 필요)')
    } finally {
      setEnabling(false)
    }
  }

  function openCreate(date: string) {
    setEditingEvent(null)
    setForm(defaultCalendarEventForm(date))
    setFormError(null)
    setFormNotice(null)
    setFormOpen(true)
  }

  function openEdit(event: FamilyEventOccurrenceItem | UpcomingFamilyEventItem) {
    setEditingEvent({ id: event.id, version: event.version })
    setForm(calendarEventFormFromEvent(event))
    setFormError(null)
    setFormNotice(null)
    setDaySheetOpen(false)
    setFormOpen(true)
  }

  function handleFormKindChange(kind: FamilyEventKind) {
    setForm((prev) => ({
      ...prev,
      kind,
      repeat: defaultRepeatForKind(kind),
      endDate: kind === 'EVENT' ? prev.endDate : prev.startDate,
    }))
  }

  async function handleSaveForm(e: React.FormEvent) {
    e.preventDefault()
    if (!form.title.trim()) {
      setFormError('제목을 입력해 주세요.')
      return
    }
    if (!form.startDate) {
      setFormError('날짜를 선택해 주세요.')
      return
    }
    if (form.kind === 'EVENT' && form.endDate && form.endDate < form.startDate) {
      setFormError('종료 날짜는 시작 날짜보다 빠를 수 없습니다.')
      return
    }
    if (form.kind === 'EVENT' && !form.isAllDay && !form.startTime) {
      setFormError('시작 시간을 선택해 주세요.')
      return
    }
    const timeError = calendarEventFormTimeError(form)
    if (timeError) {
      setFormError(timeError)
      return
    }
    const payload = calendarEventPayloadFromForm(form)
    setFormSaving(true)
    setFormError(null)
    setFormNotice(null)
    try {
      if (editingEvent) {
        // An unchanged departed person is omitted from the PATCH so an
        // unrelated edit is not rejected; the server keeps the stored value.
        const personStillMember =
          !payload.personUserId || members.some((m) => m.id === payload.personUserId)
        if (personStillMember) {
          await updateFamilyEvent(familyId, editingEvent.id, { ...payload, version: editingEvent.version })
        } else {
          const { personUserId: _omitted, ...payloadWithoutPerson } = payload
          await updateFamilyEvent(familyId, editingEvent.id, {
            ...payloadWithoutPerson,
            version: editingEvent.version,
          })
        }
      } else {
        await createFamilyEvent(familyId, payload)
      }
      setFormOpen(false)
      setEditingEvent(null)
      await loadData(familyId, rangeFrom, rangeTo)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && editingEvent) {
        // Fetch the freshest copy by id — an event opened from "다가오는 기념일"
        // usually sits outside the visible month grid, so a range lookup misses it.
        const fresh = await getFamilyEvent(familyId, editingEvent.id).catch(() => null)
        if (fresh) {
          setEditingEvent({ id: fresh.id, version: fresh.version })
          setForm(calendarEventFormFromEvent(fresh))
          setFormNotice('다른 곳에서 먼저 변경되었어요. 최신 내용으로 다시 저장해 주세요.')
          await loadData(familyId, rangeFrom, rangeTo)
          return
        }
        // Could not confirm the latest copy: keep the form (and its edits) open
        // instead of assuming the event was deleted, and refresh the lists.
        setFormError('다른 곳에서 변경되었어요. 폼을 닫고 다시 열어 최신 내용을 확인해 주세요.')
        await loadData(familyId, rangeFrom, rangeTo)
      } else {
        setFormError(err instanceof ApiError ? err.message : '저장하지 못했습니다.')
      }
    } finally {
      setFormSaving(false)
    }
  }

  async function handleDeleteEditing() {
    if (!editingEvent) return
    if (!window.confirm('이 일정을 삭제할까요?')) return
    setFormSaving(true)
    setFormError(null)
    setFormNotice(null)
    try {
      await deleteFamilyEvent(familyId, editingEvent.id, editingEvent.version)
      setFormOpen(false)
      setEditingEvent(null)
      await loadData(familyId, rangeFrom, rangeTo)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Refresh the version from the server copy so a retry can succeed
        // instead of repeating the same stale-version 409 forever.
        const fresh = await getFamilyEvent(familyId, editingEvent.id).catch(() => null)
        if (fresh) {
          setEditingEvent({ id: fresh.id, version: fresh.version })
          setFormNotice('다른 곳에서 먼저 변경되었어요. 최신 상태로 다시 삭제할 수 있습니다.')
          await loadData(familyId, rangeFrom, rangeTo)
          return
        }
        setFormError('다른 곳에서 변경되었어요. 폼을 닫고 다시 열어 최신 내용을 확인해 주세요.')
        await loadData(familyId, rangeFrom, rangeTo)
      } else {
        setFormError(err instanceof ApiError ? err.message : '삭제하지 못했습니다.')
      }
    } finally {
      setFormSaving(false)
    }
  }

  function selectDate(date: string) {
    setSelectedDate(date)
    setDaySheetOpen(true)
  }

  function timeRangeLabel(event: Pick<FamilyEventOccurrenceItem, 'isAllDay' | 'startTime' | 'endTime'>): string | null {
    if (event.isAllDay) return '종일'
    if (!event.startTime) return null
    return event.endTime && event.endTime !== event.startTime
      ? `${formatTime(event.startTime, timeFormat)} ~ ${formatTime(event.endTime, timeFormat)}`
      : formatTime(event.startTime, timeFormat)
  }

  function renderEventRow(event: FamilyEventOccurrenceItem) {
    const person = personDisplayLabel(event.personUserId, members)
    const multiDay = event.occurrenceEndDate > event.occurrenceStartDate
    const content = (
      <>
        <span className="flex min-w-0 flex-1 items-start gap-inline">
          <KindIcon kind={event.kind} className="mt-0.5 h-5 w-5 shrink-0 text-accent" />
          <span className="min-w-0">
            <span className="block break-words text-base font-semibold text-text">{event.title}</span>
            <span className="mt-0.5 flex flex-wrap items-center gap-inline">
              <Badge variant={event.kind === 'EVENT' ? 'default' : 'accent'}>{familyEventKindLabel(event.kind)}</Badge>
              {person && <Badge variant="accent">{person}</Badge>}
              <span className="text-xs font-medium text-text-secondary">
                {timeRangeLabel(event)}
                {multiDay ? ` · ${formatDateRangeWithWeekday(event.occurrenceStartDate, event.occurrenceEndDate)}` : ''}
              </span>
            </span>
            {event.note && <span className="mt-1 block break-words whitespace-pre-wrap text-sm text-text-secondary">{event.note}</span>}
          </span>
        </span>
      </>
    )
    if (!canEdit) {
      return (
        <li key={`${event.id}-${event.occurrenceStartDate}`} className="px-row-x py-row-y">
          <div className="flex items-center">{content}</div>
        </li>
      )
    }
    return (
      <li key={`${event.id}-${event.occurrenceStartDate}`}>
        <button
          type="button"
          onClick={() => openEdit(event)}
          aria-label={`${event.title} 수정`}
          className="flex min-h-[44px] w-full cursor-pointer items-center px-row-x py-row-y text-left hover:bg-surface-subtle"
        >
          {content}
        </button>
      </li>
    )
  }

  const showFamilyDisabled = Boolean(selectedFamily && !calendarEnabled)

  return (
    <AppShell title="캘린더">
      <div className="space-y-section-gap">
        {families.length > 1 ? (
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-family">
              가족 선택
            </label>
            <Select
              id="calendar-family"
              value={familyId}
              onChange={(e) => changeFamily(e.target.value)}
              aria-label="가족 선택"
            >
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} {!hasCalendarFeature(f.enabledFeatures) ? '(캘린더 모듈 비활성)' : ''}
                </option>
              ))}
            </Select>
          </div>
        ) : selectedFamily ? (
          <p className="text-sm font-bold text-text-secondary">{selectedFamily.name}</p>
        ) : null}

        {actionError && (
          <Section bordered role="alert" className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
            {actionError}
          </Section>
        )}

        {membersError && !loading && (
          <Section bordered role="alert" className="border-warn-border bg-warn-soft px-row-x py-3 text-sm font-medium text-warn">
            구성원 목록을 불러오지 못해 권한과 이름을 표시할 수 없습니다. 새로고침으로 다시 시도해 주세요.
          </Section>
        )}

        {loading ? (
          <LoadingState message="캘린더를 불러오는 중입니다..." />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => void handleRetryLoad()} />
        ) : !selectedFamily ? (
          <EmptyState title="소속된 가족이 없습니다" description="가족을 만든 뒤 공유 일정을 시작해 보세요." />
        ) : showFamilyDisabled ? (
          <Section bordered className="border-warn-border bg-warn-soft px-row-x py-4">
            <p className="text-sm font-semibold text-warn">이 가족의 캘린더 모듈이 꺼져 있습니다.</p>
            <p className="mt-1 text-sm text-text-secondary">Owner가 가족 상세 설정에서 캘린더 모듈을 켤 수 있습니다.</p>
            {isOwner && (
              <Button className="mt-3" onClick={() => void handleEnableCalendar()} disabled={enabling}>
                {enabling ? '켜는 중...' : '캘린더 모듈 켜기'}
              </Button>
            )}
          </Section>
        ) : (
          <>
            {!canEdit && members.length > 0 && (
              <p className="px-1 text-sm font-medium text-text-secondary">열람 권한이라 일정을 수정할 수 없습니다.</p>
            )}

            <div className="flex items-center justify-between gap-inline px-1">
              <button
                type="button"
                aria-label="지난달"
                onClick={() => setCursor((c) => shiftMonth(c, -1))}
                className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text"
              >
                <ChevronLeft className="h-6 w-6" aria-hidden="true" />
              </button>
              <h2 className="text-lg font-extrabold text-text">{monthTitleLabel(cursor.year, cursor.month)}</h2>
              <div className="flex items-center">
                <button
                  type="button"
                  onClick={() => { setCursor(monthCursorOf(today) ?? cursor); setSelectedDate(today) }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center rounded-control px-2 text-sm font-bold text-accent hover:bg-surface-subtle"
                >
                  오늘
                </button>
                <button
                  type="button"
                  aria-label="다음달"
                  onClick={() => setCursor((c) => shiftMonth(c, 1))}
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text"
                >
                  <ChevronRight className="h-6 w-6" aria-hidden="true" />
                </button>
              </div>
            </div>

            <Section bordered className="px-2 py-2">
              <div className="grid grid-cols-7" role="row" aria-label="요일">
                {WEEKDAYS.map((label, index) => (
                  <div
                    key={label}
                    className={cn(
                      'py-1 text-center text-xs font-bold',
                      index === 0 ? 'text-danger' : index === 6 ? 'text-accent' : 'text-text-secondary',
                    )}
                  >
                    {label}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {grid.flat().map((cell) => {
                  const dayEvents = byDate.get(cell.date) ?? []
                  const isToday = cell.date === today
                  const isSelected = cell.date === selectedDate
                  return (
                    <button
                      key={cell.date}
                      type="button"
                      onClick={() => selectDate(cell.date)}
                      aria-label={`${formatLongDateWithWeekday(cell.date)}${dayEvents.length ? `, 일정 ${dayEvents.length}개` : ', 일정 없음'}`}
                      aria-pressed={isSelected}
                      className={cn(
                        'flex min-h-[52px] cursor-pointer flex-col items-center gap-1 rounded-control px-0.5 py-1.5 transition-colors hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
                        isSelected && 'bg-accent-soft',
                        !cell.inMonth && 'opacity-40',
                      )}
                    >
                      <span
                        className={cn(
                          'flex h-7 w-7 items-center justify-center rounded-full text-sm tabular-nums',
                          isToday ? 'bg-accent-solid font-extrabold text-on-accent' : 'font-semibold text-text',
                        )}
                      >
                        {cell.day}
                      </span>
                      {dayEvents.length > 0 && (
                        <span className="flex items-center gap-0.5" aria-hidden="true">
                          {dayEvents.slice(0, 3).map((event, index) => (
                            event.kind === 'EVENT'
                              ? <span key={`${event.id}-${index}`} className="h-1.5 w-1.5 rounded-full bg-accent-solid" />
                              : <KindIcon key={`${event.id}-${index}`} kind={event.kind} className="h-3.5 w-3.5 text-accent" />
                          ))}
                          {dayEvents.length > 3 && <span className="text-[10px] font-bold text-muted">+{dayEvents.length - 3}</span>}
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </Section>

            <div className="space-y-2 pb-28">
              <SectionHeader title="다가오는 기념일" description="생일과 기념일을 가까운 순으로 보여줍니다." />
              {upcoming.length === 0 ? (
                <EmptyState title="다가오는 생일·기념일이 없습니다" description="생일이나 기념일을 등록하면 이곳에 D-day와 함께 표시됩니다." />
              ) : (
                <Section>
                  <ul className="divide-stroke">
                    {upcoming.map((item) => {
                      const person = personDisplayLabel(item.personUserId, members)
                      const row = (
                        <>
                          <KindIcon kind={item.kind} className="h-5 w-5 shrink-0 text-accent" />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-base font-semibold text-text">
                              {item.title}
                              {person ? <span className="text-text-secondary"> · {person}</span> : ''}
                            </span>
                            <span className="text-sm text-text-secondary">{formatLongDateWithWeekday(item.date)}</span>
                          </span>
                          <Badge variant={item.daysUntil === 0 ? 'accent' : item.daysUntil <= 3 ? 'warn' : 'default'}>
                            {item.dDayLabel}
                          </Badge>
                        </>
                      )
                      return (
                        <li key={item.id}>
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={() => openEdit(item)}
                              aria-label={`${item.title} 수정`}
                              className="flex min-h-[44px] w-full cursor-pointer items-center gap-inline px-row-x py-row-y text-left hover:bg-surface-subtle"
                            >
                              {row}
                            </button>
                          ) : (
                            <div className="flex min-h-[44px] items-center gap-inline px-row-x py-row-y">{row}</div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                </Section>
              )}
            </div>
          </>
        )}
      </div>

      {!loading && !loadError && selectedFamily && calendarEnabled && canEdit && (
        <div className="fixed inset-x-0 bottom-[calc(58px+env(safe-area-inset-bottom)+8px)] z-20">
          <div className="mx-auto w-full max-w-2xl px-page-x">
            <Button size="lg" className="w-full shadow-float" onClick={() => openCreate(selectedDate)}>
              <Plus className="h-5 w-5" aria-hidden="true" />
              일정 추가
            </Button>
          </div>
        </div>
      )}

      <BottomSheet
        open={daySheetOpen}
        onClose={() => setDaySheetOpen(false)}
        title={formatLongDateWithWeekday(selectedDate)}
      >
        <div className="space-y-stack">
          {selectedDayEvents.length === 0 ? (
            <EmptyState title="이 날의 일정이 없습니다" description="아래 버튼으로 새 일정을 추가해 보세요." />
          ) : (
            <Section>
              <ul className="divide-stroke">{selectedDayEvents.map((e) => renderEventRow(e))}</ul>
            </Section>
          )}
          {canEdit && (
            <Button
              size="lg"
              className="w-full"
              onClick={() => {
                setDaySheetOpen(false)
                openCreate(selectedDate)
              }}
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
              이 날짜에 일정 추가
            </Button>
          )}
        </div>
      </BottomSheet>

      <BottomSheet
        open={formOpen}
        onClose={() => {
          if (!formSaving) {
            setFormOpen(false)
            setEditingEvent(null)
          }
        }}
        title={editingEvent ? `${familyEventKindLabel(form.kind)} 수정` : '새 일정'}
      >
        <form onSubmit={handleSaveForm} className="space-y-stack" noValidate>
          {formNotice && (
            <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">{formNotice}</p>
          )}
          {formError && (
            <p role="alert" className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
              {formError}
            </p>
          )}
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-kind">종류</label>
            <Select
              id="calendar-event-kind"
              value={form.kind}
              onChange={(e) => handleFormKindChange(e.target.value as FamilyEventKind)}
              aria-label="종류"
            >
              <option value="EVENT">일정</option>
              <option value="BIRTHDAY">생일</option>
              <option value="ANNIVERSARY">기념일</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-title">제목</label>
            <Input
              id="calendar-event-title"
              value={form.title}
              onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
              placeholder={form.kind === 'BIRTHDAY' ? '예: 엄마 생신' : form.kind === 'ANNIVERSARY' ? '예: 결혼 10주년' : '예: 가족 나들이'}
              aria-label="제목"
            />
          </div>
          {form.kind === 'BIRTHDAY' && (
            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-person">생일인 가족</label>
              <Select
                id="calendar-event-person"
                value={form.personUserId}
                onChange={(e) => setForm((prev) => ({ ...prev, personUserId: e.target.value }))}
                aria-label="생일인 가족"
              >
                <option value="">미지정</option>
                {form.personUserId && !members.some((m) => m.id === form.personUserId) && (
                  <option value={form.personUserId}>탈퇴한 구성원</option>
                )}
                {members.map((m) => (
                  <option key={m.id} value={m.id}>{m.name}</option>
                ))}
              </Select>
            </div>
          )}
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-start">
              {form.kind === 'EVENT' ? '시작 날짜' : '날짜 (매년 반복)'}
            </label>
            <Input
              id="calendar-event-start"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm((prev) => ({ ...prev, startDate: e.target.value, endDate: prev.kind === 'EVENT' ? prev.endDate : e.target.value }))}
              aria-label="시작 날짜"
            />
            {form.startDate && <p className="mt-1 text-xs font-medium text-text-secondary">{formatLongDateWithWeekday(form.startDate)}</p>}
          </div>
          {form.kind === 'EVENT' && (
            <>
              <div>
                <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-end">종료 날짜</label>
                <Input
                  id="calendar-event-end"
                  type="date"
                  value={form.endDate}
                  min={form.startDate || undefined}
                  onChange={(e) => setForm((prev) => ({ ...prev, endDate: e.target.value }))}
                  aria-label="종료 날짜"
                />
                {form.endDate && <p className="mt-1 text-xs font-medium text-text-secondary">{formatLongDateWithWeekday(form.endDate)}</p>}
              </div>
              <label className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text">
                <input
                  type="checkbox"
                  checked={form.isAllDay}
                  onChange={(e) => setForm((prev) => ({ ...prev, isAllDay: e.target.checked }))}
                  className="h-5 w-5 shrink-0 accent-accent"
                  aria-label="종일 일정"
                />
                종일 일정
              </label>
              {!form.isAllDay && (
                <div className="grid grid-cols-2 gap-inline">
                  <div>
                    <span className="mb-1 block text-sm font-bold text-text">시작 시간</span>
                    <TimeField
                      value={form.startTime}
                      onChange={(value) => setForm((prev) => ({ ...prev, startTime: value }))}
                      ariaLabel="시작 시간"
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-sm font-bold text-text">종료 시간</span>
                    <TimeField
                      value={form.endTime}
                      onChange={(value) => setForm((prev) => ({ ...prev, endTime: value }))}
                      ariaLabel="종료 시간"
                    />
                  </div>
                </div>
              )}
            </>
          )}
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-repeat">반복</label>
            <Select
              id="calendar-event-repeat"
              value={form.repeat}
              onChange={(e) => setForm((prev) => ({ ...prev, repeat: e.target.value as EventFormState['repeat'] }))}
              aria-label="반복"
            >
              <option value="NONE">반복 없음</option>
              <option value="YEARLY">매년 반복</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="calendar-event-note">메모 (선택)</label>
            <Textarea
              id="calendar-event-note"
              value={form.note}
              onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
              placeholder="자세한 내용"
            />
          </div>
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={formSaving}>
              {formSaving ? '저장 중...' : editingEvent ? '저장하기' : '추가하기'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              disabled={formSaving}
              onClick={() => {
                setFormOpen(false)
                setEditingEvent(null)
              }}
            >
              취소
            </Button>
          </div>
          {editingEvent && (
            <Button
              type="button"
              variant="ghost"
              className="w-full text-danger hover:bg-danger-soft"
              disabled={formSaving}
              onClick={() => void handleDeleteEditing()}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" /> 삭제하기
            </Button>
          )}
        </form>
      </BottomSheet>
    </AppShell>
  )
}
