export interface SavedPlaceActor {
  actorUserId: string
}

export type SavedPlaceServiceErrorCode =
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'VALIDATION'
  | 'FORBIDDEN'
  | 'ALIAS_CONFLICT'

export type SavedPlaceHttpStatus = 400 | 403 | 404 | 409

const DEFAULT_ERROR_STATUS: Record<SavedPlaceServiceErrorCode, SavedPlaceHttpStatus> = {
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  VALIDATION: 400,
  FORBIDDEN: 403,
  ALIAS_CONFLICT: 409,
}

/**
 * Domain error thrown by saved-place service functions so HTTP routes can map
 * failures without coupling services to Hono types (same pattern as trips).
 */
export class SavedPlaceServiceError extends Error {
  readonly code: SavedPlaceServiceErrorCode
  readonly status: SavedPlaceHttpStatus
  readonly responseCode: string

  constructor(
    code: SavedPlaceServiceErrorCode,
    message: string,
    options?: { responseCode?: string; status?: SavedPlaceHttpStatus },
  ) {
    super(message)
    this.name = 'SavedPlaceServiceError'
    this.code = code
    this.status = options?.status ?? DEFAULT_ERROR_STATUS[code]
    this.responseCode = options?.responseCode ?? (code === 'VALIDATION' ? 'VALIDATION_ERROR' : code)
  }
}

export const uuid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()

export function assertPositiveVersion(version: number, label = 'version'): void {
  if (!Number.isSafeInteger(version) || version < 1) {
    throw new SavedPlaceServiceError('VALIDATION', `Invalid ${label}`)
  }
}
