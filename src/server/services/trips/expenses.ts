import { and, eq, inArray } from 'drizzle-orm'
import { computeSettlement, splitEvenly } from '../../../core/lib/settlement'
import { db, type Env } from '../../db/client'
import {
  families,
  familyMembers,
  tripExpenses,
  tripExpenseSplits,
  tripParticipants,
  tripPoolContributions,
  trips,
} from '../../db/schema'
import {
  assertPositiveVersion,
  quietExpenseUpdate,
  requireTripPermission,
  TripServiceError,
  uuid,
  type TripActor,
} from './shared'

export interface ExpenseSplitInput {
  userId: string
  shareAmount: number
}

export interface CreatePoolContributionInput {
  originalAmount: number
  originalCurrency: string
  baseAmount: number
  sourceFamilyId?: string | null
}

export interface UpdatePoolContributionInput {
  version: number
  originalAmount?: number
  originalCurrency?: string
  baseAmount?: number
  sourceFamilyId?: string | null
}

export interface CreateExpenseInput {
  paidByUserId: string
  category: string
  title: string
  originalAmount: number
  originalCurrency: string
  exchangeRate: number
  baseAmount: number
  poolCoveredAmount?: number
  spentAt: string
  splits?: ExpenseSplitInput[]
}

export interface UpdateExpenseInput {
  version: number
  paidByUserId: string
  category: string
  title: string
  originalAmount: number
  originalCurrency: string
  exchangeRate: number
  baseAmount: number
  poolCoveredAmount?: number
  spentAt: string
  splits?: ExpenseSplitInput[]
}

function assertNonNegativeSafeInt(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new TripServiceError('VALIDATION', `${label} must be a non-negative integer`)
  }
}

function validateExpenseAmounts(input: {
  originalAmount: number
  originalCurrency: string
  exchangeRate: number
  baseAmount: number
  poolCoveredAmount: number
  splits?: ExpenseSplitInput[]
}): void {
  assertNonNegativeSafeInt(input.originalAmount, 'originalAmount')
  assertNonNegativeSafeInt(input.baseAmount, 'baseAmount')
  assertNonNegativeSafeInt(input.poolCoveredAmount, 'poolCoveredAmount')
  if (input.originalCurrency.length !== 3) {
    throw new TripServiceError('VALIDATION', 'originalCurrency must be 3 characters')
  }
  if (!Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0) {
    throw new TripServiceError('VALIDATION', 'exchangeRate must be positive')
  }
  if (input.poolCoveredAmount > input.baseAmount) {
    throw new TripServiceError('VALIDATION', 'Cannot exceed total')
  }
  if (input.splits) {
    if (input.splits.length === 0) {
      throw new TripServiceError('VALIDATION', 'At least one split is required')
    }
    for (const split of input.splits) {
      assertNonNegativeSafeInt(split.shareAmount, 'shareAmount')
    }
    const splitSum = input.splits.reduce((sum, x) => sum + x.shareAmount, 0)
    if (splitSum !== input.baseAmount - input.poolCoveredAmount) {
      throw new TripServiceError('VALIDATION', 'Split total mismatch')
    }
  }
}

async function resolveSplits(
  env: Env,
  tripId: string,
  baseAmount: number,
  poolAmount: number,
  supplied: ExpenseSplitInput[] | undefined,
): Promise<ExpenseSplitInput[]> {
  if (supplied) return supplied
  const members = await db(env)
    .select({ userId: tripParticipants.userId })
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, tripId))
  return splitEvenly(
    baseAmount - poolAmount,
    members.map((p) => p.userId),
  )
}

async function validateExpenseMembers(
  env: Env,
  tripId: string,
  paidByUserId: string,
  splits: ExpenseSplitInput[],
): Promise<boolean> {
  const members = await db(env)
    .select({ userId: tripParticipants.userId })
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, tripId))
  const ids = new Set(members.map((x) => x.userId))
  return ids.has(paidByUserId) && splits.every((x) => ids.has(x.userId))
}

async function poolCanCover(
  env: Env,
  tripId: string,
  amount: number,
  excludeExpenseId?: string,
): Promise<boolean> {
  const contributed =
    (await env.DB.prepare(
      'SELECT COALESCE(SUM(base_amount),0) total FROM trip_pool_contributions WHERE trip_id=?',
    )
      .bind(tripId)
      .first<number>('total')) ?? 0
  const spent =
    (await env.DB.prepare(
      `SELECT COALESCE(SUM(pool_covered_amount),0) total FROM trip_expenses WHERE trip_id=? ${excludeExpenseId ? 'AND id<>?' : ''}`,
    )
      .bind(...(excludeExpenseId ? [tripId, excludeExpenseId] : [tripId]))
      .first<number>('total')) ?? 0
  return contributed - spent >= amount
}

async function validatePoolSourceFamily(
  env: Env,
  tripId: string,
  contributorUserId: string,
  sourceFamilyId: string,
): Promise<void> {
  const database = db(env)
  const [trip] = await database.select().from(trips).where(eq(trips.id, tripId)).limit(1)
  if (!trip) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  if (sourceFamilyId !== trip.hostFamilyId) {
    throw new TripServiceError(
      'VALIDATION',
      'Contribution source family must match the trip family',
      { responseCode: 'INVALID_SOURCE_FAMILY', status: 400 },
    )
  }
  const [membership] = await database
    .select()
    .from(familyMembers)
    .where(and(eq(familyMembers.familyId, sourceFamilyId), eq(familyMembers.userId, contributorUserId)))
    .limit(1)
  if (!membership) {
    throw new TripServiceError('VALIDATION', 'Contributor must belong to the source family', {
      responseCode: 'INVALID_SOURCE_FAMILY',
      status: 400,
    })
  }
}

export async function listPoolContributions(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  return db(env)
    .select()
    .from(tripPoolContributions)
    .where(eq(tripPoolContributions.tripId, actor.tripId))
}

export async function createPoolContribution(
  env: Env,
  actor: TripActor,
  input: CreatePoolContributionInput,
) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  assertNonNegativeSafeInt(input.originalAmount, 'originalAmount')
  assertNonNegativeSafeInt(input.baseAmount, 'baseAmount')
  if (input.originalCurrency.length !== 3) {
    throw new TripServiceError('VALIDATION', 'originalCurrency must be 3 characters')
  }

  const database = db(env)
  const [trip] = await database.select().from(trips).where(eq(trips.id, actor.tripId)).limit(1)
  if (!trip) {
    throw new TripServiceError('NOT_FOUND', 'Trip not found')
  }
  if (input.sourceFamilyId) {
    await validatePoolSourceFamily(env, actor.tripId, actor.actorUserId, input.sourceFamilyId)
  }

  const row = {
    id: uuid(),
    tripId: actor.tripId,
    userId: actor.actorUserId,
    sourceFamilyId: input.sourceFamilyId ?? null,
    originalAmount: input.originalAmount,
    originalCurrency: input.originalCurrency,
    baseAmount: input.baseAmount,
    version: 1,
  }
  await database.insert(tripPoolContributions).values(row)
  return row
}

export async function updatePoolContribution(
  env: Env,
  actor: TripActor,
  contributionId: string,
  input: UpdatePoolContributionInput,
) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  assertPositiveVersion(input.version)
  if (input.originalAmount !== undefined) {
    assertNonNegativeSafeInt(input.originalAmount, 'originalAmount')
  }
  if (input.baseAmount !== undefined) {
    assertNonNegativeSafeInt(input.baseAmount, 'baseAmount')
  }
  if (input.originalCurrency !== undefined && input.originalCurrency.length !== 3) {
    throw new TripServiceError('VALIDATION', 'originalCurrency must be 3 characters')
  }

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripPoolContributions)
    .where(and(eq(tripPoolContributions.id, contributionId), eq(tripPoolContributions.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Pool contribution not found')
  }
  if (row.version !== input.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Pool contribution changed')
  }

  if (input.sourceFamilyId) {
    await validatePoolSourceFamily(env, actor.tripId, row.userId, input.sourceFamilyId)
  }

  const nextOriginalAmount = input.originalAmount ?? row.originalAmount
  const nextOriginalCurrency = input.originalCurrency ?? row.originalCurrency
  const nextBaseAmount = input.baseAmount ?? row.baseAmount
  const nextSourceFamilyId =
    input.sourceFamilyId === undefined ? row.sourceFamilyId : input.sourceFamilyId

  const stmt = env.DB.prepare(
    'UPDATE trip_pool_contributions SET original_amount=?, original_currency=?, base_amount=?, source_family_id=?, version=version+1 WHERE id=? AND trip_id=? AND version=? AND (SELECT COALESCE(SUM(base_amount),0) FROM trip_pool_contributions WHERE trip_id=? AND id<>?) + ? >= (SELECT COALESCE(SUM(pool_covered_amount),0) FROM trip_expenses WHERE trip_id=?)',
  ).bind(
    nextOriginalAmount,
    nextOriginalCurrency,
    nextBaseAmount,
    nextSourceFamilyId,
    contributionId,
    actor.tripId,
    input.version,
    actor.tripId,
    contributionId,
    nextBaseAmount,
    actor.tripId,
  )

  const results = await env.DB.batch([stmt])
  if (!(results[0] as D1Result).meta?.changes) {
    const [current] = await database
      .select({ version: tripPoolContributions.version })
      .from(tripPoolContributions)
      .where(and(eq(tripPoolContributions.id, contributionId), eq(tripPoolContributions.tripId, actor.tripId)))
      .limit(1)
    if (!current) {
      throw new TripServiceError('NOT_FOUND', 'Pool contribution not found')
    }
    if (current.version !== input.version) {
      throw new TripServiceError('VERSION_CONFLICT', 'Pool contribution changed')
    }
    throw new TripServiceError(
      'VALIDATION',
      'Pool contributions cannot be less than pool-covered expenses',
      { responseCode: 'POOL_OVERSPENT', status: 409 },
    )
  }

  return {
    ...row,
    originalAmount: nextOriginalAmount,
    originalCurrency: nextOriginalCurrency,
    baseAmount: nextBaseAmount,
    sourceFamilyId: nextSourceFamilyId,
    version: input.version + 1,
  }
}

export async function deletePoolContribution(
  env: Env,
  actor: TripActor,
  contributionId: string,
  version: number,
) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  assertPositiveVersion(version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripPoolContributions)
    .where(and(eq(tripPoolContributions.id, contributionId), eq(tripPoolContributions.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Pool contribution not found')
  }
  if (row.version !== version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Pool contribution changed')
  }

  const stmt = env.DB.prepare(
    'DELETE FROM trip_pool_contributions WHERE id=? AND trip_id=? AND version=? AND (SELECT COALESCE(SUM(base_amount),0) FROM trip_pool_contributions WHERE trip_id=? AND id<>?) >= (SELECT COALESCE(SUM(pool_covered_amount),0) FROM trip_expenses WHERE trip_id=?)',
  ).bind(contributionId, actor.tripId, version, actor.tripId, contributionId, actor.tripId)

  const results = await env.DB.batch([stmt])
  if (!(results[0] as D1Result).meta?.changes) {
    const [current] = await database
      .select({ version: tripPoolContributions.version })
      .from(tripPoolContributions)
      .where(and(eq(tripPoolContributions.id, contributionId), eq(tripPoolContributions.tripId, actor.tripId)))
      .limit(1)
    if (!current) {
      throw new TripServiceError('NOT_FOUND', 'Pool contribution not found')
    }
    if (current.version !== version) {
      throw new TripServiceError('VERSION_CONFLICT', 'Pool contribution changed')
    }
    throw new TripServiceError(
      'VALIDATION',
      'Pool contributions cannot be less than pool-covered expenses',
      { responseCode: 'POOL_OVERSPENT', status: 409 },
    )
  }

  return { ok: true as const }
}

const SPLIT_LOOKUP_CHUNK = 500

/**
 * Fetches splits for many expenses in chunked IN queries (one query per
 * chunk instead of one per expense), grouped by expenseId.
 */
async function fetchSplitsByExpenseId(database: ReturnType<typeof db>, expenseIds: string[]) {
  const byExpense = new Map<string, Array<typeof tripExpenseSplits.$inferSelect>>()
  for (let i = 0; i < expenseIds.length; i += SPLIT_LOOKUP_CHUNK) {
    const chunk = expenseIds.slice(i, i + SPLIT_LOOKUP_CHUNK)
    const rows = await database
      .select()
      .from(tripExpenseSplits)
      .where(inArray(tripExpenseSplits.expenseId, chunk))
    for (const row of rows) {
      const group = byExpense.get(row.expenseId) ?? []
      group.push(row)
      byExpense.set(row.expenseId, group)
    }
  }
  return byExpense
}

export async function listExpenses(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  const database = db(env)
  const rows = await database
    .select()
    .from(tripExpenses)
    .where(eq(tripExpenses.tripId, actor.tripId))
  const splitsByExpense = await fetchSplitsByExpenseId(
    database,
    rows.map((row) => row.id),
  )
  return rows.map((row) => ({ ...row, splits: splitsByExpense.get(row.id) ?? [] }))
}

export async function createExpense(env: Env, actor: TripActor, input: CreateExpenseInput) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  const poolCoveredAmount = input.poolCoveredAmount ?? 0
  validateExpenseAmounts({
    originalAmount: input.originalAmount,
    originalCurrency: input.originalCurrency,
    exchangeRate: input.exchangeRate,
    baseAmount: input.baseAmount,
    poolCoveredAmount,
    splits: input.splits,
  })

  const splits = await resolveSplits(
    env,
    actor.tripId,
    input.baseAmount,
    poolCoveredAmount,
    input.splits,
  )
  const row = {
    id: uuid(),
    tripId: actor.tripId,
    paidByUserId: input.paidByUserId,
    category: input.category,
    title: input.title,
    originalAmount: input.originalAmount,
    originalCurrency: input.originalCurrency,
    exchangeRate: input.exchangeRate,
    baseAmount: input.baseAmount,
    poolCoveredAmount,
    spentAt: input.spentAt,
    version: 1,
  }

  if (!(await validateExpenseMembers(env, actor.tripId, input.paidByUserId, splits))) {
    throw new TripServiceError('VALIDATION', 'Expense users must be trip participants', {
      responseCode: 'INVALID_SPLIT_USER',
      status: 400,
    })
  }
  if (!(await poolCanCover(env, actor.tripId, poolCoveredAmount))) {
    throw new TripServiceError('VALIDATION', 'Pool does not have enough funds', {
      responseCode: 'POOL_OVERSPENT',
      status: 400,
    })
  }

  const insert = env.DB.prepare(
    'INSERT INTO trip_expenses(id,trip_id,paid_by_user_id,category,title,original_amount,original_currency,exchange_rate,base_amount,pool_covered_amount,spent_at,version) SELECT ?,?,?,?,?,?,?,?,?,?,?,1 WHERE ? <= (SELECT COALESCE(SUM(base_amount),0) FROM trip_pool_contributions WHERE trip_id=?) - (SELECT COALESCE(SUM(pool_covered_amount),0) FROM trip_expenses WHERE trip_id=?)',
  ).bind(
    row.id,
    actor.tripId,
    row.paidByUserId,
    row.category,
    row.title,
    row.originalAmount,
    row.originalCurrency,
    row.exchangeRate,
    row.baseAmount,
    row.poolCoveredAmount,
    row.spentAt,
    row.poolCoveredAmount,
    actor.tripId,
    actor.tripId,
  )
  const statements = [
    insert,
    ...splits.map((s) =>
      env.DB.prepare(
        'INSERT INTO trip_expense_splits(id,expense_id,user_id,share_amount,version) SELECT ?,?,?,?,1 WHERE EXISTS (SELECT 1 FROM trip_expenses WHERE id=?)',
      ).bind(uuid(), row.id, s.userId, s.shareAmount, row.id),
    ),
  ]

  try {
    const results = await env.DB.batch(statements as D1PreparedStatement[])
    if (!(results[0] as D1Result).meta?.changes) {
      throw new TripServiceError('VALIDATION', 'Pool does not have enough funds', {
        responseCode: 'POOL_OVERSPENT',
        status: 400,
      })
    }
  } catch (err) {
    if (err instanceof TripServiceError) throw err
    throw new TripServiceError('VALIDATION', 'Expense could not be saved', {
      responseCode: 'INVALID_EXPENSE',
      status: 400,
    })
  }

  await quietExpenseUpdate(env, actor.tripId, actor.actorUserId, row.title)
  return { ...row, splits }
}

export async function updateExpense(
  env: Env,
  actor: TripActor,
  expenseId: string,
  input: UpdateExpenseInput,
) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  assertPositiveVersion(input.version)
  const poolCoveredAmount = input.poolCoveredAmount ?? 0
  validateExpenseAmounts({
    originalAmount: input.originalAmount,
    originalCurrency: input.originalCurrency,
    exchangeRate: input.exchangeRate,
    baseAmount: input.baseAmount,
    poolCoveredAmount,
    splits: input.splits,
  })

  const database = db(env)
  const splits = await resolveSplits(
    env,
    actor.tripId,
    input.baseAmount,
    poolCoveredAmount,
    input.splits,
  )
  const [row] = await database
    .select()
    .from(tripExpenses)
    .where(and(eq(tripExpenses.id, expenseId), eq(tripExpenses.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Expense not found')
  }
  if (input.version !== row.version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Expense changed')
  }
  if (!(await validateExpenseMembers(env, actor.tripId, input.paidByUserId, splits))) {
    throw new TripServiceError('VALIDATION', 'Expense users must be trip participants', {
      responseCode: 'INVALID_SPLIT_USER',
      status: 400,
    })
  }
  if (!(await poolCanCover(env, actor.tripId, poolCoveredAmount, expenseId))) {
    throw new TripServiceError('VALIDATION', 'Pool does not have enough funds', {
      responseCode: 'POOL_OVERSPENT',
      status: 400,
    })
  }

  const update = env.DB.prepare(
    'UPDATE trip_expenses SET paid_by_user_id=?,category=?,title=?,original_amount=?,original_currency=?,exchange_rate=?,base_amount=?,pool_covered_amount=?,spent_at=?,version=version+1 WHERE id=? AND trip_id=? AND version=? AND ? <= (SELECT COALESCE(SUM(base_amount),0) FROM trip_pool_contributions WHERE trip_id=?) - (SELECT COALESCE(SUM(pool_covered_amount),0) FROM trip_expenses WHERE trip_id=? AND id<>?)',
  ).bind(
    input.paidByUserId,
    input.category,
    input.title,
    input.originalAmount,
    input.originalCurrency,
    input.exchangeRate,
    input.baseAmount,
    poolCoveredAmount,
    input.spentAt,
    expenseId,
    actor.tripId,
    input.version,
    poolCoveredAmount,
    actor.tripId,
    actor.tripId,
    expenseId,
  )
  const statements = [
    update,
    env.DB.prepare('DELETE FROM trip_expense_splits WHERE expense_id=? AND changes()=1').bind(
      expenseId,
    ),
    ...splits.map((s) =>
      env.DB.prepare(
        'INSERT INTO trip_expense_splits(id,expense_id,user_id,share_amount,version) SELECT ?,?,?,?,1 WHERE changes()>0',
      ).bind(uuid(), expenseId, s.userId, s.shareAmount),
    ),
  ]

  try {
    const results = await env.DB.batch(statements as D1PreparedStatement[])
    if (!(results[0] as D1Result).meta?.changes) {
      const [current] = await database
        .select({ version: tripExpenses.version })
        .from(tripExpenses)
        .where(eq(tripExpenses.id, expenseId))
        .limit(1)
      if (!current || current.version !== input.version) {
        throw new TripServiceError('VERSION_CONFLICT', 'Expense changed')
      }
      throw new TripServiceError('VALIDATION', 'Pool does not have enough funds', {
        responseCode: 'POOL_OVERSPENT',
        status: 400,
      })
    }
  } catch (err) {
    if (err instanceof TripServiceError) throw err
    throw new TripServiceError('VALIDATION', 'Expense could not be updated', {
      responseCode: 'INVALID_EXPENSE',
      status: 400,
    })
  }

  await quietExpenseUpdate(env, actor.tripId, actor.actorUserId, input.title)
  return { ok: true as const, version: input.version + 1 }
}

export async function deleteExpense(
  env: Env,
  actor: TripActor,
  expenseId: string,
  version: number,
) {
  requireTripPermission(actor, 'edit', {
    forbidGuest: true,
    guestMessage: 'Guests cannot edit expenses',
  })
  assertPositiveVersion(version)

  const database = db(env)
  const [row] = await database
    .select()
    .from(tripExpenses)
    .where(and(eq(tripExpenses.id, expenseId), eq(tripExpenses.tripId, actor.tripId)))
    .limit(1)
  if (!row) {
    throw new TripServiceError('NOT_FOUND', 'Expense not found')
  }
  if (row.version !== version) {
    throw new TripServiceError('VERSION_CONFLICT', 'Expense changed')
  }

  const deleted = await database
    .delete(tripExpenses)
    .where(and(eq(tripExpenses.id, expenseId), eq(tripExpenses.version, version)))
    .returning()
  if (!deleted.length) {
    throw new TripServiceError('VERSION_CONFLICT', 'Expense changed')
  }

  await quietExpenseUpdate(env, row.tripId, actor.actorUserId, row.title)
  return { ok: true as const }
}

export async function getTripSettlement(env: Env, actor: TripActor) {
  requireTripPermission(actor, 'view')
  const database = db(env)
  const people = await database
    .select()
    .from(tripParticipants)
    .innerJoin(families, eq(tripParticipants.sourceFamilyId, families.id))
    .where(eq(tripParticipants.tripId, actor.tripId))
  const participantsRaw = await database
    .select()
    .from(tripParticipants)
    .where(eq(tripParticipants.tripId, actor.tripId))
  const participants = participantsRaw.map((p) => ({
    userId: p.userId,
    familyId:
      people.find((x) => x.trip_participants.userId === p.userId)?.trip_participants
        .sourceFamilyId ?? null,
  }))
  const contributions = await database
    .select()
    .from(tripPoolContributions)
    .where(eq(tripPoolContributions.tripId, actor.tripId))
  const rows = await database
    .select()
    .from(tripExpenses)
    .where(eq(tripExpenses.tripId, actor.tripId))
  const splitsByExpense = await fetchSplitsByExpenseId(
    database,
    rows.map((r) => r.id),
  )
  const expenses = rows.map((r) => ({
    ...r,
    splits: (splitsByExpense.get(r.id) ?? []).map((s) => ({
      userId: s.userId,
      shareAmount: s.shareAmount,
    })),
  }))

  try {
    const result = computeSettlement({
      participants,
      contributions: contributions.map((x) => ({ userId: x.userId, baseAmount: x.baseAmount })),
      expenses: expenses.map((x) => ({
        id: x.id,
        paidByUserId: x.paidByUserId,
        baseAmount: x.baseAmount,
        poolCoveredAmount: x.poolCoveredAmount,
        splits: x.splits,
      })),
    })
    const summaryText = `정산 요약\n${Object.entries(result.net)
      .map(([id, n]) => `${id}: ${n.toLocaleString()}원`)
      .join('\n')}\n공금 잔액: ${result.poolBalance.toLocaleString()}원\n${result.transfers
      .map((t) => `${t.from} → ${t.to}: ${t.amount.toLocaleString()}원`)
      .join('\n')}`
    return { ...result, summaryText }
  } catch {
    throw new TripServiceError('VALIDATION', 'Settlement data is inconsistent', {
      responseCode: 'SETTLEMENT_INVALID',
      status: 400,
    })
  }
}
