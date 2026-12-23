import { Hono } from 'hono'
import { z } from 'zod'
import type { AppEnv } from '../../db/client'
import { expenseWriter, tripAccess } from '../../middleware/trip-access'
import {
  createExpense,
  createPoolContribution,
  deleteExpense,
  deletePoolContribution,
  getTripSettlement,
  listExpenses,
  listPoolContributions,
  updateExpense,
  updatePoolContribution,
} from '../../services/trips'
import { validateJson } from '../common'
import { mapTripError, parseDeleteVersion, tripActor } from './helpers'

const money = z.number().int().nonnegative().safe()

const poolSchema = z.object({
  originalAmount: money,
  originalCurrency: z.string().length(3),
  baseAmount: money,
  sourceFamilyId: z.string().nullable().optional(),
})

const updatePoolSchema = z.object({
  version: z.number().int().positive(),
  originalAmount: money.optional(),
  originalCurrency: z.string().length(3).optional(),
  baseAmount: money.optional(),
  sourceFamilyId: z.string().nullable().optional(),
})

const expenseBaseSchema = z.object({
  paidByUserId: z.string().min(1),
  category: z.string().min(1),
  title: z.string().min(1),
  originalAmount: money,
  originalCurrency: z.string().length(3),
  exchangeRate: z.number().finite().positive(),
  baseAmount: money,
  poolCoveredAmount: money.default(0),
  spentAt: z.string().datetime(),
  splits: z.array(z.object({ userId: z.string().min(1), shareAmount: money })).min(1).optional(),
})

const refineExpense = (
  v: { poolCoveredAmount: number; baseAmount: number; splits?: { shareAmount: number }[] },
  ctx: z.RefinementCtx,
) => {
  if (v.poolCoveredAmount > v.baseAmount) {
    ctx.addIssue({ code: 'custom', path: ['poolCoveredAmount'], message: 'Cannot exceed total' })
  }
  if (v.splits && v.splits.reduce((s, x) => s + x.shareAmount, 0) !== v.baseAmount - v.poolCoveredAmount) {
    ctx.addIssue({ code: 'custom', path: ['splits'], message: 'Split total mismatch' })
  }
}

const expenseSchema = expenseBaseSchema.superRefine(refineExpense)
const updateExpenseSchema = expenseBaseSchema
  .extend({ version: z.number().int().positive() })
  .superRefine(refineExpense)

const routes = new Hono<AppEnv>()
  .get('/trips/:tripId/pool', tripAccess('view'), async (c) => {
    try {
      return c.json({ contributions: await listPoolContributions(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/trips/:tripId/pool', tripAccess('edit'), expenseWriter, validateJson(poolSchema), async (c) => {
    try {
      const contribution = await createPoolContribution(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ contribution }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/trips/:tripId/pool/:id', tripAccess('edit'), expenseWriter, validateJson(updatePoolSchema), async (c) => {
    try {
      const contribution = await updatePoolContribution(
        c.env,
        tripActor(c),
        c.req.param('id')!,
        c.req.valid('json'),
      )
      return c.json({ contribution })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/trips/:tripId/pool/:id', tripAccess('edit'), expenseWriter, async (c) => {
    const parsed = await parseDeleteVersion(c, true)
    if (!parsed.ok) return parsed.response
    try {
      return c.json(
        await deletePoolContribution(c.env, tripActor(c), c.req.param('id')!, parsed.version!),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .get('/trips/:tripId/expenses', tripAccess('view'), async (c) => {
    try {
      return c.json({ expenses: await listExpenses(c.env, tripActor(c)) })
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .post('/trips/:tripId/expenses', tripAccess('edit'), expenseWriter, validateJson(expenseSchema), async (c) => {
    try {
      const expense = await createExpense(c.env, tripActor(c), c.req.valid('json'))
      return c.json({ expense }, 201)
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .patch('/trips/:tripId/expenses/:expenseId', tripAccess('edit'), expenseWriter, validateJson(updateExpenseSchema), async (c) => {
    try {
      return c.json(
        await updateExpense(c.env, tripActor(c), c.req.param('expenseId')!, c.req.valid('json')),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .delete('/trips/:tripId/expenses/:expenseId', tripAccess('edit'), expenseWriter, validateJson(z.object({ version: z.number().int().positive() })), async (c) => {
    try {
      return c.json(
        await deleteExpense(
          c.env,
          tripActor(c),
          c.req.param('expenseId')!,
          c.req.valid('json').version,
        ),
      )
    } catch (error) {
      return mapTripError(c, error)
    }
  })
  .get('/trips/:tripId/settlement', tripAccess('view'), async (c) => {
    try {
      return c.json(await getTripSettlement(c.env, tripActor(c)))
    } catch (error) {
      return mapTripError(c, error)
    }
  })

export const expenseRoutes = routes
