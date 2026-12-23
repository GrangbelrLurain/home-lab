import { z } from 'zod'
import { idSchema, moneySchema, timestampSchema } from './common'

export const tripPoolContributionSchema = z.object({
  id: idSchema, tripId: idSchema, userId: idSchema, sourceFamilyId: idSchema.nullable(),
  originalAmount: moneySchema, originalCurrency: z.string().length(3), baseAmount: moneySchema,
  version: z.number().int().positive(),
})
export const createTripPoolContributionSchema = tripPoolContributionSchema.omit({ id: true, version: true })
export const tripExpenseSplitSchema = z.object({ id: idSchema, expenseId: idSchema, userId: idSchema, shareAmount: moneySchema, version: z.number().int().positive() })
const tripExpenseFields = z.object({
  id: idSchema, tripId: idSchema, paidByUserId: idSchema, category: z.string().min(1), title: z.string().min(1),
  originalAmount: moneySchema, originalCurrency: z.string().length(3), exchangeRate: z.number().positive(),
  baseAmount: moneySchema, poolCoveredAmount: moneySchema, spentAt: timestampSchema,
  splits: z.array(tripExpenseSplitSchema.omit({ id: true, expenseId: true, version: true })), version: z.number().int().positive(),
})
type ExpenseAmounts = { baseAmount?: number; poolCoveredAmount?: number; splits?: { shareAmount: number; userId: string }[] }
const validateExpense = (expense: ExpenseAmounts, ctx: z.RefinementCtx) => {
  if (expense.poolCoveredAmount !== undefined && expense.baseAmount !== undefined && expense.poolCoveredAmount > expense.baseAmount) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['poolCoveredAmount'], message: 'Cannot exceed baseAmount' })
  }
  if (expense.splits && expense.baseAmount !== undefined && expense.poolCoveredAmount !== undefined) {
    const splitTotal = expense.splits.reduce((sum, split) => sum + split.shareAmount, 0)
    if (!Number.isSafeInteger(splitTotal) || splitTotal !== expense.baseAmount - expense.poolCoveredAmount) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['splits'], message: 'Split amounts must equal personal expense amount' })
    }
  }
}
export const tripExpenseSchema = tripExpenseFields.superRefine(validateExpense)
export const createTripExpenseSchema = tripExpenseFields.omit({ id: true, version: true }).superRefine(validateExpense)
export const updateTripExpenseSchema = tripExpenseFields.omit({ id: true, version: true }).partial().extend({ version: z.number().int().positive() }).superRefine(validateExpense)
