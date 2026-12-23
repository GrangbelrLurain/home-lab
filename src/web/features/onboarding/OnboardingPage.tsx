import * as React from 'react'
import { Link } from 'react-router'
import { CheckCircle2, HardDrive, Users } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section } from '../../components/ui/section'
import { ApiError, createOnboardingFamily, type FamilySummary, updateFamily } from '../../lib/api-client'
import { toggleFeature } from '../../lib/family-features'

export function OnboardingPage() {
  const [name, setName] = React.useState('')
  const [type, setType] = React.useState<'HOUSEHOLD' | 'EXTENDED' | 'GROUP'>('HOUSEHOLD')
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [createdFamily, setCreatedFamily] = React.useState<FamilySummary | null>(null)

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setError('가족 이름을 입력해 주세요.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const family = await createOnboardingFamily({ name: trimmed, type })
      let readyFamily = family
      if (!family.enabledFeatures.includes('trips')) {
        try {
          readyFamily = await updateFamily(family.id, {
            enabledFeatures: toggleFeature(family.enabledFeatures, 'trips', true),
            version: family.version,
          })
        } catch {
          // Keep created family even if feature toggle fails; user can enable it later
        }
      }
      setCreatedFamily(readyFamily)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '가족 개설에 실패했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AppShell title="가족 시작하기" backTo="/families">
      <div className="space-y-section-gap">
        {!createdFamily ? (
          <Section className="p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-inline text-accent">
                <Users className="h-5 w-5" aria-hidden="true" />
                <span className="text-sm font-bold">1단계 · 가족 공간 만들기</span>
              </div>
              <h2 className="text-lg font-extrabold text-text">새 가족 공간을 개설합니다</h2>
              <p className="text-sm text-text-secondary">
                개설한 분이 관리자(Owner)가 되어 가족 구성원을 초대할 수 있습니다.
              </p>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="onboarding-family-name" className="block text-sm font-bold text-text">
                  가족 이름
                </label>
                <Input
                  id="onboarding-family-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="예: 우리집, 친가 대가족"
                  disabled={submitting}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="onboarding-family-type" className="block text-sm font-bold text-text">
                  모임 유형
                </label>
                <Select
                  id="onboarding-family-type"
                  value={type}
                  onChange={(e) => setType(e.target.value as 'HOUSEHOLD' | 'EXTENDED' | 'GROUP')}
                  disabled={submitting}
                >
                  <option value="HOUSEHOLD">소가족 / 가구</option>
                  <option value="EXTENDED">대가족</option>
                  <option value="GROUP">기타 모임</option>
                </Select>
              </div>

              {error && (
                <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger">
                  {error}
                </p>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={submitting}>
                {submitting ? '만드는 중...' : '가족 공간 만들고 다음 단계로'}
              </Button>
            </form>
          </Section>
        ) : (
          <Section className="p-5 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-inline text-success">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                <span className="text-sm font-bold">2단계 · Google Drive 저장소 연결</span>
              </div>
              <h2 className="text-lg font-extrabold text-text">
                {createdFamily.name} 공간이 준비되었습니다
              </h2>
              <p className="text-sm text-text-secondary">
                바우처와 영수증 사진을 보관할 가족 전용 폴더를 Owner의 Google Drive에 연결합니다.
                나중에 설정에서도 연결할 수 있습니다.
              </p>
            </div>

            <div className="rounded-control border-stroke border-line bg-surface-subtle p-4 flex items-start gap-stack">
              <HardDrive className="mt-0.5 h-6 w-6 shrink-0 text-accent" aria-hidden="true" />
              <div className="text-sm text-text-secondary space-y-1">
                <p className="font-bold text-text">Owner Google Drive 연동 (drive.file)</p>
                <p>앱이 만든 전용 폴더만 접근하며 다른 개인 파일은 읽지 않습니다.</p>
              </div>
            </div>

            <div className="flex flex-col gap-inline">
              <Link to={`/families/${encodeURIComponent(createdFamily.id)}/settings/storage`}>
                <Button size="lg" className="w-full">
                  Google Drive 연결 설정 보기
                </Button>
              </Link>
              <Link to={`/families/${encodeURIComponent(createdFamily.id)}`}>
                <Button variant="outline" size="lg" className="w-full">
                  나중에 연결하고 가족 홈으로 가기
                </Button>
              </Link>
            </div>
          </Section>
        )}
      </div>
    </AppShell>
  )
}
