import { z } from 'zod'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { db, type Database, type Env } from '../../db/client'
import {
  recordAudit,
  type ApiKeyAuditAction,
  type ApiKeyContext,
} from '../../services/trip-api-keys/service'
import { TripServiceError, type TripActor } from '../../services/trips/shared'

export interface McpToolContext {
  env: Env
  database: Database
  apiKeyContext: ApiKeyContext
  actor: TripActor
}

export function makeToolContext(env: Env, apiKeyContext: ApiKeyContext): McpToolContext {
  return {
    env,
    database: db(env),
    apiKeyContext,
    actor: {
      tripId: apiKeyContext.tripId,
      actorUserId: apiKeyContext.issuerUserId,
      actorRole: apiKeyContext.issuerRole,
    },
  }
}

export type ToolAction = ApiKeyAuditAction

export const READ_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
} as const
export const CREATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
} as const
export const UPDATE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
} as const
export const DELETE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  // A second delete with the same id/version returns NOT_FOUND instead of
  // succeeding again, so deletes are not idempotent in effect.
  idempotentHint: false,
} as const

class ScopeDeniedError extends Error {
  constructor() {
    super('WRITE scope required')
    this.name = 'ScopeDeniedError'
  }
}

export class ExchangeRateMissingError extends TripServiceError {
  constructor(currency: string) {
    super(
      'VALIDATION',
      `환율을 찾을 수 없습니다. ${currency} 기본환율이 여행에 등록되어 있지 않으니 exchangeRate를 직접 입력하세요.`,
    )
    this.name = 'ExchangeRateMissingError'
  }
}

export const idField = z.string().min(1).describe('대상 항목 ID. list/get 도구 결과의 id 값을 사용하세요.')
export const versionField = z
  .number()
  .int()
  .positive()
  .describe(
    '낙관적 동시성 버전. 조회 결과의 version 값을 그대로 입력하세요. VERSION_CONFLICT 오류 시 최신 version을 다시 조회 후 재시도하세요.',
  )
export const confirmDeleteField = z
  .literal(true)
  .describe('삭제 확인 플래그. 삭제를 실행하려면 반드시 true를 입력하세요.')
export const beforeIdField = z
  .string()
  .min(1)
  .optional()
  .describe('이 항목 앞에 삽입/이동할 기준 항목 ID (beforeId와 afterId 중 하나)')
export const afterIdField = z
  .string()
  .min(1)
  .optional()
  .describe('이 항목 뒤에 삽입/이동할 기준 항목 ID (beforeId와 afterId 중 하나)')

export const paginationSchema = z.object({
  limit: z
    .number()
    .int()
    .min(1)
    .max(200)
    .default(100)
    .describe('한 번에 가져올 항목 수 (기본 100, 최대 200)'),
  offset: z.number().int().min(0).default(0).describe('건너뛸 항목 수. 이전 응답의 nextOffset을 사용하세요.'),
})

export interface Page<T> {
  items: T[]
  total: number
  hasMore: boolean
  nextOffset: number | null
}

export function paginate<T>(items: T[], limit: number, offset: number): Page<T> {
  const page = items.slice(offset, offset + limit)
  const nextOffset = offset + page.length
  const hasMore = nextOffset < items.length
  return { items: page, total: items.length, hasMore, nextOffset: hasMore ? nextOffset : null }
}

function okResult(value: unknown): CallToolResult {
  const structured =
    value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : { value }
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: structured,
  }
}

function failResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

interface MappedError {
  message: string
  auditStatus: 'DENIED' | 'ERROR'
  summary: string
}

export function mapToolError(error: unknown): MappedError {
  if (error instanceof ScopeDeniedError) {
    return {
      message: '쓰기 권한이 없습니다. WRITE scope API 키로 다시 호출하세요.',
      auditStatus: 'DENIED',
      summary: 'SCOPE_DENIED',
    }
  }
  if (error instanceof TripServiceError) {
    switch (error.code) {
      case 'VERSION_CONFLICT':
        return {
          message:
            '버전이 충돌했습니다. 최신 version을 get/list 도구로 다시 조회한 뒤 그 version으로 재시도하세요. (VERSION_CONFLICT)',
          auditStatus: 'ERROR',
          summary: 'VERSION_CONFLICT',
        }
      case 'NOT_FOUND':
        return {
          message: '대상을 찾을 수 없습니다. id가 올바른지 다시 확인하세요. (NOT_FOUND)',
          auditStatus: 'ERROR',
          summary: 'NOT_FOUND',
        }
      case 'FORBIDDEN':
        return {
          message: '권한이 없습니다. 이 여행에서 이 작업을 수행할 권한이 없습니다. (FORBIDDEN)',
          auditStatus: 'DENIED',
          summary: 'FORBIDDEN',
        }
      case 'VALIDATION':
        return {
          message: `입력값을 확인하세요: ${error.message} (VALIDATION)`,
          auditStatus: 'ERROR',
          summary: 'VALIDATION',
        }
    }
  }
  console.error('MCP tool error', error)
  return {
    message: '처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.',
    auditStatus: 'ERROR',
    summary: 'ERROR',
  }
}

export interface ToolOutcome {
  value: unknown
  entityId?: string
  summary?: string
}

export interface RunToolOptions {
  entityType?: string
  entityId?: string
}

function defaultSummary(value: unknown): string | undefined {
  if (Array.isArray(value)) return `count=${value.length}`
  if (value !== null && typeof value === 'object' && 'total' in value && typeof value.total === 'number') {
    return `count=${value.total}`
  }
  if (value !== null && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return `id=${value.id}`
  }
  return undefined
}

function idFromValue(value: unknown): string | undefined {
  if (value !== null && typeof value === 'object' && 'id' in value && typeof value.id === 'string') {
    return value.id
  }
  return undefined
}

async function writeAudit(
  tctx: McpToolContext,
  input: {
    toolName: string
    action: ToolAction
    entityType?: string
    entityId?: string
    status: 'SUCCESS' | 'DENIED' | 'ERROR'
    summary?: string
  },
): Promise<void> {
  try {
    await recordAudit(tctx.database, {
      tripId: tctx.apiKeyContext.tripId,
      apiKeyId: tctx.apiKeyContext.keyId,
      actorUserId: tctx.apiKeyContext.issuerUserId,
      toolName: input.toolName,
      action: input.action,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      status: input.status,
      summary: input.summary ?? null,
    })
  } catch (error) {
    console.error('MCP audit write failed', error)
  }
}

/**
 * Runs a tool handler with scope double-check, audit logging (success/denied/error,
 * ids and counts only in summaries), and service-error to MCP-result mapping.
 */
export async function runTool(
  tctx: McpToolContext,
  toolName: string,
  action: ToolAction,
  fn: () => Promise<ToolOutcome>,
  options: RunToolOptions = {},
): Promise<CallToolResult> {
  try {
    if (action !== 'READ' && tctx.apiKeyContext.scope !== 'WRITE') {
      throw new ScopeDeniedError()
    }
    const outcome = await fn()
    const entityId = outcome.entityId ?? options.entityId ?? idFromValue(outcome.value)
    await writeAudit(tctx, {
      toolName,
      action,
      entityType: options.entityType,
      entityId,
      status: 'SUCCESS',
      summary: outcome.summary ?? defaultSummary(outcome.value),
    })
    return okResult(outcome.value)
  } catch (error) {
    const mapped = mapToolError(error)
    await writeAudit(tctx, {
      toolName,
      action,
      entityType: options.entityType,
      entityId: options.entityId,
      status: mapped.auditStatus,
      summary: mapped.summary,
    })
    return failResult(mapped.message)
  }
}
