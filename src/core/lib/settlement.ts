export type Participant = { userId: string; familyId: string | null }
export type Split = { userId: string; shareAmount: number }
export type Transfer = { from: string; to: string; amount: number }

function amount(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative safe integer`)
}

function safe(value: number, label: string): number {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} exceeds the safe integer range`)
  return value
}

export function splitEvenly(total: number, userIds: string[]): Split[] {
  amount(total, 'total')
  if (!userIds.length || new Set(userIds).size !== userIds.length || userIds.some((id) => !id)) throw new Error('userIds must be non-empty and unique')
  const ids = [...userIds].sort()
  const base = Math.floor(total / ids.length)
  const remainder = total % ids.length
  return ids.map((userId, index) => ({ userId, shareAmount: base + (index < remainder ? 1 : 0) }))
}

export function computeSettlement(input: {
  participants: Participant[]
  contributions: { userId: string; baseAmount: number }[]
  expenses: { id: string; paidByUserId: string; baseAmount: number; poolCoveredAmount: number; splits: Split[] }[]
}): { net: Record<string, number>; transfers: Transfer[]; householdNet: Record<string, number>; poolBalance: number } {
  const { participants, contributions, expenses } = input
  const users = new Map<string, Participant>()
  for (const person of participants) {
    if (!person.userId || users.has(person.userId)) throw new Error('Participants must have unique userIds')
    users.set(person.userId, person)
  }
  const net: Record<string, number> = Object.fromEntries([...users.keys()].map((id) => [id, 0]))
  let poolBalance = 0
  for (const item of contributions) {
    amount(item.baseAmount, 'contribution')
    if (!Object.hasOwn(net, item.userId)) throw new Error('Contribution user is not a participant')
    poolBalance = safe(poolBalance + item.baseAmount, 'poolBalance')
  }
  for (const expense of expenses) {
    amount(expense.baseAmount, 'baseAmount')
    amount(expense.poolCoveredAmount, 'poolCoveredAmount')
    if (expense.poolCoveredAmount > expense.baseAmount || !Object.hasOwn(net, expense.paidByUserId)) throw new Error('Invalid expense')
    const personal = expense.baseAmount - expense.poolCoveredAmount
    const splitUsers = new Set<string>()
    let totalShares = 0
    for (const split of expense.splits) {
      amount(split.shareAmount, 'shareAmount')
      if (!Object.hasOwn(net, split.userId) || splitUsers.has(split.userId)) throw new Error('Invalid or duplicate split user')
      splitUsers.add(split.userId)
      totalShares = safe(totalShares + split.shareAmount, 'totalShares')
      net[split.userId] = safe(net[split.userId]! - split.shareAmount, 'net')
    }
    if (totalShares !== personal) throw new Error('Split total must equal the personal expense amount')
    net[expense.paidByUserId] = safe(net[expense.paidByUserId]! + personal, 'net')
    poolBalance = safe(poolBalance - expense.poolCoveredAmount, 'poolBalance')
    if (poolBalance < 0) throw new Error('Pool spending cannot exceed contributions')
  }
  const householdTotals = new Map<string, number>()
  for (const [id, value] of Object.entries(net)) {
    const key = users.get(id)!.familyId ?? 'none'
    householdTotals.set(key, safe((householdTotals.get(key) ?? 0) + value, 'householdNet'))
  }
  const householdNet = Object.fromEntries(householdTotals)
  const debtors = Object.entries(net).filter(([, v]) => v < 0).map(([id, v]) => ({ id, value: -v })).sort((x, y) => y.value - x.value || x.id.localeCompare(y.id))
  const creditors = Object.entries(net).filter(([, v]) => v > 0).map(([id, v]) => ({ id, value: v })).sort((x, y) => y.value - x.value || x.id.localeCompare(y.id))
  const transfers: Transfer[] = []
  let d = 0, c = 0
  while (d < debtors.length && c < creditors.length) {
    const paid = Math.min(debtors[d]!.value, creditors[c]!.value)
    transfers.push({ from: debtors[d]!.id, to: creditors[c]!.id, amount: paid })
    debtors[d]!.value -= paid; creditors[c]!.value -= paid
    if (!debtors[d]!.value) d++
    if (!creditors[c]!.value) c++
  }
  return { net, transfers, householdNet, poolBalance }
}
