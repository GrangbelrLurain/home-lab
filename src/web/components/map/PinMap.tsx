import * as React from 'react'
import { ExternalLink, MapPin as MapPinIcon, X } from 'lucide-react'
import { formatDateWithWeekday } from '../../lib/format-date'
import {
  buildExternalMapUrl,
  getExternalMapLabel,
  type MapProviderType,
} from '../../lib/map-open'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import { Section } from '../ui/section'

export interface MapPin {
  id: string
  dayNumber: number | null
  dayDateStr?: string | null
  title: string
  placeName?: string | null
  address?: string | null
  lat: number
  lng: number
  mapProvider?: MapProviderType | null
  mapUrl?: string | null
  sortOrder?: string | null
}

const DAY_COLOR_VARS = [
  '--pin-day-1',
  '--pin-day-2',
  '--pin-day-3',
  '--pin-day-4',
  '--pin-day-5',
] as const

function colorTokenForDay(dayNumber: number | null): string {
  if (!dayNumber || dayNumber < 1) return '--pin-day-unassigned'
  return DAY_COLOR_VARS[(dayNumber - 1) % DAY_COLOR_VARS.length]
}

function colorVarForDay(dayNumber: number | null): string {
  return `var(${colorTokenForDay(dayNumber)})`
}

function resolveColorForDay(dayNumber: number | null): string {
  if (typeof window === 'undefined') return 'currentColor'
  const resolved = getComputedStyle(document.documentElement)
    .getPropertyValue(colorTokenForDay(dayNumber))
    .trim()
  return resolved || 'currentColor'
}

export interface PinMapProps {
  pins: MapPin[]
  selectedDay?: number | null
  className?: string
}

export function PinMap({ pins, selectedDay = null, className = '' }: PinMapProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null)
  const [selectedPin, setSelectedPin] = React.useState<MapPin | null>(null)
  const [mapError, setMapError] = React.useState<string | null>(null)

  const visiblePins = React.useMemo(() => {
    const filtered =
      selectedDay == null ? pins : pins.filter((pin) => pin.dayNumber === selectedDay)
    return filtered.filter((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lng))
  }, [pins, selectedDay])

  React.useEffect(() => {
    if (!containerRef.current || visiblePins.length === 0) return

    let disposed = false
    let mapInstance: { remove: () => void } | null = null
    const markers: Array<{ remove: () => void }> = []

    async function initMap() {
      try {
        const mod = await import('maplibre-gl')
        const maplibregl = (mod as unknown as { default?: typeof mod }).default ?? mod
        await import('maplibre-gl/dist/maplibre-gl.css')
        if (disposed || !containerRef.current) return

        const first = visiblePins[0]
        const map = new maplibregl.Map({
          container: containerRef.current,
          style: {
            version: 8,
            sources: {
              osm: {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '&copy; OpenStreetMap contributors',
              },
            },
            layers: [
              {
                id: 'osm-tiles',
                type: 'raster',
                source: 'osm',
              },
            ],
          },
          center: [first.lng, first.lat],
          zoom: 12,
        })
        mapInstance = map

        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

        map.on('load', () => {
          if (disposed) return

          const byDay = new Map<number, MapPin[]>()
          for (const pin of visiblePins) {
            const key = pin.dayNumber ?? 0
            const list = byDay.get(key) || []
            list.push(pin)
            byDay.set(key, list)
          }

          for (const [dayKey, dayPins] of byDay.entries()) {
            if (dayPins.length < 2) continue
            const sourceId = `route-day-${dayKey}`
            map.addSource(sourceId, {
              type: 'geojson',
              data: {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'LineString',
                  coordinates: dayPins.map((p) => [p.lng, p.lat]),
                },
              },
            })
            map.addLayer({
              id: `route-line-${dayKey}`,
              type: 'line',
              source: sourceId,
              layout: {
                'line-join': 'round',
                'line-cap': 'round',
              },
              paint: {
                'line-color': resolveColorForDay(dayKey || null),
                'line-width': 3.5,
                'line-opacity': 0.85,
                'line-dasharray': [2, 1.5],
              },
            })
          }
        })

        if (visiblePins.length > 1) {
          const bounds = new maplibregl.LngLatBounds()
          for (const pin of visiblePins) {
            bounds.extend([pin.lng, pin.lat])
          }
          map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 0 })
        }

        visiblePins.forEach((pin, index) => {
          const el = document.createElement('button')
          el.type = 'button'
          el.setAttribute('aria-label', `${pin.placeName || pin.title} 핀 열기`)
          el.style.width = '34px'
          el.style.height = '34px'
          el.style.borderRadius = '9999px'
          el.style.border = '3px solid var(--surface)'
          el.style.backgroundColor = colorVarForDay(pin.dayNumber)
          el.style.color = 'var(--on-accent)'
          el.style.fontWeight = '700'
          el.style.fontSize = '13px'
          el.style.boxShadow = 'var(--shadow-float)'
          el.style.cursor = 'pointer'
          el.textContent = String(index + 1)
          el.addEventListener('click', (ev) => {
            ev.stopPropagation()
            setSelectedPin(pin)
          })

          const marker = new maplibregl.Marker({ element: el })
            .setLngLat([pin.lng, pin.lat])
            .addTo(map)
          markers.push(marker)
        })
      } catch (err) {
        if (!disposed) {
          setMapError(err instanceof Error ? err.message : '지도를 불러올 수 없습니다.')
        }
      }
    }

    setMapError(null)
    void initMap()

    return () => {
      disposed = true
      markers.forEach((m) => m.remove())
      mapInstance?.remove()
    }
  }, [visiblePins])

  if (visiblePins.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-inline py-10 text-center">
        <MapPinIcon className="h-8 w-8 text-muted" aria-hidden="true" />
        <p className="text-base font-semibold text-text-secondary">표시할 위치 핀이 없습니다.</p>
      </div>
    )
  }

  return (
    <div className={`relative space-y-stack ${className}`}>
      <div className="relative overflow-hidden rounded-container border-stroke border-line bg-accent-soft">
        <div ref={containerRef} className="h-[340px] w-full" aria-label="일정 지도" />
        {mapError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-surface/95 p-section-x text-center">
            <p className="text-sm font-semibold text-text-secondary">
              지도 렌더링을 초기화할 수 없습니다. 아래 장소 목록에서 바로 확인하세요.
            </p>
          </div>
        )}
      </div>

      {/* Accessible pin quick-selector list */}
      <div className="flex gap-inline overflow-x-auto pb-1">
        {visiblePins.map((pin, idx) => (
          <button
            key={pin.id}
            type="button"
            onClick={() => setSelectedPin(pin)}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-inline rounded-control border-stroke border-line-strong bg-surface px-3 py-2 text-sm font-semibold text-text hover:bg-surface-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer"
          >
            <span
              className="inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-on-accent"
              style={{ backgroundColor: colorVarForDay(pin.dayNumber) }}
            >
              {idx + 1}
            </span>
            <span>{pin.placeName || pin.title}</span>
          </button>
        ))}
      </div>

      {/* Floating card for selected pin */}
      {selectedPin && (
        <div
          role="dialog"
          aria-label="선택된 장소 정보"
          className="fixed inset-x-0 bottom-16 z-40 mx-auto max-w-2xl px-page-x pb-2"
        >
          <Section bordered className="border-accent bg-surface p-section-x shadow-float">
            <div className="flex items-start justify-between gap-stack">
              <div className="space-y-1">
                <div className="flex items-center gap-inline">
                  {selectedPin.dayNumber != null && (
                    <Badge variant="accent">
                      Day {selectedPin.dayNumber}
                      {selectedPin.dayDateStr
                        ? ` · ${formatDateWithWeekday(selectedPin.dayDateStr)}`
                        : ''}
                    </Badge>
                  )}
                  <span className="text-xs font-semibold text-text-secondary">
                    {selectedPin.mapProvider || 'MANUAL'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-text">
                  {selectedPin.placeName || selectedPin.title}
                </h3>
                {selectedPin.placeName && selectedPin.title !== selectedPin.placeName && (
                  <p className="text-sm font-medium text-text-secondary">{selectedPin.title}</p>
                )}
                {selectedPin.address && (
                  <p className="text-sm text-text-secondary">{selectedPin.address}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedPin(null)}
                aria-label="장소 정보 닫기"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-3">
              <a
                href={buildExternalMapUrl(selectedPin)}
                target="_blank"
                rel="noopener noreferrer"
                className="block"
              >
                <Button className="w-full" size="default">
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {getExternalMapLabel(selectedPin.mapProvider)}
                </Button>
              </a>
            </div>
          </Section>
        </div>
      )}
    </div>
  )
}
