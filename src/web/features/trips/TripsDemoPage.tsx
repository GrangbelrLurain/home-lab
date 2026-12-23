import * as React from 'react'
import { MapPin } from 'lucide-react'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { AppShell } from '../../components/layout/AppShell'
import { type MapPin as PinItem, PinMap } from '../../components/map/PinMap'
import { Section, SectionHeader, SegmentedControl } from '../../components/ui/section'

const DEMO_PINS: PinItem[] = [
  {
    id: 'pin-1',
    dayNumber: 1,
    title: '속초 중앙시장 점심',
    placeName: '속초관광수산시장',
    address: '강원특별자치도 속초시 중앙로147번길 12',
    lat: 38.2045,
    lng: 128.5902,
    mapProvider: 'NAVER',
  },
  {
    id: 'pin-2',
    dayNumber: 1,
    title: '바다 산책',
    placeName: '속초해수욕장',
    address: '강원특별자치도 속초시 해오름로 186',
    lat: 38.1903,
    lng: 128.6032,
    mapProvider: 'NAVER',
  },
  {
    id: 'pin-3',
    dayNumber: 2,
    title: '케이블카 탑승',
    placeName: '설악산 국립공원',
    address: '강원특별자치도 속초시 설악산로 1085',
    lat: 38.1731,
    lng: 128.4872,
    mapProvider: 'GOOGLE',
  },
]

export function TripsDemoPage() {
  const [selectedDay, setSelectedDay] = React.useState<'ALL' | 1 | 2>('ALL')

  return (
    <AppShell title="여행 · 지도">
      <div className="space-y-section-gap">
        <div className="space-y-2">
          <SectionHeader
            title={
              <span className="inline-flex items-center gap-inline">
                <MapPin className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                일정 지도 미리보기
              </span>
            }
            description="날짜별 색상 핀과 동선을 확인하고, 핀을 누르면 네이버·구글 지도로 바로 열립니다."
          />

          <Section className="p-section-x space-y-stack">
            <SegmentedControl
              ariaLabel="일정 날짜 선택"
              value={selectedDay}
              onChange={setSelectedDay}
              options={[
                { value: 'ALL', label: '전체 일정' },
                { value: 1, label: 'Day 1' },
                { value: 2, label: 'Day 2' },
              ]}
            />

            <PinMap pins={DEMO_PINS} selectedDay={selectedDay === 'ALL' ? null : selectedDay} />
          </Section>
        </div>

        <Section className="p-section-x">
          <CommentSheet
            entityType="trip_demo"
            entityId="demo-trip"
            title="일정 메모 댓글"
            initialComments={[
              {
                id: 'c-1',
                entityType: 'trip_demo',
                entityId: 'demo-trip',
                authorUserId: 'u-1',
                authorName: '어머니',
                body: '시장 주차장은 공영주차장 이용하면 편해요.',
                createdAt: '2026-12-18T08:00:00.000Z',
                updatedAt: '2026-12-18T08:00:00.000Z',
              },
            ]}
          />
        </Section>
      </div>
    </AppShell>
  )
}
