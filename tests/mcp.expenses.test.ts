import { describe, expect, it } from 'vitest'
import { resolveExpenseAmounts } from '../src/server/mcp/tools/expenses'
import { TripServiceError } from '../src/server/services/trips/shared'

const trip = { baseCurrency: 'KRW', defaultExchangeRates: { USD: 1300, JPY: 9 } }

describe('MCP expense currency conversion', () => {
  it('uses rate 1 when the expense currency equals the trip base currency', () => {
    expect(resolveExpenseAmounts({ originalAmount: 4000, originalCurrency: 'KRW' }, trip)).toEqual({
      originalCurrency: 'KRW',
      exchangeRate: 1,
      baseAmount: 4000,
    })
    // Same-currency rate stays 1 even if an explicit rate is supplied.
    expect(
      resolveExpenseAmounts({ originalAmount: 4000, originalCurrency: 'KRW', exchangeRate: 2 }, trip),
    ).toEqual({ originalCurrency: 'KRW', exchangeRate: 1, baseAmount: 4000 })
  })

  it('uses the trip default exchange rate when the agent supplies none', () => {
    expect(resolveExpenseAmounts({ originalAmount: 10, originalCurrency: 'USD' }, trip)).toEqual({
      originalCurrency: 'USD',
      exchangeRate: 1300,
      baseAmount: 13000,
    })
  })

  it('prefers an explicit exchangeRate over the trip default rate', () => {
    expect(
      resolveExpenseAmounts({ originalAmount: 10, originalCurrency: 'USD', exchangeRate: 1350 }, trip),
    ).toEqual({ originalCurrency: 'USD', exchangeRate: 1350, baseAmount: 13500 })
  })

  it('normalizes lowercase currency codes before lookup', () => {
    expect(resolveExpenseAmounts({ originalAmount: 2, originalCurrency: 'usd' }, trip)).toEqual({
      originalCurrency: 'USD',
      exchangeRate: 1300,
      baseAmount: 2600,
    })
  })

  it('uses an explicit exchangeRate when there is no default rate', () => {
    expect(
      resolveExpenseAmounts({ originalAmount: 10, originalCurrency: 'EUR', exchangeRate: 1400 }, trip),
    ).toEqual({ originalCurrency: 'EUR', exchangeRate: 1400, baseAmount: 14000 })
  })

  it('rounds the base amount like the existing app (Math.round)', () => {
    expect(
      resolveExpenseAmounts({ originalAmount: 1, originalCurrency: 'EUR', exchangeRate: 2.5 }, trip)
        .baseAmount,
    ).toBe(3)
    expect(
      resolveExpenseAmounts({ originalAmount: 100, originalCurrency: 'JPY' }, trip).baseAmount,
    ).toBe(900)
  })

  it('throws a clear validation error demanding exchangeRate when no rate exists', () => {
    let caught: unknown
    try {
      resolveExpenseAmounts({ originalAmount: 10, originalCurrency: 'EUR' }, trip)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(TripServiceError)
    expect(caught).toMatchObject({ code: 'VALIDATION' })
    expect((caught as Error).message).toContain('exchangeRate')
    expect((caught as Error).message).toContain('EUR')
  })
})
