// 계약 파일: src/server/services/parse/types.ts 로 그대로 복사한다. 임의 변경 금지.
import { z } from 'zod'

export const MAX_TEXT_LENGTH = 4000
export const MAX_IMAGE_BYTES = 1_500_000 // 클라이언트가 리사이즈한 이미지 기준

// 모델이 돌려주는 후보 (저장 X, 미리보기 전용). 짧은 키 대신 가독성 우선, 토큰 절약은 프롬프트에서.
export const itineraryCandidate = z.object({
  kind: z.literal('itinerary'),
  title: z.string().min(1).max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  placeName: z.string().max(120).nullable(),
  memo: z.string().max(500).nullable(),
})
export const bookingCandidate = z.object({
  kind: z.literal('booking'),
  title: z.string().min(1).max(120),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable(),
  confirmationNo: z.string().max(80).nullable(),
  amount: z.number().nonnegative().nullable(),
  currency: z.string().length(3).nullable(),
  memo: z.string().max(500).nullable(),
})
export const expenseCandidate = z.object({
  kind: z.literal('expense'),
  title: z.string().min(1).max(120),
  amount: z.number().positive(),
  currency: z.string().length(3),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
})
export const candidate = z.discriminatedUnion('kind', [itineraryCandidate, bookingCandidate, expenseCandidate])
export type Candidate = z.infer<typeof candidate>

export const parseOutput = z.object({ candidates: z.array(candidate).max(20) })
export type ParseOutput = z.infer<typeof parseOutput>

export type ParseTripContext = {
  title: string
  destination: string | null
  startDate: string // YYYY-MM-DD
  endDate: string // YYYY-MM-DD
}

export type ParseInput =
  | {
      type: 'text'
      text: string
      today: string /* YYYY-MM-DD, 서버가 주입 */
      timezone: string
      trip?: ParseTripContext
    }
  | {
      type: 'image'
      mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
      base64: string
      today: string
      timezone: string
      trip?: ParseTripContext
    }

export type ProviderResult = { raw: unknown; usage?: { inputTokens?: number; outputTokens?: number } }

// 모델 공급자: 교체 단위. 구현은 fetch/AI 바인딩만 알고, 검증·폴백·한도는 모른다.
export interface ParseProvider {
  readonly name: string // 'mock' | 'workers-ai' | 'openrouter'
  readonly supports: { text: boolean; image: boolean }
  run(input: ParseInput, signal?: AbortSignal): Promise<ProviderResult>
}

export type ParseFailure = 'INPUT_TOO_LARGE' | 'UNSUPPORTED_INPUT' | 'ALL_PROVIDERS_FAILED' | 'QUOTA_EXCEEDED'
export type ParseResult =
  | { ok: true; provider: string; candidates: Candidate[]; cached: boolean }
  | { ok: false; error: ParseFailure; attempts: { provider: string; reason: 'ERROR' | 'INVALID_OUTPUT' | 'UNSUPPORTED' }[] }

// 호출 한도/캐시는 저장소를 주입받는다 (D1 구현은 워커가, 테스트는 메모리 구현).
export interface ParseGuard {
  checkAndConsume(familyId: string): Promise<boolean> // false면 일일 한도 초과
  getCache(hash: string): Promise<Candidate[] | null>
  setCache(hash: string, candidates: Candidate[]): Promise<void>
}

export type ParseDeps = { providers: ParseProvider[] /* 앞에서부터 폴백 순서 */; guard: ParseGuard; timeoutMs?: number }
// 구현할 함수: export async function parseInputWith(deps: ParseDeps, familyId: string, input: ParseInput): Promise<ParseResult>
