import { describe, expect, it } from 'vitest'
import { ApiError } from './api-client'
import {
  appendTranscribedText,
  buildBookingStartAt,
  buildExpenseSpentAt,
  canSaveDrafts,
  createCandidateDrafts,
  extractPastedImageFile,
  formatCandidateSummaryMeta,
  formatMicrophoneErrorMessage,
  formatParseErrorMessage,
  formatRecordingDuration,
  formatTranscribeErrorMessage,
  hasDraftIssue,
  inferBookingCategory,
  inferExpenseCategory,
  isDraftExpanded,
  pickSupportedRecordingMimeType,
  requestMicrophoneStreamWithGuard,
  resolveDayNumberForDate,
  resolveRecordingMimeType,
  saveSelectedDraftsSequentially,
  validateCandidateDraft,
} from './parse-helpers'

describe('parse-helpers', () => {
  it('createCandidateDrafts converts null fields to empty strings and selects all items', () => {
    const drafts = createCandidateDrafts([
      {
        kind: 'itinerary',
        title: '성산일출봉',
        date: null,
        startTime: null,
        placeName: null,
        memo: null,
      },
      {
        kind: 'booking',
        title: '제주 호텔',
        date: '2026-05-02',
        startTime: '15:00',
        confirmationNo: null,
        amount: null,
        currency: null,
        memo: null,
      },
      {
        kind: 'expense',
        title: '점심 물회',
        amount: 32000,
        currency: 'KRW',
        date: null,
      },
    ])

    expect(drafts).toHaveLength(3)
    expect(drafts[0]).toMatchObject({
      kind: 'itinerary',
      selected: true,
      title: '성산일출봉',
      date: '',
      startTime: '',
      placeName: '',
      memo: '',
      saveStatus: 'idle',
    })
    expect(drafts[1]).toMatchObject({
      kind: 'booking',
      selected: true,
      date: '2026-05-02',
      startTime: '15:00',
      amount: '',
      currency: '',
    })
    expect(drafts[2]).toMatchObject({
      kind: 'expense',
      selected: true,
      amount: '32000',
      currency: 'KRW',
      date: '',
    })
  })

  it('validateCandidateDraft and canSaveDrafts enforce required fields only on selected pending items', () => {
    const drafts = createCandidateDrafts([
      {
        kind: 'itinerary',
        title: '오름 산책',
        date: null,
        startTime: null,
        placeName: null,
        memo: null,
      },
      {
        kind: 'expense',
        title: '카페',
        amount: 9000,
        currency: 'KRW',
        date: null,
      },
    ])

    expect(canSaveDrafts(drafts)).toBe(true)

    // Clear required title on itinerary
    drafts[0]!.title = '   '
    expect(validateCandidateDraft(drafts[0]!)).toBe('제목을 입력해 주세요.')
    expect(canSaveDrafts(drafts)).toBe(false)

    // Unchecking the invalid item allows saving the remaining valid item
    drafts[0]!.selected = false
    expect(canSaveDrafts(drafts)).toBe(true)

    // Invalid expense amount disables saving
    drafts[1]!.amount = '0'
    expect(validateCandidateDraft(drafts[1]!)).toBe('금액은 1 이상의 정수로 입력해 주세요.')
    expect(canSaveDrafts(drafts)).toBe(false)

    // Valid amount + invalid currency disables saving
    drafts[1]!.amount = '9000'
    drafts[1]!.currency = 'KR'
    expect(validateCandidateDraft(drafts[1]!)).toBe('통화 코드 3자리(예: KRW)를 입력해 주세요.')
    expect(canSaveDrafts(drafts)).toBe(false)
  })

  it('saveSelectedDraftsSequentially executes in order, handles partial failure, and retries only failed items', async () => {
    const drafts = createCandidateDrafts([
      {
        kind: 'itinerary',
        title: '첫째 일정',
        date: '2026-05-01',
        startTime: '10:00',
        placeName: null,
        memo: null,
      },
      {
        kind: 'booking',
        title: '둘째 예약',
        date: '2026-05-01',
        startTime: '14:00',
        confirmationNo: null,
        amount: null,
        currency: null,
        memo: null,
      },
      {
        kind: 'expense',
        title: '셋째 지출',
        amount: 15000,
        currency: 'KRW',
        date: '2026-05-01',
      },
    ])

    // Unselect the 3rd item
    drafts[2]!.selected = false

    const calls: string[] = []
    const firstRun = await saveSelectedDraftsSequentially(drafts, async (draft) => {
      calls.push(draft.title)
      if (draft.title === '둘째 예약') {
        throw new ApiError('SERVER_ERROR', '예약 저장 실패', 500)
      }
    })

    expect(calls).toEqual(['첫째 일정', '둘째 예약'])
    expect(firstRun.savedCount).toBe(1)
    expect(firstRun.failedCount).toBe(1)
    expect(firstRun.drafts[0]!.saveStatus).toBe('saved')
    expect(firstRun.drafts[1]!.saveStatus).toBe('failed')
    expect(firstRun.drafts[1]!.saveError).toBe('예약 저장 실패')
    expect(firstRun.drafts[2]!.saveStatus).toBe('idle')

    // Retry only retries the failed item, not the already saved item
    const retryCalls: string[] = []
    const secondRun = await saveSelectedDraftsSequentially(firstRun.drafts, async (draft) => {
      retryCalls.push(draft.title)
    })

    expect(retryCalls).toEqual(['둘째 예약'])
    expect(secondRun.savedCount).toBe(1)
    expect(secondRun.failedCount).toBe(0)
    expect(secondRun.drafts[0]!.saveStatus).toBe('saved')
    expect(secondRun.drafts[1]!.saveStatus).toBe('saved')
  })

  it('formatParseErrorMessage maps HTTP status codes and network errors to Korean guidance', () => {
    expect(formatParseErrorMessage(new ApiError('QUOTA_EXCEEDED', 'limit', 429))).toContain('한도')
    expect(formatParseErrorMessage(new ApiError('CONFIG', 'disabled', 503))).toContain('비활성화')
    expect(formatParseErrorMessage(new ApiError('INPUT_TOO_LARGE', 'big', 413))).toContain('용량')
    expect(formatParseErrorMessage(new ApiError('TRIP_CANCELLED', 'cancelled', 409))).toContain('취소된 일정')
    expect(formatParseErrorMessage(new ApiError('VALIDATION_ERROR', 'bad', 400))).toContain('형식')
    expect(formatParseErrorMessage(new ApiError('ALL_PROVIDERS_FAILED', 'fail', 502))).toContain('서버 오류')
    expect(formatParseErrorMessage(new TypeError('Failed to fetch'))).toContain('네트워크')
  })

  it('helper mappers resolve dayNumber, booking startAt, expense spentAt, and categories', () => {
    expect(resolveDayNumberForDate('2026-05-01', '2026-05-03', '2026-05-02')).toBe(2)
    expect(resolveDayNumberForDate('2026-05-01', '2026-05-03', '2026-05-10')).toBeNull()
    expect(resolveDayNumberForDate('2026-05-01', '2026-05-03', '')).toBeNull()

    expect(buildBookingStartAt('2026-05-02', '14:30')).toBe('2026-05-02T14:30')
    expect(buildBookingStartAt('2026-05-02', '')).toBe('2026-05-02')
    expect(buildBookingStartAt('', '14:30')).toBeNull()

    expect(buildExpenseSpentAt('2026-05-02')).toBe('2026-05-02T00:00:00.000Z')
    expect(buildExpenseSpentAt('')).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    expect(inferBookingCategory('대한항공 김포-제주')).toBe('FLIGHT')
    expect(inferBookingCategory('신라호텔 체크인')).toBe('STAY')
    expect(inferExpenseCategory('점심 물회')).toBe('식비')
    expect(inferExpenseCategory('택시 이동')).toBe('교통')
  })

  it('expands only clicked cards or cards with validation/save issues, and formats summary metadata', () => {
    const drafts = createCandidateDrafts([
      {
        kind: 'itinerary',
        title: '성산일출봉',
        date: '2026-05-02',
        startTime: '14:00',
        placeName: '제주 서귀포시',
        memo: null,
      },
      {
        kind: 'expense',
        title: '',
        amount: 32000,
        currency: 'KRW',
        date: null,
      },
    ])

    // Valid card starts collapsed; invalid card auto-expands
    expect(hasDraftIssue(drafts[0]!)).toBe(false)
    expect(hasDraftIssue(drafts[1]!)).toBe(true)
    expect(isDraftExpanded(drafts[0]!, null)).toBe(false)
    expect(isDraftExpanded(drafts[1]!, null)).toBe(true)

    // Clicking valid card expands only that card while keeping error card open
    expect(isDraftExpanded(drafts[0]!, drafts[0]!.id)).toBe(true)
    expect(isDraftExpanded(drafts[1]!, drafts[0]!.id)).toBe(true)

    // Saved card collapses even if previously selected
    drafts[0]!.saveStatus = 'saved'
    expect(isDraftExpanded(drafts[0]!, drafts[0]!.id)).toBe(false)

    expect(formatCandidateSummaryMeta(drafts[0]!)).toEqual([
      '2026-05-02 14:00',
      '제주 서귀포시',
    ])
    expect(formatCandidateSummaryMeta(drafts[1]!)).toEqual(['날짜 미정', '32,000원'])
  })

  it('extractPastedImageFile extracts image files from clipboard items or files', () => {
    const imageFile = new File(['abc'], 'capture.png', { type: 'image/png' })
    const textOnly = {
      items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] as unknown as DataTransferItemList,
      files: [] as unknown as FileList,
    }
    expect(extractPastedImageFile(textOnly)).toBeNull()

    const withItem = {
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => imageFile }] as unknown as DataTransferItemList,
      files: [] as unknown as FileList,
    }
    expect(extractPastedImageFile(withItem)).toBe(imageFile)

    const withFileFallback = {
      items: [] as unknown as DataTransferItemList,
      files: [imageFile] as unknown as FileList,
    }
    expect(extractPastedImageFile(withFileFallback)).toBe(imageFile)
  })

  it('voice recording helpers pick mime types, append transcribed text, format duration, and map errors', () => {
    expect(
      pickSupportedRecordingMimeType((m) => m === 'audio/mp4' || m === 'audio/ogg'),
    ).toBe('audio/mp4')
    expect(pickSupportedRecordingMimeType(() => false)).toBeNull()
    expect(pickSupportedRecordingMimeType(undefined)).toBeNull()

    expect(resolveRecordingMimeType('audio/webm;codecs=opus', 'audio/mp4')).toBe('audio/webm')
    expect(resolveRecordingMimeType('', 'audio/mp4;codecs=mp4a.40.2')).toBe('audio/mp4')
    expect(resolveRecordingMimeType('', null, 'audio/ogg;codecs=opus')).toBe('audio/ogg')
    expect(resolveRecordingMimeType('', null, '')).toBe('audio/mp4')
    expect(resolveRecordingMimeType(undefined, null, undefined)).toBe('audio/mp4')
    expect(resolveRecordingMimeType('video/webm', null)).toBeNull()

    expect(appendTranscribedText('', '  내일 오전 10시 속초  ')).toBe('내일 오전 10시 속초')
    expect(appendTranscribedText('기존 메모', '추가 일정')).toBe('기존 메모 추가 일정')
    expect(appendTranscribedText('기존 메모\n', '추가 일정')).toBe('기존 메모\n추가 일정')
    expect(appendTranscribedText('기존 메모', '   ')).toBe('기존 메모')
    expect(appendTranscribedText('가나다', '라마바', 5)).toBe('가나다 라')

    expect(formatRecordingDuration(0)).toBe('00:00')
    expect(formatRecordingDuration(9)).toBe('00:09')
    expect(formatRecordingDuration(60)).toBe('01:00')
    expect(formatRecordingDuration(99)).toBe('01:00')

    expect(formatMicrophoneErrorMessage({ name: 'NotAllowedError' })).toContain('권한')
    expect(formatMicrophoneErrorMessage({ name: 'NotFoundError' })).toContain('마이크를 찾을 수 없어요')
    expect(formatMicrophoneErrorMessage({ name: 'NotReadableError' })).toContain('사용할 수 없어요')
    expect(formatMicrophoneErrorMessage(new Error('unknown'))).toContain('키보드로 입력')

    expect(formatTranscribeErrorMessage(new ApiError('QUOTA_EXCEEDED', 'limit', 429))).toContain('한도')
    expect(formatTranscribeErrorMessage(new ApiError('CONFIG', 'off', 503))).toContain('비활성화')
    expect(formatTranscribeErrorMessage(new ApiError('INPUT_TOO_LARGE', 'big', 413))).toContain('2MB')
    expect(formatTranscribeErrorMessage(new ApiError('UNSUPPORTED_INPUT', 'bad', 400))).toContain('오디오 형식')
    expect(formatTranscribeErrorMessage(new ApiError('TRANSCRIBE_FAILED', 'fail', 502))).toContain('서버 오류')
    expect(formatTranscribeErrorMessage(new TypeError('Failed to fetch'))).toContain('네트워크')
  })

  it('requestMicrophoneStreamWithGuard releases tracks and rejects stale stream when sheet closes and reopens mid-request', async () => {
    const tracker = { isOpen: true, sessionId: 1 }
    let resolveStream!: (stream: MediaStream) => void
    const pendingGetUserMedia = () =>
      new Promise<MediaStream>((resolve) => {
        resolveStream = resolve
      })

    const requestSessionId = ++tracker.sessionId // 2
    const promise = requestMicrophoneStreamWithGuard(pendingGetUserMedia, tracker, requestSessionId)

    // User closes sheet and immediately reopens it before getUserMedia resolves
    tracker.isOpen = false
    tracker.sessionId += 1 // 3
    tracker.isOpen = true
    tracker.sessionId += 1 // 4

    let stopped = 0
    const fakeStream = {
      getTracks: () => [{ stop: () => { stopped += 1 } }, { stop: () => { stopped += 1 } }],
    } as unknown as MediaStream
    resolveStream(fakeStream)

    expect(await promise).toBeNull()
    expect(stopped).toBe(2)

    // Active session receives stream without stopping tracks
    let activeStopped = 0
    const activeStream = {
      getTracks: () => [{ stop: () => { activeStopped += 1 } }],
    } as unknown as MediaStream
    const activeId = ++tracker.sessionId
    expect(
      await requestMicrophoneStreamWithGuard(async () => activeStream, tracker, activeId),
    ).toBe(activeStream)
    expect(activeStopped).toBe(0)
  })
})
