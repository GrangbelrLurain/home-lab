export type FamilyRole = 'OWNER' | 'MEMBER' | 'VIEWER' | null
export type FamilyAction = 'view' | 'edit' | 'manage_members' | 'manage_settings' | 'manage_storage' | 'transfer_owner'
export type TripRole = 'ORGANIZER' | 'MEMBER' | 'GUEST' | null
export type TripAction = 'view' | 'edit' | 'manage_participants' | 'invite_guest'

export function canFamily(role: FamilyRole, action: FamilyAction): boolean {
  if (role === 'OWNER') return true
  if (role === 'MEMBER') return action === 'view' || action === 'edit'
  return role === 'VIEWER' && action === 'view'
}
export function canTrip(role: TripRole, action: TripAction): boolean {
  if (role === 'ORGANIZER') return true
  if (role === 'MEMBER') return action !== 'manage_participants'
  return role === 'GUEST' && (action === 'view' || action === 'edit')
}
export function checkInvite(invite: { expiresAt: string | null; maxUses: number | null; usedCount: number; revokedAt: string | null }, now = new Date()): { ok: true } | { ok: false; reason: 'revoked' | 'expired' | 'exhausted' } {
  if (invite.revokedAt) return { ok: false, reason: 'revoked' }
  if (invite.expiresAt && new Date(invite.expiresAt).getTime() <= now.getTime()) return { ok: false, reason: 'expired' }
  if (invite.maxUses !== null && invite.usedCount >= invite.maxUses) return { ok: false, reason: 'exhausted' }
  return { ok: true }
}
export function isInAppBrowser(userAgent: string | null): boolean {
  return !!userAgent && /(KAKAOTALK|Instagram|FBAN|FBAV|Line\/|NAVER\(inapp)/i.test(userAgent)
}
export function isSessionValid(expiresAt: string, now = new Date()): boolean {
  const expiry = Date.parse(expiresAt)
  return Number.isFinite(expiry) && expiry > now.getTime()
}
