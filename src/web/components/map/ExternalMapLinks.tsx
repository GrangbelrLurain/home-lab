import { ExternalLink } from 'lucide-react'
import {
  buildExternalMapLinks,
  type MapLinkTarget,
} from '../../lib/map-open'
import { cn } from '../../lib/utils'
import { MapProviderLogo } from './MapProviderLogo'

interface ExternalMapLinksProps {
  /** Place/item name used in the accessible label of each chip. */
  title: string
  target: MapLinkTarget
  className?: string
}

/**
 * Map chips for providers with a saved URL only (Google 지도 /
 * NAVER 워드마크+지도), each with its official logo; an unrecognised saved URL shows a single
 * generic "지도 열기" chip. The visual chip is compact (28px tall, text-xs)
 * so both chips sit side by side even at 390px, while the touch target is
 * invisibly expanded to 44px tall via a ::before pseudo-element.
 */
export function ExternalMapLinks({ title, target, className }: ExternalMapLinksProps) {
  const links = buildExternalMapLinks(target)
  if (links.length === 0) return null

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {links.map((link) => (
        <a
          key={link.provider ?? link.href}
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${title} ${link.label}`}
          title={link.label}
          className="relative inline-flex h-7 items-center justify-center gap-1.5 rounded-full border border-stroke bg-surface px-2.5 text-xs font-bold whitespace-nowrap text-text-secondary hover:bg-surface-subtle hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent before:absolute before:inset-x-0 before:-inset-y-2 before:content-['']"
        >
          {link.provider ? (
            <MapProviderLogo provider={link.provider} />
          ) : (
            <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          {link.shortLabel}
        </a>
      ))}
    </div>
  )
}
