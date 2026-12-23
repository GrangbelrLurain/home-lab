// Official brand assets, copied unmodified (no shape, color, or proportion
// changes) into public/brand/:
// - Google Maps pin: google-maps.png (112x112), from the official asset shown
//   on Google's geo-guidelines page (see REPORT in the source folder).
// - NAVER wordmark: naver-logotype-green.svg / naver-logotype-white.svg from
//   NAVER's official NaverBrand_Resource.zip (navercorp brand guide).
// Trademarks belong to Google LLC and NAVER Corp. respectively. In this
// private family app the marks are shown as-is, solely to identify the
// external map links in the chips below.

export type MapProviderLogoProvider = 'GOOGLE' | 'NAVER'

/**
 * Official logo for a map provider chip. Decorative only: the chip's visible
 * text and aria-label carry the meaning, so the images are aria-hidden with
 * empty alt text. Sizes preserve each asset's original aspect ratio.
 */
export function MapProviderLogo({ provider }: { provider: MapProviderLogoProvider | null | undefined }) {
  if (provider === 'GOOGLE') {
    return (
      <img
        src="/brand/google-maps.png"
        alt=""
        aria-hidden="true"
        width={16}
        height={16}
        draggable={false}
        className="h-4 w-4 shrink-0"
      />
    )
  }
  if (provider === 'NAVER') {
    // Wordmark ratio 2315:444; height 11px => width 57px. Green on light
    // surfaces, white on dark surfaces (app dark mode follows the OS
    // prefers-color-scheme, which Tailwind's dark: variant matches).
    return (
      <>
        <img
          src="/brand/naver-logotype-green.svg"
          alt=""
          aria-hidden="true"
          width={57}
          height={11}
          draggable={false}
          className="h-[11px] w-auto shrink-0 dark:hidden"
        />
        <img
          src="/brand/naver-logotype-white.svg"
          alt=""
          aria-hidden="true"
          width={57}
          height={11}
          draggable={false}
          className="hidden h-[11px] w-auto shrink-0 dark:block"
        />
      </>
    )
  }
  return null
}
