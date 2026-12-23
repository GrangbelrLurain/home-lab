import * as React from 'react'
import { Link } from 'react-router'
import { Check, Copy } from 'lucide-react'
import { formatTime } from '../../../core/lib/time-format'
import { ExternalMapLinks } from '../../components/map/ExternalMapLinks'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ListRow, Section, SectionHeader } from '../../components/ui/section'
import { LoadingState } from '../../components/ui/states'
import {
  type BookingItem,
  type ChecklistItem,
  type ItineraryItem,
  type SettlementResponse,
  getSettlement,
  listBookings,
  listChecklists,
  listItinerary,
  updateChecklistItem,
} from '../../lib/api-client'
import {
  formatDateTimeWithWeekday,
  formatDateWithWeekday,
  formatDayLabel,
  resolveItineraryItemDateStr,
  resolveTodayOverviewDay,
} from '../../lib/format-date'
import { copyShareText } from '../../lib/kakao-share'
import type { MapProviderType } from '../../lib/map-open'
import { pickNextBooking, resolveCurrentTripDay } from '../../lib/today-helpers'
import { computeTripDays, formatCurrency, isTripToolVisible } from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { QuickExpenseSheet } from './QuickExpenseSheet'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

export function TripTodayOverview() {
  const { trip, participants, userNames, currentUser, canWrite, dataRevision } = useTripContext()
  const { timeFormat } = useTimeFormat()
  const days = computeTripDays(trip.startDate, trip.endDate)
  const todayDayNum = React.useMemo(
    () => resolveCurrentTripDay(trip.startDate, trip.endDate),
    [trip.startDate, trip.endDate],
  )
  const todayDateStr = React.useMemo(() => {
    const now = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  }, [])
  // 시작 전/종료 후에도 todayDayNum은 각각 1일차/마지막 일차로 폴백되므로,
  // 표시 날짜는 오늘이 아니라 그 일차 자체의 달력 날짜를 쓴다.
  const todayOverview = resolveTodayOverviewDay({ days, todayDateStr, dayNumber: todayDayNum })

  const [itinerary, setItinerary] = React.useState<ItineraryItem[]>([])
  const [bookings, setBookings] = React.useState<BookingItem[]>([])
  const [checklists, setChecklists] = React.useState<ChecklistItem[]>([])
  const [settlement, setSettlement] = React.useState<SettlementResponse | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [copiedBookingId, setCopiedBookingId] = React.useState<string | null>(null)
  const [showQuickExpense, setShowQuickExpense] = React.useState(false)

  const showBookings = isTripToolVisible('bookings', trip)
  const showChecklists = isTripToolVisible('checklists', trip)
  const showExpenses = isTripToolVisible('expenses', trip)

  useRegisterDirectAdd(canWrite && showExpenses ? () => setShowQuickExpense(true) : null)

  const loadTodayData = React.useCallback(async () => {
    setLoading(true)
    const showBookingsNow = isTripToolVisible('bookings', trip)
    const showChecklistsNow = isTripToolVisible('checklists', trip)
    const showExpensesNow = isTripToolVisible('expenses', trip)
    const [itRes, bkRes, ckRes, stRes] = await Promise.allSettled([
      listItinerary(trip.id),
      showBookingsNow ? listBookings(trip.id) : Promise.resolve([] as BookingItem[]),
      showChecklistsNow ? listChecklists(trip.id) : Promise.resolve([] as ChecklistItem[]),
      showExpensesNow ? getSettlement(trip.id) : Promise.resolve(null as SettlementResponse | null),
    ])
    if (itRes.status === 'fulfilled') setItinerary(itRes.value)
    if (bkRes.status === 'fulfilled') setBookings(bkRes.value)
    if (ckRes.status === 'fulfilled') setChecklists(ckRes.value)
    if (stRes.status === 'fulfilled') setSettlement(stRes.value)
    setLoading(false)
  }, [trip.id])

  React.useEffect(() => {
    void loadTodayData()
  }, [loadTodayData, dataRevision])

  const todayItems = React.useMemo(
    () =>
      itinerary
        .filter((x) => x.dayNumber === todayDayNum && !x.isArchived)
        .sort((a, b) => a.sortOrder.localeCompare(b.sortOrder)),
    [itinerary, todayDayNum],
  )

  const nextBooking = React.useMemo(() => pickNextBooking(bookings), [bookings])
  const uncheckedItems = React.useMemo(
    () => checklists.filter((c) => !c.isChecked).slice(0, 4),
    [checklists],
  )

  const myBalance = React.useMemo(() => {
    if (!settlement || !currentUser) return null
    return settlement.net[currentUser.id] ?? 0
  }, [settlement, currentUser])

  async function handleToggleChecklist(item: ChecklistItem) {
    const nextChecked = !item.isChecked
    setChecklists((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, isChecked: nextChecked } : x)),
    )
    try {
      const updated = await updateChecklistItem(trip.id, item.id, {
        version: item.version,
        isChecked: nextChecked,
      })
      setChecklists((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
    } catch {
      void loadTodayData()
    }
  }

  async function handleCopyCode(bookingId: string, code: string) {
    await copyShareText(code)
    setCopiedBookingId(bookingId)
    window.setTimeout(() => setCopiedBookingId((p) => (p === bookingId ? null : p)), 2000)
  }

  const basePath = `/trips/${encodeURIComponent(trip.id)}`

  return (
    <div className="space-y-section-gap">
      {loading ? (
        <LoadingState message="오늘 요약을 불러오는 중입니다..." />
      ) : (
        <>
          {/* 1. 오늘 일정 */}
          <div className="space-y-2">
            <SectionHeader
              title={todayOverview.title}
              action={
                <Link
                  to={`${basePath}/itinerary?day=${todayDayNum}`}
                  className="inline-flex min-h-[44px] items-center px-2 text-sm font-bold text-accent hover:underline"
                >
                  전체 보기
                </Link>
              }
            />
            <Section>
              {todayItems.length === 0 ? (
                <ListRow>
                  <p className="text-sm text-text-secondary">
                    {formatDayLabel(todayDayNum, todayOverview.dateStr)} 일정이 아직 없습니다.
                  </p>
                </ListRow>
              ) : (
                <ul className="divide-stroke">
                  {todayItems.slice(0, 3).map((item) => {
                    const hasLocation =
                      (item.lat != null && item.lng != null) ||
                      Boolean(item.placeName || item.address)
                    return (
                      <li key={item.id} className="px-row-x py-row-y">
                        <div className="flex min-w-0 items-baseline gap-stack">
                          <span
                            className={cn(
                              'flex shrink-0 flex-col',
                              timeFormat === '12h' ? 'w-20' : 'w-16',
                            )}
                          >
                            <span
                              className={cn(
                                'text-sm font-extrabold tabular-nums text-accent',
                                timeFormat === '12h' && 'whitespace-nowrap',
                              )}
                            >
                              {item.startTime ? formatTime(item.startTime, timeFormat) : '종일'}
                            </span>
                            <span className="text-[11px] font-semibold whitespace-nowrap text-muted tabular-nums">
                              {formatDateWithWeekday(
                                resolveItineraryItemDateStr(item, days, todayOverview.dateStr),
                              )}
                            </span>
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-base font-bold text-text">{item.title}</p>
                            {(item.placeName || item.address) && (
                              <p className="truncate text-sm text-text-secondary">
                                {item.placeName || item.address}
                              </p>
                            )}
                          </div>
                        </div>
                        {hasLocation && (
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
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </Section>
          </div>

          {/* 2. 다음 예약 */}
          {showBookings && (
          <div className="space-y-2">
            <SectionHeader
              title="다음 예약"
              action={
                <Link
                  to={`${basePath}/bookings`}
                  className="inline-flex min-h-[44px] items-center px-2 text-sm font-bold text-accent hover:underline"
                >
                  예약함
                </Link>
              }
            />
            <Section>
              {nextBooking ? (
                <ListRow className="flex items-center justify-between gap-stack">
                  <div className="min-w-0 flex-1">
                    <p className="text-base font-bold text-text">{nextBooking.title}</p>
                    {nextBooking.startAt && (
                      <p className="text-sm text-text-secondary tabular-nums">
                        {formatDateTimeWithWeekday(nextBooking.startAt)}
                      </p>
                    )}
                  </div>
                  {nextBooking.confirmationCode && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="shrink-0 max-w-[140px]"
                      onClick={() =>
                        handleCopyCode(nextBooking.id, nextBooking.confirmationCode!)
                      }
                    >
                      {copiedBookingId === nextBooking.id ? (
                        <>
                          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate">복사됨</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span className="truncate font-mono">
                            {nextBooking.confirmationCode}
                          </span>
                        </>
                      )}
                    </Button>
                  )}
                </ListRow>
              ) : (
                <ListRow>
                  <p className="text-sm text-text-secondary">등록된 예약이 없습니다.</p>
                </ListRow>
              )}
            </Section>
          </div>
          )}

          {/* 3. 미완료 준비물 & 내 정산 */}
          {(showChecklists || showExpenses) && (
          <div className="grid grid-cols-1 gap-section-gap sm:grid-cols-2">
            {showChecklists && (
            <div className="space-y-2">
              <SectionHeader
                title="미완료 준비물"
                action={
                  <Link
                    to={`${basePath}/checklists`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-end px-2 text-sm font-bold text-accent hover:underline"
                  >
                    전체
                  </Link>
                }
              />
              <Section>
                {uncheckedItems.length === 0 ? (
                  <ListRow>
                    <p className="text-sm text-text-secondary">모든 준비물을 챙겼어요!</p>
                  </ListRow>
                ) : (
                  <ul className="divide-stroke">
                    {uncheckedItems.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => void handleToggleChecklist(item)}
                          className="flex min-h-[44px] w-full items-center gap-stack px-row-x py-2.5 text-left text-base font-medium text-text hover:bg-surface-subtle/60 cursor-pointer"
                        >
                          <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-control border-stroke border-line-strong bg-surface" />
                          <span className="truncate">{item.title}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
            </div>
            )}

            {showExpenses && (
            <div className="space-y-2">
              <SectionHeader
                title="내 정산"
                action={
                  <Link
                    to={`${basePath}/expenses`}
                    className="inline-flex min-h-[44px] items-center px-2 text-sm font-bold text-accent hover:underline"
                  >
                    상세 보기
                  </Link>
                }
              />
              <Section>
                <ListRow>
                  <p className="text-xl font-extrabold tabular-nums text-text">
                    {myBalance == null
                      ? '정산 내역 없음'
                      : myBalance > 0
                        ? `+${formatCurrency(myBalance, trip.baseCurrency)} 받을 금액`
                        : myBalance < 0
                          ? `${formatCurrency(Math.abs(myBalance), trip.baseCurrency)} 보낼 금액`
                          : '정산 완료 (0원)'}
                  </p>
                </ListRow>
              </Section>
            </div>
            )}
          </div>
          )}
        </>
      )}

      {/* 4. 정보 & 참가자 */}
      <div className="space-y-2">
        <SectionHeader title={`정보 · 참가자 (${participants.length})`} />
        <Section divided>
          <ListRow>
            <p className="text-sm font-medium text-text-secondary tabular-nums">
              총 {days.length}일 일정 · 참가자 {participants.length}명
              {trip.budgetAmount != null
                ? ` · 예산 ${formatCurrency(trip.budgetAmount, trip.baseCurrency)}`
                : ''}
            </p>
          </ListRow>
          <ul className="divide-stroke">
            {participants.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between px-row-x py-2.5 text-sm"
              >
                <span className="font-bold text-text">{userNames[p.userId] || p.userId}</span>
                <Badge variant={p.role === 'GUEST' ? 'warn' : 'default'}>{p.role}</Badge>
              </li>
            ))}
          </ul>
        </Section>
      </div>

      <QuickExpenseSheet
        open={showQuickExpense}
        onClose={() => setShowQuickExpense(false)}
        trip={trip}
        participants={participants}
        userNames={userNames}
        currentUser={currentUser}
        onCreated={loadTodayData}
      />
    </div>
  )
}
