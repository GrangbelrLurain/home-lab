export interface KakaoSharePayload {
  title: string
  description: string
  linkUrl: string
  copyText: string
  buttonTitle?: string
}

interface KakaoSdk {
  isInitialized: () => boolean
  init: (key: string) => void
  Share: {
    sendDefault: (options: {
      objectType: 'feed'
      content: {
        title: string
        description: string
        imageUrl: string
        link: { mobileWebUrl: string; webUrl: string }
      }
      buttons?: Array<{
        title: string
        link: { mobileWebUrl: string; webUrl: string }
      }>
    }) => void
  }
}

declare global {
  interface Window {
    Kakao?: KakaoSdk
  }
}

let sdkLoadPromise: Promise<KakaoSdk | null> | null = null

function loadKakaoSdk(appKey: string): Promise<KakaoSdk | null> {
  if (typeof window === 'undefined') return Promise.resolve(null)
  if (window.Kakao) {
    if (!window.Kakao.isInitialized()) window.Kakao.init(appKey)
    return Promise.resolve(window.Kakao)
  }
  if (sdkLoadPromise) return sdkLoadPromise

  sdkLoadPromise = new Promise((resolve) => {
    const script = document.createElement('script')
    script.src = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.2/kakao.min.js'
    script.async = true
    script.onload = () => {
      if (window.Kakao) {
        if (!window.Kakao.isInitialized()) window.Kakao.init(appKey)
        resolve(window.Kakao)
      } else {
        resolve(null)
      }
    }
    script.onerror = () => resolve(null)
    document.head.appendChild(script)
  })

  return sdkLoadPromise
}

export async function copyShareText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  document.execCommand('copy')
  document.body.removeChild(textarea)
}

export async function shareViaKakaoOrCopy(
  payload: KakaoSharePayload,
): Promise<{ method: 'kakao' | 'clipboard' }> {
  const kakaoKey = import.meta.env.VITE_KAKAO_JS_KEY
  if (kakaoKey) {
    const sdk = await loadKakaoSdk(kakaoKey)
    if (sdk) {
      sdk.Share.sendDefault({
        objectType: 'feed',
        content: {
          title: payload.title,
          description: payload.description,
          imageUrl: `${window.location.origin}/icons/icon-512.png`,
          link: {
            mobileWebUrl: payload.linkUrl,
            webUrl: payload.linkUrl,
          },
        },
        buttons: [
          {
            title: payload.buttonTitle || '자세히 보기',
            link: {
              mobileWebUrl: payload.linkUrl,
              webUrl: payload.linkUrl,
            },
          },
        ],
      })
      return { method: 'kakao' }
    }
  }

  await copyShareText(payload.copyText)
  return { method: 'clipboard' }
}
