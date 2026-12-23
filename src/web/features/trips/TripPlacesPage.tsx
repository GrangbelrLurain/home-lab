import * as React from 'react'
import {
  ArrowRightCircle,
  Link2,
  MapPin,
  MessageSquare,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { SavedPlacePicker } from '../../components/saved-places/SavedPlacePicker'
import { ExternalMapLinks } from '../../components/map/ExternalMapLinks'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type PlaceItem,
  createPlace,
  listPlaces,
  promotePlace,
  resolvePlaceUrl,
  votePlace,
} from '../../lib/api-client'
import type { MapProviderType } from '../../lib/map-open'
import { formatDayLabel } from '../../lib/format-date'
import { savedPlaceToPlaceFormDraft } from '../../lib/saved-places-helpers'
import { computeTripDays, validatePlaceForm } from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

const PLACE_CATEGORIES = [
  { value: 'ALL', label: '전체' },
  { value: 'STAY', label: '숙소' },
  { value: 'FOOD', label: '맛집' },
  { value: 'SIGHTSEEING', label: '관광' },
  { value: 'CAFE', label: '카페' },
  { value: 'ETC', label: '기타' },
] as const

const CATEGORY_LABELS: Record<string, string> = {
  STAY: '숙소',
  FOOD: '맛집',
  SIGHTSEEING: '관광',
  CAFE: '카페',
  ETC: '기타',
}

export function TripPlacesPage() {
  const { trip, canWrite, dataRevision } = useTripContext()
  const [places, setPlaces] = React.useState<PlaceItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [categoryFilter, setCategoryFilter] = React.useState<string>('ALL')
  const [myVotes, setMyVotes] = React.useState<Record<string, -1 | 0 | 1>>({})
  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [promoteDays, setPromoteDays] = React.useState<Record<string, string>>({})
  const [promotedNotice, setPromotedNotice] = React.useState<string | null>(null)

  const [showAdd, setShowAdd] = React.useState(false)
  const [category, setCategory] = React.useState('FOOD')
  const [name, setName] = React.useState('')
  const [address, setAddress] = React.useState('')
  const [linkUrl, setLinkUrl] = React.useState('')
  const [mapProvider, setMapProvider] = React.useState<'GOOGLE' | 'NAVER' | 'MANUAL'>('GOOGLE')
  const [lat, setLat] = React.useState<number | null>(null)
  const [lng, setLng] = React.useState<number | null>(null)
  const [memo, setMemo] = React.useState('')
  const [resolving, setResolving] = React.useState(false)
  const [submitting, setSubmitting] = React.useState(false)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})

  useRegisterDirectAdd(canWrite ? () => setShowAdd(true) : null)

  const days = React.useMemo(
    () => computeTripDays(trip.startDate, trip.endDate),
    [trip.startDate, trip.endDate],
  )

  const loadPlaces = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listPlaces(trip.id)
      setPlaces(rows)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '장소 후보 목록을 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [trip.id])

  React.useEffect(() => {
    loadPlaces()
  }, [loadPlaces, dataRevision])

  const visiblePlaces = React.useMemo(() => {
    const filtered =
      categoryFilter === 'ALL' ? places : places.filter((p) => p.category === categoryFilter)
    return [...filtered].sort((a, b) => b.score - a.score)
  }, [places, categoryFilter])

  async function handleResolveUrl() {
    if (!linkUrl.trim()) return
    setResolving(true)
    setActionError(null)
    try {
      const resolved = await resolvePlaceUrl(trip.id, linkUrl.trim())
      setLat(resolved.lat)
      setLng(resolved.lng)
      setMapProvider('GOOGLE')
      setLinkUrl(resolved.linkUrl)
    } catch (err) {
      setActionError(
        err instanceof ApiError ? err.message : '구글 지도 링크에서 좌표를 찾지 못했습니다.',
      )
    } finally {
      setResolving(false)
    }
  }

  async function handleCreatePlace(e: React.FormEvent) {
    e.preventDefault()
    const validation = validatePlaceForm({ category, name, linkUrl })
    if (!validation.ok) {
      setFormErrors(validation.errors)
      return
    }
    setFormErrors({})
    setSubmitting(true)
    setActionError(null)
    try {
      const created = await createPlace(trip.id, {
        category,
        name: name.trim(),
        address: address.trim() || null,
        lat,
        lng,
        mapProvider,
        linkUrl: linkUrl.trim() || null,
        memo: memo.trim() || null,
      })
      setPlaces((prev) => [created, ...prev])
      setName('')
      setAddress('')
      setLinkUrl('')
      setLat(null)
      setLng(null)
      setMemo('')
      setShowAdd(false)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '장소 후보를 등록하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleVote(place: PlaceItem, targetVote: -1 | 1) {
    const current = myVotes[place.id] ?? 0
    const nextVote: -1 | 0 | 1 = current === targetVote ? 0 : targetVote
    const delta = nextVote - current
    setMyVotes((prev) => ({ ...prev, [place.id]: nextVote }))
    setPlaces((prev) =>
      prev.map((p) => (p.id === place.id ? { ...p, score: p.score + delta } : p)),
    )
    try {
      await votePlace(trip.id, place.id, nextVote)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '투표를 반영하지 못했습니다.')
      loadPlaces()
    }
  }

  async function handlePromote(place: PlaceItem) {
    setActionError(null)
    setPromotedNotice(null)
    const dayStr = promoteDays[place.id] ?? ''
    const dayNumber = dayStr ? Number(dayStr) : null
    try {
      await promotePlace(trip.id, place.id, { dayNumber })
      setPlaces((prev) =>
        prev.map((p) => (p.id === place.id ? { ...p, status: 'SELECTED' } : p)),
      )
      setPromotedNotice(
        `"${place.name}"을(를) ${
          dayNumber
            ? formatDayLabel(
                dayNumber,
                days.find((d) => d.dayNumber === dayNumber)?.dateStr ?? '',
              )
            : '미배정 보관함'
        } 일정에 추가했습니다.`,
      )
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '일정으로 승격하지 못했습니다.')
    }
  }

  return (
    <div className="space-y-section-gap">
      <SegmentedControl
        ariaLabel="장소 후보 카테고리 필터"
        value={categoryFilter}
        onChange={setCategoryFilter}
        className="w-full"
        options={PLACE_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))}
      />

      {promotedNotice && (
        <Section bordered className="border-success-border bg-success-soft px-row-x py-3 text-sm font-bold text-success">
          {promotedNotice}
        </Section>
      )}

      {actionError && (
        <Section bordered className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
          {actionError}
        </Section>
      )}

      <BottomSheet
        open={showAdd}
        onClose={() => {
          if (!submitting) setShowAdd(false)
        }}
        title="장소 후보 · 맛집 등록"
      >
        <form onSubmit={handleCreatePlace} className="space-y-stack">
          <p className="text-sm text-text-secondary">
            구글 지도 링크를 붙여넣고 좌표 추출을 누르면 지도에 바로 표시됩니다.
          </p>
          <SavedPlacePicker
            hostFamilyId={trip.hostFamilyId}
            disabled={submitting}
            onSelect={(place) => {
              const copied = savedPlaceToPlaceFormDraft(place)
              setName(copied.name)
              setAddress(copied.address)
              setLinkUrl(copied.linkUrl)
              setMapProvider(copied.mapProvider)
              setLat(copied.lat)
              setLng(copied.lng)
              setFormErrors({})
            }}
          />
          <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              aria-label="카테고리"
            >
              {PLACE_CATEGORIES.filter((c) => c.value !== 'ALL').map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>

            <Select
              value={mapProvider}
              onChange={(e) =>
                setMapProvider(e.target.value as 'GOOGLE' | 'NAVER' | 'MANUAL')
              }
              aria-label="지도 출처"
            >
              <option value="GOOGLE">구글 지도</option>
              <option value="NAVER">네이버 지도</option>
              <option value="MANUAL">직접 입력</option>
            </Select>
          </div>

          <div>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="장소 이름 (예: 오는정김밥)"
              aria-label="장소 이름"
            />
            {formErrors.name && (
              <p className="mt-1 text-xs font-semibold text-danger">{formErrors.name}</p>
            )}
          </div>

          <div className="flex gap-inline">
            <Input
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="구글/네이버 지도 공유 링크 (선택)"
              aria-label="지도 링크"
            />
            <Button
              type="button"
              variant="secondary"
              onClick={handleResolveUrl}
              disabled={resolving || !linkUrl.trim()}
              className="shrink-0"
            >
              <Link2 className="h-4 w-4" aria-hidden="true" />
              {resolving ? '추출 중' : '좌표 추출'}
            </Button>
          </div>
          {formErrors.linkUrl && (
            <p className="text-xs font-semibold text-danger">{formErrors.linkUrl}</p>
          )}
          {lat != null && lng != null && (
            <p className="text-xs font-semibold text-success tabular-nums">
              좌표 확인됨: {lat.toFixed(5)}, {lng.toFixed(5)}
            </p>
          )}

          <Input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="주소 (선택)"
            aria-label="주소"
          />
          <Input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="추천 이유 / 메모 (선택)"
            aria-label="메모"
          />

          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={submitting}>
              {submitting ? '등록 중...' : '장소 후보 추가'}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={submitting}
              onClick={() => setShowAdd(false)}
            >
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      {loading ? (
        <LoadingState message="장소 후보를 불러오는 중입니다..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadPlaces} />
      ) : visiblePlaces.length === 0 ? (
        <EmptyState
          title="등록된 장소 후보가 없습니다"
          description="가고 싶은 숙소, 맛집, 관광지를 등록하고 가족들과 투표해 보세요."
        />
      ) : (
        <Section>
          <ul className="divide-stroke">
            {visiblePlaces.map((place) => {
              const myVote = myVotes[place.id] ?? 0
              const isExpanded = expandedId === place.id
              return (
                <li key={place.id} className="px-row-x py-row-y space-y-2.5">
                  <div className="flex items-start justify-between gap-inline">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-inline">
                        <Badge variant="default">
                          {CATEGORY_LABELS[place.category] || place.category}
                        </Badge>
                        {place.status === 'SELECTED' && (
                          <Badge variant="success">일정 반영됨</Badge>
                        )}
                        <span
                          className={cn(
                            'text-xs font-bold tabular-nums',
                            place.score > 0 ? 'text-accent' : 'text-muted',
                          )}
                        >
                          득표 {place.score > 0 ? `+${place.score}` : place.score}
                        </span>
                      </div>
                      <h3 className="text-base font-extrabold text-text">{place.name}</h3>
                      {place.address && (
                        <p className="text-sm text-text-secondary flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {place.address}
                        </p>
                      )}
                      {place.memo && <p className="text-sm text-muted">{place.memo}</p>}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant={myVote === 1 ? 'primary' : 'outline'}
                        onClick={() => handleVote(place, 1)}
                        aria-label="좋아요"
                        aria-pressed={myVote === 1}
                      >
                        <ThumbsUp className="h-4 w-4" />
                      </Button>
                      <Button
                        size="sm"
                        variant={myVote === -1 ? 'danger' : 'outline'}
                        onClick={() => handleVote(place, -1)}
                        aria-label="비추천"
                        aria-pressed={myVote === -1}
                      >
                        <ThumbsDown className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-inline">
                    <div className="flex flex-wrap items-center gap-inline">
                      <Select
                        aria-label="승격할 날짜 선택"
                        value={promoteDays[place.id] ?? ''}
                        onChange={(e) =>
                          setPromoteDays((prev) => ({ ...prev, [place.id]: e.target.value }))
                        }
                        className="w-auto text-sm font-semibold"
                      >
                        <option value="">미배정 보관함</option>
                        {days.map((d) => (
                          <option key={d.dayNumber} value={String(d.dayNumber)}>
                            {formatDayLabel(d.dayNumber, d.dateStr)}
                          </option>
                        ))}
                      </Select>

                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handlePromote(place)}
                      >
                        <ArrowRightCircle className="h-4 w-4" aria-hidden="true" />
                        일정 승격
                      </Button>
                    </div>

                    <div className="flex flex-wrap items-center gap-1">
                      <ExternalMapLinks
                        title={place.name}
                        target={{
                          title: place.name,
                          placeName: place.name,
                          address: place.address,
                          lat: place.lat,
                          lng: place.lng,
                          mapProvider: (place.mapProvider as MapProviderType) || null,
                          mapUrl: place.linkUrl,
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : place.id)}
                        aria-label={`${place.name} 댓글`}
                        aria-expanded={isExpanded}
                        title="댓글"
                        className={cn(
                          'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-surface-subtle cursor-pointer',
                          isExpanded ? 'text-accent bg-accent-soft' : 'text-text-secondary',
                        )}
                      >
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <CommentSheet entityType="place" entityId={place.id} title="장소 후보 댓글" />
                  )}
                </li>
              )
            })}
          </ul>
        </Section>
      )}
    </div>
  )
}
