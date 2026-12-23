import * as React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Calendar, ChevronRight, MapPin, Plus, Wallet } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type FamilyMemberItem,
  type FamilySummary,
  type TripSummary,
  createTrip,
  getCurrentUser,
  listFamilyMembers,
  listFamilies,
  listTrips,
  updateFamily,
} from '../../lib/api-client'
import { hasFeature, toggleFeature } from '../../lib/family-features'
import {
  formatDateRangeWithWeekday,
  formatDateWithWeekday,
  formatLongDateWithWeekday,
} from '../../lib/format-date'
import {
  addDaysToDateString,
  computeDDayLabel,
  enabledToolsForKind,
  formatCurrency,
  getMultiDayError,
  isViewOnlyFamilyRole,
  resolveCreateTripKind,
  resolveTripDisplayInfo,
  validateTripForm,
} from '../../lib/trip-helpers'

const STATUS_FILTERS: Array<{ value: string; label: string }> = [
  { value: 'ALL', label: '전체' },
  { value: 'UPCOMING', label: '예정/계획' },
  { value: 'ONGOING', label: '진행 중' },
  { value: 'COMPLETED', label: '완료' },
]

function todayLocalStr(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function TripsListPage({ initialCreateOpen = false }: { initialCreateOpen?: boolean }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [trips, setTrips] = React.useState<TripSummary[]>([])
  const [families, setFamilies] = React.useState<FamilySummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [showCreate, setShowCreate] = React.useState(initialCreateOpen)

  const [hostFamilyId, setHostFamilyId] = React.useState('')
  const [title, setTitle] = React.useState('')
  const [destination, setDestination] = React.useState('')
  const [startDate, setStartDate] = React.useState(todayLocalStr)
  const [endDate, setEndDate] = React.useState(todayLocalStr)
  const [multiDay, setMultiDay] = React.useState(false)
  const [firstPlaceName, setFirstPlaceName] = React.useState('')
  const [budgetAmount, setBudgetAmount] = React.useState('')
  const [showMore, setShowMore] = React.useState(false)
  const [familyMembers, setFamilyMembers] = React.useState<FamilyMemberItem[]>([])
  const [currentUserId, setCurrentUserId] = React.useState('')
  const [selectedParticipantIds, setSelectedParticipantIds] = React.useState<string[]>([])
  const [membersLoading, setMembersLoading] = React.useState(false)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})
  const [submitting, setSubmitting] = React.useState(false)
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [enablingTrips, setEnablingTrips] = React.useState(false)

  const statusFilter = (searchParams.get('status') || 'ALL').toUpperCase()
  const familyFilter = searchParams.get('familyId') || ''

  const loadData = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [tripRows, familyRows] = await Promise.all([listTrips(), listFamilies()])
      setTrips(tripRows)
      setFamilies(familyRows)
      const tripsEnabledFamily =
        familyRows.find((f) => f.enabledFeatures.includes('trips')) || familyRows[0]
      if (tripsEnabledFamily) {
        setHostFamilyId((prev) => prev || tripsEnabledFamily.id)
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '목록을 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    loadData()
  }, [loadData])

  React.useEffect(() => {
    if (initialCreateOpen) setShowCreate(true)
  }, [initialCreateOpen])

  React.useEffect(() => {
    if (!hostFamilyId) {
      setFamilyMembers([])
      return
    }
    let cancelled = false
    setMembersLoading(true)
    Promise.all([listFamilyMembers(hostFamilyId), getCurrentUser().catch(() => null)])
      .then(([members, me]) => {
        if (cancelled) return
        setFamilyMembers(members)
        if (me) {
          setCurrentUserId(me.id)
          setSelectedParticipantIds([me.id])
        } else {
          setSelectedParticipantIds([])
        }
      })
      .catch(() => {
        if (!cancelled) setFamilyMembers([])
      })
      .finally(() => {
        if (!cancelled) setMembersLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [hostFamilyId])

  const filteredTrips = React.useMemo(() => {
    return trips.filter((trip) => {
      if (familyFilter && trip.hostFamilyId !== familyFilter) return false
      if (statusFilter === 'UPCOMING') {
        return trip.status === 'PLANNING' || trip.status === 'UPCOMING'
      }
      if (statusFilter !== 'ALL' && trip.status !== statusFilter) return false
      return true
    })
  }, [trips, statusFilter, familyFilter])

  const selectedFamily = React.useMemo(
    () => families.find((f) => f.id === hostFamilyId) ?? null,
    [families, hostFamilyId],
  )

  async function handleEnableTripsForFamily(family: FamilySummary) {
    setEnablingTrips(true)
    setSubmitError(null)
    try {
      const updated = await updateFamily(family.id, {
        enabledFeatures: toggleFeature(family.enabledFeatures, 'trips', true),
        version: family.version,
      })
      setFamilies((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
    } catch (err) {
      setSubmitError(
        err instanceof ApiError ? err.message : '같이 모듈을 켜지 못했습니다. (Owner 권한 필요)',
      )
    } finally {
      setEnablingTrips(false)
    }
  }

  function handleMultiDayChange(checked: boolean) {
    setMultiDay(checked)
    if (!checked) {
      setEndDate(startDate)
    } else {
      setEndDate(addDaysToDateString(startDate || todayLocalStr(), 1))
    }
  }

  function toggleParticipant(userId: string, checked: boolean) {
    setSelectedParticipantIds((prev) =>
      checked ? [...new Set([...prev, userId])] : prev.filter((id) => id !== userId),
    )
  }

  async function handleCreateTrip(e: React.FormEvent) {
    e.preventDefault()
    const effectiveEndDate = multiDay ? endDate : startDate
    const multiDayError = getMultiDayError(startDate, endDate, multiDay)
    if (multiDayError) {
      setFormErrors({ endDate: multiDayError })
      return
    }
    const validation = validateTripForm({
      hostFamilyId,
      title,
      startDate,
      endDate: effectiveEndDate,
      budgetAmount: budgetAmount.trim() || null,
    })
    if (!validation.ok) {
      setFormErrors(validation.errors)
      return
    }
    setFormErrors({})
    setSubmitting(true)
    setSubmitError(null)
    try {
      const kind = resolveCreateTripKind(startDate, effectiveEndDate)
      const created = await createTrip({
        hostFamilyId,
        title: title.trim(),
        destination: destination.trim() || null,
        startDate,
        endDate: effectiveEndDate,
        budgetAmount: budgetAmount.trim() ? Number(budgetAmount.trim()) : null,
        baseCurrency: 'KRW',
        kind,
        enabledTools: enabledToolsForKind(kind),
        firstPlaceName: firstPlaceName.trim() || null,
        participantUserIds: selectedParticipantIds,
      })
      setTrips((prev) => [created, ...prev])
      setShowCreate(false)
      navigate(`/trips/${encodeURIComponent(created.id)}/itinerary`)
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : '만들지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AppShell
      title="같이"
      rightAction={
        <Button size="sm" onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          새로 만들기
        </Button>
      }
    >
      <div className="space-y-section-gap">
        <BottomSheet
          open={showCreate}
          onClose={() => {
            if (!submitting) setShowCreate(false)
          }}
          title="새로 만들기"
        >
          <form onSubmit={handleCreateTrip} className="space-y-stack">
            <p className="text-sm text-text-secondary">
              제목과 날짜만으로 만들 수 있어요. 함께할 사람만 볼 수 있어요.
            </p>
            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-family">
                기준 가족 (파일 저장소 기준)
              </label>
              <Select
                id="trip-family"
                value={hostFamilyId}
                onChange={(e) => setHostFamilyId(e.target.value)}
              >
                <option value="">가족 선택</option>
                {families.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} {!f.enabledFeatures.includes('trips') ? '(같이 모듈 비활성)' : ''}
                  </option>
                ))}
              </Select>
              {formErrors.hostFamilyId && (
                <p className="mt-1 text-xs font-semibold text-danger">
                  {formErrors.hostFamilyId}
                </p>
              )}
              {selectedFamily && !hasFeature(selectedFamily.enabledFeatures, 'trips') && (
                <div className="mt-2 rounded-control border-stroke border-warn-border bg-warn-soft p-3 flex items-center justify-between gap-inline">
                  <p className="text-xs font-medium text-warn">
                    선택한 가족의 같이 모듈이 꺼져 있습니다.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => handleEnableTripsForFamily(selectedFamily)}
                    disabled={enablingTrips}
                  >
                    {enablingTrips ? '켜는 중...' : '같이 모듈 켜기'}
                  </Button>
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-title">
                제목
              </label>
              <Input
                id="trip-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="예: 엄마 생신 식사"
              />
              {formErrors.title && (
                <p className="mt-1 text-xs font-semibold text-danger">{formErrors.title}</p>
              )}
            </div>

            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-start">
                날짜
              </label>
              <Input
                id="trip-start"
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value)
                  if (!multiDay) setEndDate(e.target.value)
                }}
              />
              {startDate && (
                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                  {formatLongDateWithWeekday(startDate)}
                </p>
              )}
              {formErrors.startDate && (
                <p className="mt-1 text-xs font-semibold text-danger">
                  {formErrors.startDate}
                </p>
              )}
            </div>

            <label className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text">
              <input
                type="checkbox"
                checked={multiDay}
                onChange={(e) => handleMultiDayChange(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-accent"
                aria-label="여러 날"
              />
              여러 날
            </label>

            {multiDay && (
              <div>
                <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-end">
                  종료일
                </label>
                <Input
                  id="trip-end"
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
                {endDate && (
                  <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                    {formatLongDateWithWeekday(endDate)}
                  </p>
                )}
                {formErrors.endDate && (
                  <p className="mt-1 text-xs font-semibold text-danger">
                    {formErrors.endDate}
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-first-place">
                장소 하나 (선택)
              </label>
              <Input
                id="trip-first-place"
                value={firstPlaceName}
                onChange={(e) => setFirstPlaceName(e.target.value)}
                placeholder="예: 식당 이름"
              />
            </div>

            <div>
              <p className="mb-1 text-sm font-bold text-text">함께할 사람</p>
              <p className="mb-2 text-xs font-medium text-text-secondary">
                함께할 사람만 볼 수 있어요.
              </p>
              {membersLoading ? (
                <p className="text-sm text-text-secondary">가족 구성원을 불러오는 중입니다...</p>
              ) : familyMembers.length === 0 ? (
                <p className="text-sm text-text-secondary">선택할 가족 구성원이 없어요.</p>
              ) : (
                <ul className="space-y-1">
                  {familyMembers.map((member) => {
                    const checked = selectedParticipantIds.includes(member.id)
                    const isMe = member.id === currentUserId
                    return (
                      <li key={member.id}>
                        <label className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => toggleParticipant(member.id, e.target.checked)}
                            className="h-5 w-5 shrink-0 accent-accent"
                            aria-label={`${member.name} 포함`}
                          />
                          <span className="truncate">
                            {member.name}
                            {isMe ? ' (나)' : ''}
                          </span>
                          {isViewOnlyFamilyRole(member.role) && (
                            <Badge variant="default">보기만</Badge>
                          )}
                        </label>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>

            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowMore((v) => !v)}
                aria-expanded={showMore}
              >
                {showMore ? '더 보기 닫기' : '더 보기'}
              </Button>
            </div>

            {showMore && (
              <>
                <div>
                  <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-dest">
                    목적지 (선택)
                  </label>
                  <Input
                    id="trip-dest"
                    value={destination}
                    onChange={(e) => setDestination(e.target.value)}
                    placeholder="예: 제주특별자치도"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold text-text" htmlFor="trip-budget">
                    총 예산 (원, 선택)
                  </label>
                  <Input
                    id="trip-budget"
                    type="number"
                    min={0}
                    inputMode="numeric"
                    value={budgetAmount}
                    onChange={(e) => setBudgetAmount(e.target.value)}
                    placeholder="예: 1500000"
                  />
                  {formErrors.budgetAmount && (
                    <p className="mt-1 text-xs font-semibold text-danger">
                      {formErrors.budgetAmount}
                    </p>
                  )}
                </div>
              </>
            )}

            {submitError && (
              <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger">
                {submitError}
              </p>
            )}

            <div className="flex gap-inline pt-1">
              <Button type="submit" size="lg" className="flex-1" disabled={submitting}>
                {submitting ? '만드는 중...' : '새로 만들기'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={submitting}
                onClick={() => setShowCreate(false)}
              >
                취소
              </Button>
            </div>
          </form>
        </BottomSheet>

        <SegmentedControl
          ariaLabel="상태 필터"
          value={statusFilter}
          onChange={(val) => {
            const next = new URLSearchParams(searchParams)
            if (val === 'ALL') next.delete('status')
            else next.set('status', val.toLowerCase())
            setSearchParams(next)
          }}
          options={STATUS_FILTERS}
        />

        {loading ? (
          <LoadingState message="목록을 불러오는 중입니다..." />
        ) : error ? (
          <ErrorState message={error} onRetry={loadData} />
        ) : filteredTrips.length === 0 ? (
          <EmptyState
            title="아직 만든 일정이 없어요"
            description="제목과 날짜만으로 새로 만들 수 있어요. 가족들과 일정, 장소 후보, 예약, 준비물, 정산을 함께 관리해 보세요."
            action={
              <Button onClick={() => setShowCreate(true)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                새로 만들기
              </Button>
            }
          />
        ) : (
          <Section>
            <ul className="divide-stroke">
              {filteredTrips.map((trip) => {
                const dDay = computeDDayLabel(trip.startDate, trip.endDate)
                const display = resolveTripDisplayInfo(trip)
                const familyName = families.find((f) => f.id === trip.hostFamilyId)?.name
                const isDone = trip.status === 'COMPLETED'
                const dateLabel =
                  trip.startDate === trip.endDate
                    ? formatDateWithWeekday(trip.startDate)
                    : formatDateRangeWithWeekday(trip.startDate, trip.endDate)
                return (
                  <li key={trip.id}>
                    <Link
                      to={`/trips/${encodeURIComponent(trip.id)}/itinerary`}
                      className="flex items-center justify-between gap-stack px-row-x py-row-y hover:bg-surface-subtle/60 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-inline">
                          <Badge variant={isDone ? 'default' : 'accent'}>{dDay}</Badge>
                          <Badge variant="default">
                            {display.kind === 'GATHERING' ? '모임' : '여행'}
                          </Badge>
                          {familyName && (
                            <span className="text-xs font-semibold text-text-secondary">
                              {familyName}
                            </span>
                          )}
                        </div>
                        <h2 className="truncate text-lg font-extrabold text-text">
                          {trip.title}
                        </h2>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-secondary">
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                            {dateLabel}
                          </span>
                          {trip.destination && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                              {trip.destination}
                            </span>
                          )}
                          {trip.budgetAmount != null && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
                              예산 {formatCurrency(trip.budgetAmount, trip.baseCurrency)}
                            </span>
                          )}
                        </div>
                      </div>
                      <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </Section>
        )}
      </div>
    </AppShell>
  )
}
