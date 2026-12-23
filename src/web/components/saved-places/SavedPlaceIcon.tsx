import { Home, MapPin, Star, Users } from 'lucide-react'
import type { SavedPlaceIcon as SavedPlaceIconType } from '../../lib/api-client'
import { SAVED_PLACE_ICON_LABELS } from '../../lib/saved-places-helpers'

const ICON_COMPONENTS = {
  home: Home,
  parents: Users,
  pin: MapPin,
  star: Star,
} as const

export function SavedPlaceIcon({ icon, className }: { icon: SavedPlaceIconType; className?: string }) {
  const Icon = ICON_COMPONENTS[icon] ?? MapPin
  return (
    <span
      className={className ?? 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent'}
      title={SAVED_PLACE_ICON_LABELS[icon]}
      aria-label={SAVED_PLACE_ICON_LABELS[icon]}
      role="img"
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
    </span>
  )
}
