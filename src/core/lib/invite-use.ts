export type InviteUseState = { usedCount: number; maxUses: number | null }

export function canConsumeInvite({ usedCount, maxUses }: InviteUseState): boolean {
  if (!Number.isSafeInteger(usedCount) || usedCount < 0) throw new Error('usedCount must be a non-negative safe integer')
  if (maxUses !== null && (!Number.isSafeInteger(maxUses) || maxUses <= 0)) throw new Error('maxUses must be a positive safe integer or null')
  return maxUses === null || usedCount < maxUses
}

// The eventual D1 update must be atomic:
// UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND revoked_at IS NULL
// AND (max_uses IS NULL OR used_count < max_uses).
