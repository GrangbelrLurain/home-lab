import type { DocMetaEntry } from './types';

export const DOC_SLUG_RE = /^[a-z0-9-]{1,64}$/;

export const DOCS: DocMetaEntry[] = [
  {
    slug: 'sample-trip',
    title: '예시 여행 계획',
    date: '2030-01-01',
    description: '2030-01-01 – 2030-01-03 예시 일정, 후보, 확인 목록',
  },
];

export interface RefLink {
  title: string;
  url: string;
  source?: string;
}

export interface RefGroup {
  title: string;
  links: RefLink[];
}

export interface ChecklistItemDef {
  id: string;
  text: string;
  tel?: string;
}

export interface WeatherDay {
  date: string;
  temp?: string;
  meta?: string;
  emptyText?: string;
}

export interface StaticDocConfig {
  title: string;
  datePill: string;
  metaChip: string;
  route: string[];
  overview: { dayKey: string; text: string }[];
  overviewCallout: { before: string; strong: string; after: string };
  weatherBadge: string;
  weatherDays: WeatherDay[];
  weatherNote: string;
  refsBadge: string;
  refs: RefGroup[];
  checklist: ChecklistItemDef[];
  footer: string;
}

export const SOKCHO_STATIC: StaticDocConfig = {
  title: '예시 여행 계획',
  datePill: '2030-01-01 – 2030-01-03',
  metaChip: '예시 일정',
  route: ['예시 출발지', '도시 A', '도시 B'],
  overview: [
    { dayKey: '1일', text: '도시 A 도착. 숙소·카페에서 휴식.' },
    { dayKey: '2일', text: '느긋한 오전. 해 지기 전 도시 B 이동.' },
    { dayKey: '3일', text: '도시 B 휴식 후 귀가.' },
  ],
  overviewCallout: {
    before: '도시 A 숙소는 ',
    strong: '첫날 1박만',
    after: ' 예약하는 예시 일정입니다.',
  },
  weatherBadge: '도시 A 기준',
  weatherDays: [
    { date: '2030-01-01(화)', emptyText: '예보 없음' },
    { date: '2030-01-02(수)', emptyText: '예보 없음' },
    { date: '2030-01-03(목)', emptyText: '예보 없음' },
  ],
  weatherNote: '예시 데이터입니다. 실제 예보가 아니므로 출발 전날 날씨를 확인해 주세요.',
  refsBadge: '예시 참고 자료',
  refs: [
    {
      title: '날씨',
      links: [
        { title: '예시 날씨 자료 1', url: 'https://example.com/weather/1' },
        { title: '예시 날씨 자료 2', url: 'https://example.com/weather/2' },
      ],
    },
    {
      title: '관광지',
      links: [
        { title: '예시 관광지 정보', url: 'https://example.com/places/1' },
        { title: '예시 관광지 방문기', url: 'https://example.com/places/2' },
      ],
    },
    {
      title: '행사',
      links: [
        { title: '예시 행사 안내', url: 'https://example.com/events/1' },
      ],
    },
    {
      title: '카페·식당 후보',
      links: [
        { title: '예시 카페 목록', url: 'https://example.com/food/1' },
        { title: '예시 식당 목록', url: 'https://example.com/food/2' },
      ],
    },
    {
      title: '참고 게시물',
      links: [
        { title: '예시 참고 게시물', url: 'https://example.com/posts/1', source: '예시 링크' },
      ],
    },
  ],
  checklist: [
    { id: 'check-stay', text: '도시 A 숙소 예약 (첫날 1박, 주차 가능 여부)' },
    { id: 'check-weather', text: '출발 전 날씨 확인 (눈 예보 시 일정 조정)' },
    { id: 'check-place', text: '예시 관광지 관람 시간·주차 확인' },
    { id: 'check-navi', text: '내비게이션 소요 시간 확인 (예시 출발지→도시 A, 도시 A→도시 B)' },
    { id: 'check-arrival', text: '도시 B 도착 시간·저녁 식사 확인' },
    { id: 'check-snow', text: '눈 예보 시 체인·스노우타이어 점검' },
  ],
  footer: '예시 데이터입니다. 실제 여행 정보가 아닙니다.',
};
