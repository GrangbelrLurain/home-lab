import * as React from 'react'
import {
  Check,
  Clock,
  Copy,
  Eye,
  FileText,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { useTimeFormat } from '../../components/layout/TimeFormatProvider'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select, Textarea } from '../../components/ui/input'
import { ListRow, Section, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type BookingFileItem,
  type BookingItem,
  createBooking,
  deleteBooking,
  deleteTripFile,
  getFileStreamUrl,
  listBookings,
  updateBooking,
  uploadTripFile,
} from '../../lib/api-client'
import {
  formatDateTimeLocalWithWeekday,
  formatDateTimeWithWeekday,
} from '../../lib/format-date'
import { compressImage } from '../../lib/image-compress'
import { copyShareText } from '../../lib/kakao-share'
import {
  getVersionedUpdateErrorMessage,
  toDateTimeLocalInput,
  validateBookingForm,
} from '../../lib/trip-helpers'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

const BOOKING_CATEGORIES: Array<{ value: BookingItem['category']; label: string }> = [
  { value: 'FLIGHT', label: '항공' },
  { value: 'STAY', label: '숙소' },
  { value: 'RENTAL', label: '렌터카' },
  { value: 'TICKET', label: '티켓' },
  { value: 'ETC', label: '기타' },
]

const CATEGORY_LABEL_MAP: Record<string, string> = Object.fromEntries(
  BOOKING_CATEGORIES.map((c) => [c.value, c.label]),
)

function formatDateTimeDisplay(value: string | null): string | null {
  return formatDateTimeWithWeekday(value)
}

export function TripBookingsPage() {
  const { trip, canWrite, dataRevision } = useTripContext()
  const { timeFormat } = useTimeFormat()
  const [bookings, setBookings] = React.useState<BookingItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const [categoryFilter, setCategoryFilter] = React.useState<string>('ALL')
  const [copiedId, setCopiedId] = React.useState<string | null>(null)
  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [uploadingId, setUploadingId] = React.useState<string | null>(null)
  const [previewFile, setPreviewFile] = React.useState<BookingFileItem | null>(null)
  const [actionBooking, setActionBooking] = React.useState<BookingItem | null>(null)

  const [localFiles, setLocalFiles] = React.useState<Record<string, BookingFileItem[]>>({})

  const [showAdd, setShowAdd] = React.useState(false)
  const [category, setCategory] = React.useState<BookingItem['category']>('STAY')
  const [title, setTitle] = React.useState('')
  const [confirmationCode, setConfirmationCode] = React.useState('')
  const [startAt, setStartAt] = React.useState('')
  const [endAt, setEndAt] = React.useState('')
  const [address, setAddress] = React.useState('')
  const [memo, setMemo] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const [formErrors, setFormErrors] = React.useState<Record<string, string>>({})

  const [editingBooking, setEditingBooking] = React.useState<BookingItem | null>(null)
  const [editCategory, setEditCategory] = React.useState<BookingItem['category']>('STAY')
  const [editTitle, setEditTitle] = React.useState('')
  const [editConfirmationCode, setEditConfirmationCode] = React.useState('')
  const [editStartAt, setEditStartAt] = React.useState('')
  const [editEndAt, setEditEndAt] = React.useState('')
  const [editAddress, setEditAddress] = React.useState('')
  const [editMemo, setEditMemo] = React.useState('')
  const [editErrors, setEditErrors] = React.useState<Record<string, string>>({})
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editNotice, setEditNotice] = React.useState<string | null>(null)
  const [editSaving, setEditSaving] = React.useState(false)

  useRegisterDirectAdd(canWrite ? () => setShowAdd(true) : null)

  const loadBookings = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listBookings(trip.id)
      setBookings(rows)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '예약 정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [trip.id])

  React.useEffect(() => {
    loadBookings()
  }, [loadBookings, dataRevision])

  const visibleBookings = React.useMemo(() => {
    const filtered =
      categoryFilter === 'ALL'
        ? bookings
        : bookings.filter((b) => b.category === categoryFilter)
    return [...filtered].sort((a, b) => (a.startAt || '').localeCompare(b.startAt || ''))
  }, [bookings, categoryFilter])

  async function handleCopyCode(bookingId: string, code: string) {
    await copyShareText(code)
    setCopiedId(bookingId)
    window.setTimeout(() => setCopiedId((prev) => (prev === bookingId ? null : prev)), 2000)
  }

  async function handleCreateBooking(e: React.FormEvent) {
    e.preventDefault()
    const validation = validateBookingForm({ category, title, startAt, endAt })
    if (!validation.ok) {
      setFormErrors(validation.errors)
      return
    }
    setFormErrors({})
    setSubmitting(true)
    setActionError(null)
    try {
      const created = await createBooking(trip.id, {
        category,
        title: title.trim(),
        confirmationCode: confirmationCode.trim() || null,
        startAt: startAt || null,
        endAt: endAt || null,
        address: address.trim() || null,
        memo: memo.trim() || null,
      })
      setBookings((prev) => [...prev, created])
      setTitle('')
      setConfirmationCode('')
      setStartAt('')
      setEndAt('')
      setAddress('')
      setMemo('')
      setShowAdd(false)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '예약을 등록하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  function openEditBooking(booking: BookingItem) {
    setActionBooking(null)
    setEditingBooking(booking)
    setEditCategory(booking.category)
    setEditTitle(booking.title)
    setEditConfirmationCode(booking.confirmationCode ?? '')
    setEditStartAt(toDateTimeLocalInput(booking.startAt))
    setEditEndAt(toDateTimeLocalInput(booking.endAt))
    setEditAddress(booking.address ?? '')
    setEditMemo(booking.memo ?? '')
    setEditErrors({})
    setEditError(null)
    setEditNotice(null)
  }

  function closeEditBooking() {
    if (editSaving) return
    setEditingBooking(null)
    setEditErrors({})
    setEditError(null)
    setEditNotice(null)
  }

  async function handleSaveEditBooking(e: React.FormEvent) {
    e.preventDefault()
    if (!editingBooking) return
    const validation = validateBookingForm({
      category: editCategory,
      title: editTitle,
      startAt: editStartAt,
      endAt: editEndAt,
    })
    if (!validation.ok) {
      setEditErrors(validation.errors)
      return
    }
    setEditErrors({})
    setEditSaving(true)
    setEditError(null)
    setEditNotice(null)
    try {
      const updated = await updateBooking(trip.id, editingBooking.id, {
        version: editingBooking.version,
        category: editCategory,
        title: editTitle.trim(),
        confirmationCode: editConfirmationCode.trim() || null,
        startAt: editStartAt || null,
        endAt: editEndAt || null,
        address: editAddress.trim() || null,
        memo: editMemo.trim() || null,
      })
      setBookings((prev) =>
        prev.map((b) => (b.id === updated.id ? { ...updated, files: b.files } : b)),
      )
      setEditingBooking(null)
    } catch (err) {
      const { message, isConflict } = getVersionedUpdateErrorMessage(err, '예약')
      if (isConflict) {
        try {
          const latest = await listBookings(trip.id)
          setBookings(latest)
          const fresh = latest.find((b) => b.id === editingBooking.id)
          if (fresh) {
            setEditingBooking(fresh)
            setEditCategory(fresh.category)
            setEditTitle(fresh.title)
            setEditConfirmationCode(fresh.confirmationCode ?? '')
            setEditStartAt(toDateTimeLocalInput(fresh.startAt))
            setEditEndAt(toDateTimeLocalInput(fresh.endAt))
            setEditAddress(fresh.address ?? '')
            setEditMemo(fresh.memo ?? '')
            setEditNotice(message)
          } else {
            setEditingBooking(null)
            setActionError('다른 곳에서 예약이 삭제되어 목록을 새로고침했습니다.')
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

  async function handleDeleteBooking(bookingId: string) {
    setActionError(null)
    setActionBooking(null)
    try {
      await deleteBooking(trip.id, bookingId)
      setBookings((prev) => prev.filter((b) => b.id !== bookingId))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '예약을 삭제하지 못했습니다.')
    }
  }

  async function handleVoucherUpload(bookingId: string, fileList: FileList | null) {
    const rawFile = fileList?.[0]
    if (!rawFile) return
    setUploadingId(bookingId)
    setActionError(null)
    try {
      const compressed = await compressImage(rawFile)
      const uploaded = await uploadTripFile({
        file: compressed,
        familyId: trip.hostFamilyId,
        tripId: trip.id,
        bookingId,
        kind: 'booking',
      })
      const fileItem: BookingFileItem = {
        id: uploaded.id,
        file_name: uploaded.name,
        mime_type: uploaded.mimeType,
        status: 'ACTIVE',
      }
      setLocalFiles((prev) => ({
        ...prev,
        [bookingId]: [...(prev[bookingId] || []), fileItem],
      }))
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.message
          : '바우처를 업로드하지 못했습니다. 가족 Google Drive 연결 상태를 확인해 주세요.',
      )
    } finally {
      setUploadingId(null)
    }
  }

  async function handleDeleteFile(bookingId: string, fileId: string) {
    setActionError(null)
    try {
      await deleteTripFile(fileId)
      setBookings((prev) =>
        prev.map((b) =>
          b.id === bookingId
            ? { ...b, files: (b.files || []).filter((f) => f.id !== fileId) }
            : b,
        ),
      )
      setLocalFiles((prev) => ({
        ...prev,
        [bookingId]: (prev[bookingId] || []).filter((f) => f.id !== fileId),
      }))
      if (previewFile?.id === fileId) setPreviewFile(null)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '파일을 삭제하지 못했습니다.')
    }
  }

  return (
    <div className="space-y-section-gap">
      <SegmentedControl
        ariaLabel="예약 카테고리 필터"
        value={categoryFilter}
        onChange={setCategoryFilter}
        className="w-full"
        options={[
          { value: 'ALL', label: '전체' },
          ...BOOKING_CATEGORIES.map((c) => ({ value: c.value, label: c.label })),
        ]}
      />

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
        title="새 예약 등록"
      >
        <form onSubmit={handleCreateBooking} className="space-y-stack">
          <p className="text-sm text-text-secondary">
            항공편, 숙소, 렌터카, 티켓 예약번호와 체크인/출발 시간을 기록하세요.
          </p>
          <div className="grid grid-cols-1 gap-inline sm:grid-cols-3">
            <Select
              value={category}
              onChange={(e) => setCategory(e.target.value as BookingItem['category'])}
              aria-label="예약 카테고리"
            >
              {BOOKING_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="예약명 (예: 대한항공 KE123 / 신라호텔)"
              aria-label="예약명"
              className="sm:col-span-2"
            />
          </div>
          {formErrors.title && (
            <p className="text-xs font-semibold text-danger">{formErrors.title}</p>
          )}

          <Input
            value={confirmationCode}
            onChange={(e) => setConfirmationCode(e.target.value)}
            placeholder="예약번호 / 확인코드 (선택)"
            aria-label="예약번호"
          />

          <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-text-secondary">
                체크인 / 출발 일시
              </label>
              <Input
                type="datetime-local"
                value={startAt}
                onChange={(e) => setStartAt(e.target.value)}
                aria-label="체크인 또는 출발 일시"
              />
              {startAt && formatDateTimeLocalWithWeekday(startAt, timeFormat) && (
                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                  {formatDateTimeLocalWithWeekday(startAt, timeFormat)}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-bold text-text-secondary">
                체크아웃 / 도착 일시
              </label>
              <Input
                type="datetime-local"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                aria-label="체크아웃 또는 도착 일시"
              />
              {endAt && formatDateTimeLocalWithWeekday(endAt, timeFormat) && (
                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                  {formatDateTimeLocalWithWeekday(endAt, timeFormat)}
                </p>
              )}
            </div>
          </div>
          {formErrors.endAt && (
            <p className="text-xs font-semibold text-danger">{formErrors.endAt}</p>
          )}

          <Input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="주소 / 터미널 (선택)"
            aria-label="주소"
          />
          <Input
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="메모 (선택)"
            aria-label="메모"
          />

          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={submitting}>
              {submitting ? '등록 중...' : '예약 저장'}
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

      <BottomSheet
        open={actionBooking !== null}
        onClose={() => setActionBooking(null)}
        title={actionBooking ? actionBooking.title : '예약 작업'}
      >
        {actionBooking && (
          <div className="grid grid-cols-2 gap-inline">
            <Button variant="secondary" onClick={() => openEditBooking(actionBooking)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              예약 수정
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleDeleteBooking(actionBooking.id)}
              className="text-danger border-danger-border hover:bg-danger-soft"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              예약 삭제
            </Button>
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={editingBooking !== null}
        onClose={closeEditBooking}
        title="예약 수정"
      >
        <form onSubmit={handleSaveEditBooking} className="space-y-stack" noValidate>
          {editNotice && (
            <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">
              {editNotice}
            </p>
          )}
          {editError && (
            <p
              role="alert"
              className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              {editError}
            </p>
          )}
          <div className="grid grid-cols-1 gap-inline sm:grid-cols-3">
            <div>
              <label htmlFor="edit-booking-category" className="mb-1 block text-xs font-bold text-text-secondary">
                카테고리
              </label>
              <Select
                id="edit-booking-category"
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value as BookingItem['category'])}
                aria-label="수정할 예약 카테고리"
              >
                {BOOKING_CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="edit-booking-title" className="mb-1 block text-xs font-bold text-text-secondary">
                예약명 (필수)
              </label>
              <Input
                id="edit-booking-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="예약명"
                aria-label="수정할 예약명"
              />
              {editErrors.title && (
                <p className="mt-1 text-xs font-semibold text-danger">{editErrors.title}</p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="edit-booking-code" className="mb-1 block text-xs font-bold text-text-secondary">
              예약번호 / 확인코드
            </label>
            <Input
              id="edit-booking-code"
              value={editConfirmationCode}
              onChange={(e) => setEditConfirmationCode(e.target.value)}
              placeholder="예약번호 (선택)"
              aria-label="수정할 예약번호"
            />
          </div>

          <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
            <div>
              <label htmlFor="edit-booking-start" className="mb-1 block text-xs font-bold text-text-secondary">
                체크인 / 출발 일시
              </label>
              <Input
                id="edit-booking-start"
                type="datetime-local"
                value={editStartAt}
                onChange={(e) => setEditStartAt(e.target.value)}
                aria-label="수정할 체크인 또는 출발 일시"
              />
              {editStartAt && formatDateTimeLocalWithWeekday(editStartAt, timeFormat) && (
                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                  {formatDateTimeLocalWithWeekday(editStartAt, timeFormat)}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="edit-booking-end" className="mb-1 block text-xs font-bold text-text-secondary">
                체크아웃 / 도착 일시
              </label>
              <Input
                id="edit-booking-end"
                type="datetime-local"
                value={editEndAt}
                onChange={(e) => setEditEndAt(e.target.value)}
                aria-label="수정할 체크아웃 또는 도착 일시"
              />
              {editEndAt && formatDateTimeLocalWithWeekday(editEndAt, timeFormat) && (
                <p className="mt-1 text-xs font-medium text-text-secondary tabular-nums">
                  {formatDateTimeLocalWithWeekday(editEndAt, timeFormat)}
                </p>
              )}
            </div>
          </div>
          {editErrors.endAt && (
            <p className="text-xs font-semibold text-danger">{editErrors.endAt}</p>
          )}

          <div>
            <label htmlFor="edit-booking-address" className="mb-1 block text-xs font-bold text-text-secondary">
              주소 / 터미널
            </label>
            <Input
              id="edit-booking-address"
              value={editAddress}
              onChange={(e) => setEditAddress(e.target.value)}
              placeholder="주소 / 터미널 (선택)"
              aria-label="수정할 주소"
            />
          </div>

          <div>
            <label htmlFor="edit-booking-memo" className="mb-1 block text-xs font-bold text-text-secondary">
              메모
            </label>
            <Textarea
              id="edit-booking-memo"
              rows={3}
              value={editMemo}
              onChange={(e) => setEditMemo(e.target.value)}
              placeholder="메모 (선택)"
              aria-label="수정할 메모"
            />
          </div>

          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={editSaving}>
              {editSaving ? '저장 중...' : '수정 저장'}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={editSaving} onClick={closeEditBooking}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        title={previewFile ? `바우처 미리보기: ${previewFile.file_name}` : '바우처 미리보기'}
      >
        {previewFile &&
          (previewFile.mime_type.startsWith('image/') ? (
            <img
              src={getFileStreamUrl(previewFile.id, false)}
              alt={previewFile.file_name}
              className="max-h-96 w-full rounded-control object-contain bg-surface-subtle"
            />
          ) : (
            <div className="rounded-control bg-surface-subtle p-4 text-center space-y-2">
              <FileText className="mx-auto h-10 w-10 text-accent" />
              <p className="text-sm text-text-secondary">PDF 또는 문서 파일입니다.</p>
              <a
                href={getFileStreamUrl(previewFile.id, false)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Button size="sm">새 창에서 원본 열기</Button>
              </a>
            </div>
          ))}
      </BottomSheet>

      {loading ? (
        <LoadingState message="예약 정보를 불러오는 중입니다..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadBookings} />
      ) : visibleBookings.length === 0 ? (
        <EmptyState
          title="등록된 예약이 없습니다"
          description="항공, 숙소, 렌터카 예약번호와 바우처를 한곳에 모아두세요."
        />
      ) : (
        <ul className="space-y-section-gap">
          {visibleBookings.map((booking) => {
            const startDisplay = formatDateTimeDisplay(booking.startAt)
            const endDisplay = formatDateTimeDisplay(booking.endAt)
            const mergedFiles = [
              ...(booking.files || []),
              ...(localFiles[booking.id] || []),
            ].filter((f) => f.status !== 'DELETED')
            const isExpanded = expandedId === booking.id

            return (
              <li key={booking.id}>
                <Section divided>
                  <ListRow className="space-y-1.5">
                    <div className="flex items-start justify-between gap-inline">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-inline">
                          <Badge variant="default">
                            {CATEGORY_LABEL_MAP[booking.category] || booking.category}
                          </Badge>
                          {startDisplay && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-warn tabular-nums">
                              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                              {booking.category === 'FLIGHT' ? '출발' : '체크인'} {startDisplay}
                            </span>
                          )}
                        </div>
                        <h3 className="text-lg font-extrabold text-text">{booking.title}</h3>
                        {endDisplay && (
                          <p className="text-xs font-semibold text-text-secondary tabular-nums">
                            {booking.category === 'FLIGHT' ? '도착' : '체크아웃'}: {endDisplay}
                          </p>
                        )}
                        {booking.address && (
                          <p className="text-sm text-text-secondary flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {booking.address}
                          </p>
                        )}
                        {booking.memo && <p className="text-sm text-muted">{booking.memo}</p>}
                      </div>

                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => setActionBooking(booking)}
                          aria-label={`${booking.title} 작업 더보기`}
                          title="더보기"
                          className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text cursor-pointer"
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </ListRow>

                  {booking.confirmationCode && (
                    <ListRow className="flex items-center justify-between gap-inline">
                      <div className="min-w-0">
                        <span className="block text-[11px] font-bold text-muted">예약번호</span>
                        <span className="font-mono text-base font-extrabold text-text">
                          {booking.confirmationCode}
                        </span>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleCopyCode(booking.id, booking.confirmationCode!)}
                      >
                        {copiedId === booking.id ? (
                          <>
                            <Check className="h-4 w-4" aria-hidden="true" />
                            복사됨
                          </>
                        ) : (
                          <>
                            <Copy className="h-4 w-4" aria-hidden="true" />
                            원클릭 복사
                          </>
                        )}
                      </Button>
                    </ListRow>
                  )}

                  {mergedFiles.length > 0 && (
                    <ListRow className="space-y-2">
                      <p className="text-xs font-bold text-text-secondary">
                        첨부 바우처 ({mergedFiles.length})
                      </p>
                      <div className="flex flex-wrap gap-inline">
                        {mergedFiles.map((file) => (
                          <div
                            key={file.id}
                            className="flex items-center gap-1 rounded-control border-stroke border-line-strong bg-surface-subtle px-2 py-0.5"
                          >
                            <button
                              type="button"
                              onClick={() => setPreviewFile(file)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 px-1 text-sm font-bold text-accent hover:underline cursor-pointer"
                            >
                              <Eye className="h-4 w-4" aria-hidden="true" />
                              <span className="max-w-[140px] truncate">{file.file_name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteFile(booking.id, file.id)}
                              aria-label="바우처 삭제"
                              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-danger hover:bg-danger-soft cursor-pointer"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </ListRow>
                  )}

                  <ListRow>
                    <div className="flex flex-wrap items-center justify-between gap-inline">
                      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-inline rounded-control border-stroke border-line-strong bg-surface px-3 py-2 text-sm font-semibold text-text hover:bg-surface-subtle">
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        {uploadingId === booking.id ? '압축·업로드 중...' : '바우처 업로드'}
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          className="sr-only"
                          disabled={uploadingId === booking.id}
                          onChange={(e) => {
                            handleVoucherUpload(booking.id, e.target.files)
                            e.target.value = ''
                          }}
                        />
                      </label>

                      <Button
                        variant={isExpanded ? 'secondary' : 'ghost'}
                        size="sm"
                        onClick={() => setExpandedId(isExpanded ? null : booking.id)}
                      >
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        댓글
                      </Button>
                    </div>

                    {isExpanded && (
                      <CommentSheet
                        entityType="booking"
                        entityId={booking.id}
                        title="예약 댓글"
                      />
                    )}
                  </ListRow>
                </Section>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
