import * as React from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { ChevronRight, Plus, Users } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  createFamily,
  type FamilySummary,
  listFamilies,
} from '../../lib/api-client'
import { readHomeErrorNotice } from '../../lib/storage-errors'

const TYPE_LABEL: Record<FamilySummary['type'], string> = {
  HOUSEHOLD: '소가족',
  EXTENDED: '대가족',
  GROUP: '모임',
}

export function FamiliesPage() {
  const [families, setFamilies] = React.useState<FamilySummary[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [showCreate, setShowCreate] = React.useState(false)
  const [name, setName] = React.useState('')
  const [type, setType] = React.useState<FamilySummary['type']>('HOUSEHOLD')
  const [creating, setCreating] = React.useState(false)
  const [createError, setCreateError] = React.useState<string | null>(null)
  // A failed OAuth callback with an unknown family lands on /?error=CODE, which hands a fixed message over here.
  const location = useLocation()
  const navigate = useNavigate()
  const [homeNotice] = React.useState(() => readHomeErrorNotice(location.state))
  React.useEffect(() => {
    if (homeNotice) navigate(location.pathname, { replace: true, state: null })
  }, [])

  const load = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const list = await listFamilies()
      setFamilies(list)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '가족 목록을 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void load()
  }, [load])

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setCreateError('가족 이름을 입력해 주세요.')
      return
    }
    setCreating(true)
    setCreateError(null)
    try {
      const created = await createFamily({ name: trimmed, type })
      setFamilies((prev) => [...prev, created])
      setName('')
      setShowCreate(false)
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : '가족을 만들지 못했습니다.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <AppShell
      title="내 가족"
      rightAction={
        <Button size="sm" onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          새 가족
        </Button>
      }
    >
      <div className="space-y-section-gap">
        {homeNotice && (
          <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger" role="alert">
            {homeNotice}
          </p>
        )}

        <BottomSheet
          open={showCreate}
          onClose={() => {
            if (!creating) setShowCreate(false)
          }}
          title="새 가족 공간 만들기"
        >
          <form onSubmit={handleCreate} className="space-y-stack">
            <p className="text-sm text-text-secondary">
              가족 단위를 새로 만들어 구성원을 초대하세요.
            </p>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="예: 우리집, 처가 모임"
              aria-label="새 가족 이름"
              disabled={creating}
            />
            <Select
              value={type}
              onChange={(e) => setType(e.target.value as FamilySummary['type'])}
              aria-label="가족 유형"
              disabled={creating}
            >
              <option value="HOUSEHOLD">소가족 / 가구</option>
              <option value="EXTENDED">대가족</option>
              <option value="GROUP">기타 모임</option>
            </Select>
            {createError && <p className="text-sm font-medium text-danger">{createError}</p>}
            <div className="flex gap-inline pt-1">
              <Button type="submit" size="lg" className="flex-1" disabled={creating}>
                {creating ? '만드는 중...' : '만들기'}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={() => setShowCreate(false)}
                disabled={creating}
              >
                취소
              </Button>
            </div>
          </form>
        </BottomSheet>

        {loading && <LoadingState message="가족 목록을 불러오는 중입니다..." />}

        {!loading && error && <ErrorState message={error} onRetry={load} />}

        {!loading && !error && families.length === 0 && (
          <EmptyState
            title="아직 속한 가족이 없습니다"
            description="새 가족 공간을 만들거나 가족이 보낸 초대 링크로 합류하세요."
            action={
              <Link to="/onboarding">
                <Button size="lg">가족 시작하기 (온보딩)</Button>
              </Link>
            }
          />
        )}

        {!loading && !error && families.length > 0 && (
          <Section>
            <ul className="divide-stroke">
              {families.map((family) => (
                <li key={family.id}>
                  <Link
                    to={`/families/${encodeURIComponent(family.id)}`}
                    className="flex items-center justify-between gap-stack px-row-x py-row-y hover:bg-surface-subtle/60 transition-colors"
                  >
                    <div className="flex items-center gap-stack min-w-0">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-surface-subtle text-text-secondary">
                        <Users className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-inline">
                          <h2 className="truncate text-base font-bold text-text">
                            {family.name}
                          </h2>
                          <Badge variant="default">{TYPE_LABEL[family.type]}</Badge>
                        </div>
                        <p className="text-sm text-text-secondary">
                          {family.activeStorageConnectionId
                            ? 'Google Drive 연결됨'
                            : '저장소 미연결'}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </AppShell>
  )
}
