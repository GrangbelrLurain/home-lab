export const BOOKING_CATEGORIES = ['FLIGHT', 'STAY', 'RENTAL', 'TICKET', 'ETC'] as const
export const CHECKLIST_SCOPES = ['SHARED', 'PERSONAL'] as const
export const PLACE_STATUSES = ['CANDIDATE', 'SELECTED', 'REJECTED'] as const

export const TRIP_IO_GUIDE_RULES = [
  'schemaVersion(1)과 trip 객체(id 등)는 수정하지 말고 그대로 유지하세요.',
  '기존 행을 수정할 때는 id와 version을 유지하고, version 숫자는 임의로 건드리지 마세요.',
  '새 행을 추가할 때는 id, version, _delete를 생략하세요.',
  '행을 삭제할 때는 배열에서 지우지 말고 해당 객체에 "_delete": true 를 추가하세요(id·version 유지).',
  '배열에서 행을 빼도(누락해도) 기존 데이터는 삭제되지 않습니다.',
  'itinerary.startTime은 "HH:mm"(00:00~23:59) 또는 null을 사용하세요.',
  'itinerary.dayNumber는 1=여행 첫날 기준 정수(null=미배정)이며, 여행 기간 밖 숫자는 가져오기 시 미배정(null)으로 처리됩니다.',
  'bookings.startAt/endAt은 "YYYY-MM-DD" 또는 "YYYY-MM-DDTHH:mm" 형식(startAt <= endAt)을 사용하세요.',
  '스키마에 없는 알 수 없는 키(필드)를 추가하지 마세요.',
] as const

export const TRIP_IO_OUTPUT_INSTRUCTION =
  '요청에 맞게 수정한 뒤 코드블록 없이 순수 JSON 전체를 돌려주세요. (``` 마크다운 코드블록 금지, _guide/_schema는 그대로 두거나 지워도 됩니다.)'

export const TRIP_IO_SECTION_EXAMPLES = {
  itinerary: {
    dayNumber: 1,
    startTime: '09:30',
    title: '공항 도착',
    placeName: '김포공항',
    address: '서울특별시 강서구 하늘길 112',
    memo: '수하물 픽업',
  },
  bookings: {
    category: 'STAY' as const,
    title: '해변 호텔',
    confirmationCode: 'RES-1234',
    startAt: '2026-12-19T15:00',
    endAt: '2026-12-21T11:00',
    address: '제주시 애월읍',
    memo: '체크인 15시',
  },
  checklists: {
    scope: 'SHARED' as const,
    title: '상비약',
    isChecked: false,
  },
  places: {
    category: 'FOOD',
    name: '로컬 식당',
    address: '제주시 중앙로 1',
    status: 'CANDIDATE' as const,
    memo: '점심 후보',
  },
} as const

export interface TripIoGuide {
  rules: readonly string[]
  outputFormat: string
  examples: typeof TRIP_IO_SECTION_EXAMPLES
}

export const TRIP_IO_GUIDE: TripIoGuide = {
  rules: TRIP_IO_GUIDE_RULES,
  outputFormat: TRIP_IO_OUTPUT_INSTRUCTION,
  examples: TRIP_IO_SECTION_EXAMPLES,
}
