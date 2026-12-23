import { z } from 'zod'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { moneySchema, timestampSchema } from '../../../core/schemas/common'
import { createTripPoolContributionSchema } from '../../../core/schemas/trip_expenses'
import { getTrip } from '../../services/trips/trips'
import {
  createExpense,
  createPoolContribution,
  deleteExpense,
  getTripSettlement,
  listExpenses,
  listPoolContributions,
  updateExpense,
  type CreateExpenseInput,
  type UpdateExpenseInput,
} from '../../services/trips/expenses'
import {
  CREATE_ANNOTATIONS,
  DELETE_ANNOTATIONS,
  READ_ANNOTATIONS,
  UPDATE_ANNOTATIONS,
  ExchangeRateMissingError,
  confirmDeleteField,
  idField,
  paginate,
  paginationSchema,
  runTool,
  versionField,
  type McpToolContext,
} from './shared'

export interface ExpenseCurrencyInput {
  originalAmount: number
  originalCurrency: string
  exchangeRate?: number
}

export interface TripCurrencyInfo {
  baseCurrency: string
  defaultExchangeRates: Record<string, number>
}

export interface ResolvedExpenseAmounts {
  originalCurrency: string
  exchangeRate: number
  baseAmount: number
}

/**
 * Resolves the exchange rate and base-currency amount for an expense. The
 * trip base currency converts at 1; otherwise an explicitly supplied
 * exchangeRate wins, and the trip's defaultExchangeRates entry is only used
 * when the caller supplies no rate. The base amount is
 * Math.round(originalAmount * exchangeRate), as in the existing app
 * (parse-helpers). When no rate is available at all, a clear validation
 * error asks for exchangeRate directly.
 */
export function resolveExpenseAmounts(
  input: ExpenseCurrencyInput,
  trip: TripCurrencyInfo,
): ResolvedExpenseAmounts {
  const originalCurrency = input.originalCurrency.toUpperCase()
  let exchangeRate: number
  if (originalCurrency === trip.baseCurrency.toUpperCase()) {
    exchangeRate = 1
  } else if (
    input.exchangeRate !== undefined &&
    Number.isFinite(input.exchangeRate) &&
    input.exchangeRate > 0
  ) {
    exchangeRate = input.exchangeRate
  } else {
    const defaultRate =
      trip.defaultExchangeRates[originalCurrency] ?? trip.defaultExchangeRates[input.originalCurrency]
    if (typeof defaultRate === 'number' && Number.isFinite(defaultRate) && defaultRate > 0) {
      exchangeRate = defaultRate
    } else {
      throw new ExchangeRateMissingError(originalCurrency)
    }
  }
  return {
    originalCurrency,
    exchangeRate,
    baseAmount: Math.round(input.originalAmount * exchangeRate),
  }
}

const expenseSplitSchema = z
  .object({
    userId: z.string().min(1).describe('분담할 참가자 userId (get_trip participants 참조)'),
    shareAmount: moneySchema.describe(
      '이 참가자의 분담액 (기준 통화 정수). 모든 splits의 합은 baseAmount - poolCoveredAmount와 정확히 일치해야 합니다.',
    ),
  })
  .describe('분담 항목')

const createExpenseToolSchema = z.object({
  paidByUserId: z
    .string()
    .min(1)
    .describe('결제한 참가자 userId (get_trip participants 참조)'),
  category: z.string().min(1).describe('지출 카테고리 (예: FOOD, TRANSPORT, STAY)'),
  title: z.string().min(1).describe('지출 제목 (필수)'),
  originalAmount: moneySchema.describe('결제 당시 통화 금액 (정수). 기준 통화 금액이 아닙니다.'),
  originalCurrency: z
    .string()
    .length(3)
    .describe('결제 통화 코드 3글자 (예: KRW, USD, JPY). 소문자로 주어도 서버가 대문자로 정규화합니다.'),
  exchangeRate: z
    .number()
    .finite()
    .positive()
    .optional()
    .describe(
      '선택. 명시하면 그 환율이 우선 사용됩니다 (여행 기본 통화와 같은 경우는 예외로 1 적용). 생략하면 여행에 등록된 기본환율이 사용되고, 기본환율도 없으면 오류가 발생합니다.',
    ),
  poolCoveredAmount: moneySchema
    .optional()
    .describe('공금(풀)에서 충당한 금액 (기준 통화 정수, 기본 0). 여행 풀 잔액을 초과할 수 없습니다.'),
  spentAt: timestampSchema.describe('지출 일시 (ISO 8601, 예: 2026-12-20T12:00:00.000Z)'),
  splits: z
    .array(expenseSplitSchema)
    .min(1)
    .optional()
    .describe(
      '선택. 생략 시 참가자 전원에게 균등 분할됩니다. 지정 시 합계가 (baseAmount - poolCoveredAmount)와 정확히 일치해야 합니다. baseAmount는 서버가 originalAmount × 환율로 계산합니다.',
    ),
})

const updateExpenseToolSchema = createExpenseToolSchema.extend({
  id: idField,
  version: versionField,
})

const deleteExpenseToolSchema = z.object({
  id: idField,
  version: versionField,
  confirmDelete: confirmDeleteField,
})

const createPoolContributionToolSchema = z.object({
  originalAmount: createTripPoolContributionSchema.shape.originalAmount.describe(
    '납부한 원래 통화 금액 (정수)',
  ),
  originalCurrency: createTripPoolContributionSchema.shape.originalCurrency.describe(
    '납부 통화 코드 3글자 (예: KRW, USD)',
  ),
  baseAmount: createTripPoolContributionSchema.shape.baseAmount.describe(
    '기준 통화로 환산한 금액 (정수). 이 도구에서는 서버가 자동 환산하지 않으므로 직접 입력해야 합니다.',
  ),
  sourceFamilyId: createTripPoolContributionSchema.shape.sourceFamilyId
    .optional()
    .describe('출처 가족 ID 또는 null. 주면 여행의 host family와 일치해야 합니다.'),
})

export function registerExpenseTools(server: McpServer, tctx: McpToolContext): void {
  server.registerTool(
    'list_expenses',
    {
      description: 'API 키에 고정된 여행의 지출 목록(분담 내역 포함)을 조회합니다.',
      inputSchema: paginationSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset }) =>
      runTool(tctx, 'list_expenses', 'READ', async () => {
        const expenses = await listExpenses(tctx.env, tctx.actor)
        const page = paginate(expenses, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  server.registerTool(
    'list_pool_contributions',
    {
      description: 'API 키에 고정된 여행의 공금(풀) 납부 내역을 조회합니다.',
      inputSchema: paginationSchema,
      annotations: READ_ANNOTATIONS,
    },
    async ({ limit, offset }) =>
      runTool(tctx, 'list_pool_contributions', 'READ', async () => {
        const contributions = await listPoolContributions(tctx.env, tctx.actor)
        const page = paginate(contributions, limit, offset)
        return { value: page, summary: `count=${page.total}` }
      }),
  )

  server.registerTool(
    'get_settlement',
    {
      description:
        'API 키에 고정된 여행의 정산 결과를 조회합니다 (참가자별 순액, 송금 제안, 공금 잔액).',
      annotations: READ_ANNOTATIONS,
    },
    async () =>
      runTool(
        tctx,
        'get_settlement',
        'READ',
        async () => {
          const settlement = await getTripSettlement(tctx.env, tctx.actor)
          return {
            value: settlement,
            entityId: tctx.actor.tripId,
            summary: `transfers=${settlement.transfers.length}`,
          }
        },
        { entityType: 'settlement', entityId: tctx.actor.tripId },
      ),
  )

  if (tctx.apiKeyContext.scope !== 'WRITE') return
  server.registerTool(
    'create_expense',
    {
      description:
        '새 지출을 만듭니다. baseAmount는 서버가 계산합니다: 기본 통화면 환율 1, exchangeRate를 명시하면 그 값, 생략하면 여행 기본환율, 둘 다 없으면 오류입니다. splits를 생략하면 참가자 전원 균등 분할됩니다.',
      inputSchema: createExpenseToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_expense',
        'WRITE',
        async () => {
          const trip = await getTrip(tctx.env, tctx.actor)
          const amounts = resolveExpenseAmounts(args, trip)
          const input: CreateExpenseInput = {
            paidByUserId: args.paidByUserId,
            category: args.category,
            title: args.title,
            originalAmount: args.originalAmount,
            originalCurrency: amounts.originalCurrency,
            exchangeRate: amounts.exchangeRate,
            baseAmount: amounts.baseAmount,
            poolCoveredAmount: args.poolCoveredAmount ?? 0,
            spentAt: args.spentAt,
            splits: args.splits,
          }
          return { value: await createExpense(tctx.env, tctx.actor, input) }
        },
        { entityType: 'expense' },
      ),
  )

  server.registerTool(
    'update_expense',
    {
      description:
        '지출을 수정합니다. version 필수이며 모든 금액 필드를 다시 입력합니다. baseAmount와 exchangeRate는 create_expense와 같은 규칙으로 서버가 계산합니다. splits를 생략하면 참가자 전원 균등 분할됩니다.',
      inputSchema: updateExpenseToolSchema,
      annotations: UPDATE_ANNOTATIONS,
    },
    async ({ id, ...args }) =>
      runTool(
        tctx,
        'update_expense',
        'WRITE',
        async () => {
          const trip = await getTrip(tctx.env, tctx.actor)
          const amounts = resolveExpenseAmounts(args, trip)
          const input: UpdateExpenseInput = {
            version: args.version,
            paidByUserId: args.paidByUserId,
            category: args.category,
            title: args.title,
            originalAmount: args.originalAmount,
            originalCurrency: amounts.originalCurrency,
            exchangeRate: amounts.exchangeRate,
            baseAmount: amounts.baseAmount,
            poolCoveredAmount: args.poolCoveredAmount ?? 0,
            spentAt: args.spentAt,
            splits: args.splits,
          }
          return { value: await updateExpense(tctx.env, tctx.actor, id, input) }
        },
        { entityType: 'expense', entityId: id },
      ),
  )

  server.registerTool(
    'delete_expense',
    {
      description: '지출을 삭제합니다. version과 confirmDelete=true가 모두 필요합니다.',
      inputSchema: deleteExpenseToolSchema,
      annotations: DELETE_ANNOTATIONS,
    },
    async ({ id, version }) =>
      runTool(
        tctx,
        'delete_expense',
        'DELETE',
        async () => ({ value: await deleteExpense(tctx.env, tctx.actor, id, version) }),
        { entityType: 'expense', entityId: id },
      ),
  )

  server.registerTool(
    'create_pool_contribution',
    {
      description:
        '새 공금(풀) 납부를 만듭니다. 납부자는 키 발급자 본인으로 고정됩니다. baseAmount는 직접 입력해야 합니다.',
      inputSchema: createPoolContributionToolSchema,
      annotations: CREATE_ANNOTATIONS,
    },
    async (args) =>
      runTool(
        tctx,
        'create_pool_contribution',
        'WRITE',
        async () => ({ value: await createPoolContribution(tctx.env, tctx.actor, args) }),
        { entityType: 'pool_contribution' },
      ),
  )
}
