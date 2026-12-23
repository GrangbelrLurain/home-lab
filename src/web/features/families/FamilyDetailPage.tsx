import * as React from 'react'
import { Link, useParams } from 'react-router'
import { CalendarDays, Compass, Copy, HardDrive, ListChecks, Share2, Trash2, UserPlus, Users } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Select } from '../../components/ui/input'
import { ListRow, Section, SectionHeader } from '../../components/ui/section'
import { ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  createFamilyInvite,
  type FamilyMemberItem,
  type FamilySummary,
  getCurrentUser,
  getFamily,
  type IssuedInvite,
  listFamilyMembers,
  removeFamilyMember,
  revokeFamilyInvite,
  updateFamily,
  updateFamilyMemberRole,
} from '../../lib/api-client'
import { hasCalendarFeature, hasFeature, hasTasksFeature, toggleFeature } from '../../lib/family-features'
import { shareViaKakaoOrCopy } from '../../lib/kakao-share'
import { FamilySavedPlacesSection } from './FamilySavedPlacesSection'

const ROLE_LABEL: Record<FamilyMemberItem['role'], string> = {
  OWNER: 'Owner (관리자)',
  MEMBER: 'Member (구성원)',
  VIEWER: 'Viewer (열람)',
}

export function FamilyDetailPage() {
  const { familyId = '' } = useParams()
  const [family, setFamily] = React.useState<FamilySummary | null>(null)
  const [members, setMembers] = React.useState<FamilyMemberItem[]>([])
  const [currentUserId, setCurrentUserId] = React.useState<string | null>(null)
  const [togglingTrips, setTogglingTrips] = React.useState(false)
  const [togglingTasks, setTogglingTasks] = React.useState(false)
  const [togglingCalendar, setTogglingCalendar] = React.useState(false)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionMsg, setActionMsg] = React.useState<string | null>(null)

  const [inviteRole, setInviteRole] = React.useState<'MEMBER' | 'VIEWER'>('MEMBER')
  const [maxUses, setMaxUses] = React.useState<string>('5')
  const [issuing, setIssuing] = React.useState(false)
  const [issuedInvites, setIssuedInvites] = React.useState<IssuedInvite[]>([])

  const load = React.useCallback(async () => {
    if (!familyId) return
    setLoading(true)
    setError(null)
    try {
      const [fam, mems, me] = await Promise.all([
        getFamily(familyId),
        listFamilyMembers(familyId),
        getCurrentUser().catch(() => null),
      ])
      setFamily(fam)
      setMembers(mems)
      setCurrentUserId(me?.id ?? null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '가족 정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [familyId])

  React.useEffect(() => {
    void load()
  }, [load])

  async function handleRoleChange(userId: string, role: FamilyMemberItem['role']) {
    setActionMsg(null)
    try {
      await updateFamilyMemberRole(familyId, userId, role)
      setMembers((prev) => prev.map((m) => (m.id === userId ? { ...m, role } : m)))
      setActionMsg('구성원 권한을 변경했습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '권한 변경에 실패했습니다.')
    }
  }

  async function handleRemoveMember(userId: string, name: string) {
    setActionMsg(null)
    try {
      await removeFamilyMember(familyId, userId)
      setMembers((prev) => prev.filter((m) => m.id !== userId))
      setActionMsg(`${name} 님을 가족에서 제외했습니다.`)
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '구성원 제외에 실패했습니다.')
    }
  }

  async function handleIssueInvite(e: React.FormEvent) {
    e.preventDefault()
    setIssuing(true)
    setActionMsg(null)
    try {
      const parsedUses = maxUses === 'unlimited' ? null : Number(maxUses)
      const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString()
      const invite = await createFamilyInvite(familyId, {
        assignedRole: inviteRole,
        maxUses: Number.isFinite(parsedUses) && parsedUses ? parsedUses : null,
        expiresAt,
      })
      setIssuedInvites((prev) => [invite, ...prev])
      setActionMsg('새 초대 링크를 발급했습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '초대 링크 발급에 실패했습니다.')
    } finally {
      setIssuing(false)
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    setActionMsg(null)
    try {
      await revokeFamilyInvite(familyId, inviteId)
      setIssuedInvites((prev) =>
        prev.map((inv) =>
          inv.id === inviteId ? { ...inv, revokedAt: new Date().toISOString() } : inv,
        ),
      )
      setActionMsg('초대 링크를 회수했습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '초대 회수에 실패했습니다.')
    }
  }

  async function handleShareInvite(token: string) {
    const linkUrl = `${window.location.origin}/invite/family/${encodeURIComponent(token)}`
    const result = await shareViaKakaoOrCopy({
      title: `${family?.name || '우리 가족'} 초대장`,
      description: '링크를 눌러 가족 공간에 합류하세요.',
      linkUrl,
      copyText: `[${family?.name || '우리 가족'}] 가족 공간 초대 링크입니다:\n${linkUrl}`,
      buttonTitle: '초대 수락하기',
    })
    setActionMsg(
      result.method === 'kakao'
        ? '카카오톡 공유 창을 열었습니다.'
        : '초대 링크를 클립보드에 복사했습니다.',
    )
  }

  async function handleToggleTrips() {
    if (!family) return
    const nextEnabled = !hasFeature(family.enabledFeatures, 'trips')
    setTogglingTrips(true)
    setActionMsg(null)
    try {
      const updated = await updateFamily(family.id, {
        enabledFeatures: toggleFeature(family.enabledFeatures, 'trips', nextEnabled),
        version: family.version,
      })
      setFamily(updated)
      setActionMsg(nextEnabled ? '같이 모듈을 켰습니다.' : '같이 모듈을 껐습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '모듈 설정 변경에 실패했습니다.')
    } finally {
      setTogglingTrips(false)
    }
  }

  async function handleToggleTasks() {
    if (!family) return
    const nextEnabled = !hasTasksFeature(family.enabledFeatures)
    setTogglingTasks(true)
    setActionMsg(null)
    try {
      const updated = await updateFamily(family.id, {
        enabledFeatures: toggleFeature(family.enabledFeatures, 'tasks', nextEnabled),
        version: family.version,
      })
      setFamily(updated)
      setActionMsg(nextEnabled ? '할 일 모듈을 켰습니다.' : '할 일 모듈을 껐습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '모듈 설정 변경에 실패했습니다.')
    } finally {
      setTogglingTasks(false)
    }
  }

  async function handleToggleCalendar() {
    if (!family) return
    const nextEnabled = !hasCalendarFeature(family.enabledFeatures)
    setTogglingCalendar(true)
    setActionMsg(null)
    try {
      const updated = await updateFamily(family.id, {
        enabledFeatures: toggleFeature(family.enabledFeatures, 'calendar', nextEnabled),
        version: family.version,
      })
      setFamily(updated)
      setActionMsg(nextEnabled ? '캘린더 모듈을 켰습니다.' : '캘린더 모듈을 껐습니다.')
    } catch (err) {
      setActionMsg(err instanceof ApiError ? err.message : '모듈 설정 변경에 실패했습니다.')
    } finally {
      setTogglingCalendar(false)
    }
  }

  const isOwner = currentUserId
    ? members.some((m) => m.id === currentUserId && m.role === 'OWNER')
    : false
  const tripsEnabled = family ? hasFeature(family.enabledFeatures, 'trips') : false
  const tasksEnabled = family ? hasTasksFeature(family.enabledFeatures) : false
  const calendarEnabled = family ? hasCalendarFeature(family.enabledFeatures) : false

  return (
    <AppShell title={family?.name || '가족 상세'} backTo="/families">
      {loading && <LoadingState message="가족 정보를 불러오는 중입니다..." />}

      {!loading && error && <ErrorState message={error} onRetry={load} />}

      {!loading && !error && family && (
        <div className="space-y-section-gap">
          {actionMsg && (
            <Section bordered className="border-accent-border bg-accent-soft px-row-x py-3 text-sm font-semibold text-accent">
              {actionMsg}
            </Section>
          )}

          {/* Storage & Feature modules */}
          <Section divided>
            <ListRow className="flex items-center justify-between gap-stack">
              <div className="flex items-center gap-stack min-w-0">
                <HardDrive className="h-5 w-5 shrink-0 text-text-secondary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-bold text-text">Google Drive 저장소</p>
                  <p className="text-sm text-text-secondary">
                    {family.activeStorageConnectionId
                      ? '연결됨 (Owner Drive 사용 중)'
                      : '아직 연결되지 않았습니다'}
                  </p>
                </div>
              </div>
              <Link to={`/families/${encodeURIComponent(familyId)}/settings/storage`}>
                <Button variant="outline" size="sm">관리</Button>
              </Link>
            </ListRow>

            <ListRow className="flex items-center justify-between gap-stack">
              <div className="flex items-center gap-stack min-w-0">
                <Compass className="h-5 w-5 shrink-0 text-text-secondary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-bold text-text">같이 모듈</p>
                  <p className="text-sm text-text-secondary">
                    {tripsEnabled
                      ? '활성화됨 · 일정, 예약, 정산 사용 가능'
                      : '비활성 · Owner만 켤 수 있습니다'}
                  </p>
                </div>
              </div>
              {isOwner ? (
                <Button
                  variant={tripsEnabled ? 'outline' : 'primary'}
                  size="sm"
                  onClick={handleToggleTrips}
                  disabled={togglingTrips}
                >
                  {togglingTrips ? '변경 중...' : tripsEnabled ? '끄기' : '켜기'}
                </Button>
              ) : (
                <Badge variant={tripsEnabled ? 'accent' : 'default'}>
                  {tripsEnabled ? '켜짐' : '꺼짐'}
                </Badge>
              )}
            </ListRow>

            <ListRow className="flex items-center justify-between gap-stack">
              <div className="flex items-center gap-stack min-w-0">
                <ListChecks className="h-5 w-5 shrink-0 text-text-secondary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-bold text-text">할 일 모듈</p>
                  <p className="text-sm text-text-secondary">
                    {tasksEnabled
                      ? '활성화됨 · 장보기, 집안일, 공지·투표 사용 가능'
                      : '비활성 · Owner만 켤 수 있습니다'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-inline">
                {tasksEnabled && (
                  <Link to={`/tasks?familyId=${encodeURIComponent(familyId)}`}>
                    <Button variant="outline" size="sm">열기</Button>
                  </Link>
                )}
                {isOwner ? (
                  <Button
                    variant={tasksEnabled ? 'outline' : 'primary'}
                    size="sm"
                    onClick={handleToggleTasks}
                    disabled={togglingTasks}
                  >
                    {togglingTasks ? '변경 중...' : tasksEnabled ? '끄기' : '켜기'}
                  </Button>
                ) : (
                  <Badge variant={tasksEnabled ? 'accent' : 'default'}>
                    {tasksEnabled ? '켜짐' : '꺼짐'}
                  </Badge>
                )}
              </div>
            </ListRow>

            <ListRow className="flex items-center justify-between gap-stack">
              <div className="flex items-center gap-stack min-w-0">
                <CalendarDays className="h-5 w-5 shrink-0 text-text-secondary" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-bold text-text">캘린더 모듈</p>
                  <p className="text-sm text-text-secondary">
                    {calendarEnabled
                      ? '활성화됨 · 공유 일정, 생일·기념일 D-day 사용 가능'
                      : '비활성 · Owner만 켤 수 있습니다'}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-inline">
                {calendarEnabled && (
                  <Link to={`/calendar?familyId=${encodeURIComponent(familyId)}`}>
                    <Button variant="outline" size="sm">열기</Button>
                  </Link>
                )}
                {isOwner ? (
                  <Button
                    variant={calendarEnabled ? 'outline' : 'primary'}
                    size="sm"
                    onClick={handleToggleCalendar}
                    disabled={togglingCalendar}
                  >
                    {togglingCalendar ? '변경 중...' : calendarEnabled ? '끄기' : '켜기'}
                  </Button>
                ) : (
                  <Badge variant={calendarEnabled ? 'accent' : 'default'}>
                    {calendarEnabled ? '켜짐' : '꺼짐'}
                  </Badge>
                )}
              </div>
            </ListRow>
          </Section>

          {/* Members */}
          <div className="space-y-2">
            <SectionHeader
              title={
                <span className="inline-flex items-center gap-inline">
                  <Users className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                  구성원 ({members.length}명)
                </span>
              }
            />
            <Section>
              <ul className="divide-stroke">
                {members.map((member) => (
                  <li key={member.id} className="px-row-x py-row-y space-y-2">
                    <div className="flex items-center justify-between gap-inline">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-text">{member.name}</p>
                        <p className="truncate text-xs text-text-secondary">{member.email}</p>
                      </div>
                      <Badge variant={member.role === 'OWNER' ? 'accent' : 'default'}>
                        {member.role}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-inline">
                      <Select
                        value={member.role}
                        aria-label={`${member.name} 권한`}
                        onChange={(e) =>
                          handleRoleChange(
                            member.id,
                            e.target.value as FamilyMemberItem['role'],
                          )
                        }
                        className="flex-1 text-sm"
                      >
                        <option value="OWNER">{ROLE_LABEL.OWNER}</option>
                        <option value="MEMBER">{ROLE_LABEL.MEMBER}</option>
                        <option value="VIEWER">{ROLE_LABEL.VIEWER}</option>
                      </Select>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemoveMember(member.id, member.name)}
                        aria-label={`${member.name} 제외`}
                        className="text-danger hover:bg-danger-soft"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          </div>

          {/* Saved places */}
          <FamilySavedPlacesSection familyId={familyId} members={members} />

          {/* Invites */}
          <div className="space-y-2">
            <SectionHeader
              title={
                <span className="inline-flex items-center gap-inline">
                  <UserPlus className="h-4 w-4 text-text-secondary" aria-hidden="true" />
                  초대 링크 발급
                </span>
              }
              description="카카오톡으로 링크를 공유해 가족을 초대할 수 있습니다. (7일 유효)"
            />
            <Section divided>
              <form onSubmit={handleIssueInvite} className="p-section-x space-y-stack">
                <div className="grid grid-cols-2 gap-inline">
                  <div>
                    <label htmlFor="invite-role" className="mb-1 block text-xs font-bold text-text-secondary">
                      부여할 역할
                    </label>
                    <Select
                      id="invite-role"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as 'MEMBER' | 'VIEWER')}
                    >
                      <option value="MEMBER">Member (편집 가능)</option>
                      <option value="VIEWER">Viewer (열람 전용)</option>
                    </Select>
                  </div>
                  <div>
                    <label htmlFor="invite-uses" className="mb-1 block text-xs font-bold text-text-secondary">
                      사용 횟수 제한
                    </label>
                    <Select
                      id="invite-uses"
                      value={maxUses}
                      onChange={(e) => setMaxUses(e.target.value)}
                    >
                      <option value="1">1회</option>
                      <option value="5">5회</option>
                      <option value="10">10회</option>
                      <option value="unlimited">제한 없음</option>
                    </Select>
                  </div>
                </div>

                <Button type="submit" className="w-full" disabled={issuing}>
                  {issuing ? '발급 중...' : '새 초대 링크 만들기'}
                </Button>
              </form>

              {issuedInvites.length > 0 && (
                <ul className="divide-stroke">
                  {issuedInvites.map((inv) => {
                    const link = `${window.location.origin}/invite/family/${encodeURIComponent(inv.token)}`
                    const revoked = Boolean(inv.revokedAt)
                    return (
                      <li key={inv.id} className="px-row-x py-row-y space-y-2">
                        <div className="flex items-center justify-between gap-inline">
                          <Badge variant={revoked ? 'warn' : 'success'}>
                            {revoked ? '회수됨' : `${inv.assignedRole} · 유효`}
                          </Badge>
                          {!revoked && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRevokeInvite(inv.id)}
                            >
                              회수
                            </Button>
                          )}
                        </div>
                        <p className="truncate text-xs font-mono text-text-secondary">{link}</p>
                        {!revoked && (
                          <div className="flex gap-inline">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="flex-1"
                              onClick={() => handleShareInvite(inv.token)}
                            >
                              <Share2 className="h-4 w-4" aria-hidden="true" />
                              공유 / 복사
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => handleShareInvite(inv.token)}
                              aria-label="링크 복사"
                            >
                              <Copy className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </Section>
          </div>
        </div>
      )}
    </AppShell>
  )
}

export function FamilyStoragePlaceholderPage() {
  const { familyId = '' } = useParams()
  return (
    <AppShell title="Google Drive 저장소" backTo={`/families/${encodeURIComponent(familyId)}`}>
      <Section className="p-5 space-y-stack">
        <h2 className="text-lg font-bold text-text">Owner Google Drive 연결 (Phase 2 연동 예정)</h2>
        <p className="text-sm text-text-secondary">
          가족 대표(Owner)의 Google Drive에 <code>drive.file</code> 권한으로 전용 폴더를 연결합니다.
        </p>
        <Link to={`/families/${encodeURIComponent(familyId)}`}>
          <Button variant="outline" size="lg" className="w-full">
            가족 상세로 돌아가기
          </Button>
        </Link>
      </Section>
    </AppShell>
  )
}
