import * as React from 'react'
import { ChevronDown, MapPin } from 'lucide-react'
import {
  ApiError,
  listSavedPlaces,
  type SavedPlaceItem,
} from '../../lib/api-client'
import {
  selectableSavedPlacesForTrip,
} from '../../lib/saved-places-helpers'
import { cn } from '../../lib/utils'
import { Button } from '../ui/button'
import { SavedPlaceIcon } from './SavedPlaceIcon'

interface SavedPlacePickerProps {
  /** Trip host family: other members' places shared there are selectable too. */
  hostFamilyId?: string | null
  onSelect: (place: SavedPlaceItem) => void
  disabled?: boolean
}

/**
 * "저장한 장소에서 선택" injector for the trip add forms. Expands an inline
 * list inside the existing sheet; picking a row only fills the host form's
 * state (name/address/map URL/coordinates) via onSelect.
 */
export function SavedPlacePicker({ hostFamilyId, onSelect, disabled = false }: SavedPlacePickerProps) {
  const [open, setOpen] = React.useState(false)
  const [places, setPlaces] = React.useState<SavedPlaceItem[]>([])
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listSavedPlaces()
      setPlaces(selectableSavedPlacesForTrip(rows, hostFamilyId))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '저장한 장소를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [hostFamilyId])

  React.useEffect(() => {
    if (open) void load()
  }, [open, load])

  return (
    <div className="space-y-inline">
      <Button
        type="button"
        variant="outline"
        className="w-full"
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <MapPin className="h-4 w-4" aria-hidden="true" />
        저장한 장소에서 선택
        <ChevronDown
          className={cn('h-4 w-4 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </Button>

      {open && (
        <div className="max-h-72 space-y-1 overflow-y-auto rounded-container border-stroke border-line bg-surface-subtle p-2">
          {loading ? (
            <p role="status" className="px-2 py-3 text-sm text-text-secondary">
              저장한 장소를 불러오는 중입니다...
            </p>
          ) : error ? (
            <div className="space-y-inline px-2 py-2">
              <p role="alert" className="text-sm font-medium text-danger">
                {error}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
                다시 시도
              </Button>
            </div>
          ) : places.length === 0 ? (
            <p className="px-2 py-3 text-sm text-text-secondary">
              저장된 장소가 없습니다. 가족 상세의 &lsquo;장소&rsquo;에서 먼저 저장해 주세요.
            </p>
          ) : (
            <ul className="divide-stroke">
              {places.map((place) => (
                <li key={place.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onSelect(place)
                      setOpen(false)
                    }}
                    className="flex min-h-[44px] w-full items-center gap-stack rounded-control px-2 py-2 text-left hover:bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent cursor-pointer disabled:opacity-50"
                  >
                    <SavedPlaceIcon icon={place.icon} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-bold text-text">{place.alias}</span>
                      <span className="block truncate text-xs text-text-secondary">
                        {place.name}
                        {place.address ? ` · ${place.address}` : ''}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
