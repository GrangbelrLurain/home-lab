import * as React from 'react'
import { useParams, useSearchParams } from 'react-router'
import { FolderCheck, HardDrive, RefreshCw, Unplug } from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { ListRow, Section } from '../../components/ui/section'
import { ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type FamilyStorageStatus,
  connectFamilyStorage,
  disconnectFamilyStorage,
  ensureFamilyStorageRootFolder,
  getFamilyStorage,
} from '../../lib/api-client'
import { getStorageErrorMessage } from '../../lib/storage-errors'

const STATUS_META: Record<
  FamilyStorageStatus['status'],
  { label: string; variant: 'success' | 'warn' | 'default'; description: string }
> = {
  CONNECTED: {
    label: '연결됨',
    variant: 'success',
    description: '가족 대표(Owner)의 Google Drive 전용 폴더가 정상 연결되어 있습니다.',
  },
  DISCONNECTED: {
    label: '미연결',
    variant: 'default',
    description: '아직 Google Drive가 연결되지 않았습니다. 바우처·영수증 저장을 위해 연결해 주세요.',
  },
  ERROR: {
    label: '확인 필요',
    variant: 'warn',
    description: 'Google Drive 토큰 만료 또는 폴더 접근 오류가 발생했습니다. 다시 연결해 주세요.',
  },
}

export function FamilyStoragePage() {
  const { familyId = '' } = useParams()
  const [storage, setStorage] = React.useState<FamilyStorageStatus | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionBusy, setActionBusy] = React.useState(false)
  const [notice, setNotice] = React.useState<string | null>(null)
  // The OAuth callback reports failures as ?error=CODE; only fixed messages are ever rendered.
  const [searchParams, setSearchParams] = useSearchParams()
  const [callbackMessage] = React.useState(() => getStorageErrorMessage(searchParams.get('error')))

  React.useEffect(() => {
    if (!searchParams.has('error')) return
    setSearchParams((prev) => { const next = new URLSearchParams(prev); next.delete('error'); return next }, { replace: true })
  }, [])

  const loadStorage = React.useCallback(async () => {
    if (!familyId) return
    setLoading(true)
    setError(null)
    try {
      const data = await getFamilyStorage(familyId)
      setStorage(data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '저장소 상태를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [familyId])

  React.useEffect(() => {
    loadStorage()
  }, [loadStorage])

  async function handleConnect() {
    if (!familyId) return
    setActionBusy(true)
    setNotice(null)
    setError(null)
    try {
      const { authorizationUrl } = await connectFamilyStorage(familyId)
      window.location.assign(authorizationUrl)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Google Drive 연결을 시작하지 못했습니다. (Owner 권한이 필요합니다)',
      )
      setActionBusy(false)
    }
  }

  async function handleEnsureRootFolder() {
    if (!familyId) return
    setActionBusy(true)
    setNotice(null)
    setError(null)
    try {
      const res = await ensureFamilyStorageRootFolder(familyId)
      setStorage({ status: 'CONNECTED', rootFolderName: res.rootFolderName })
      setNotice(`루트 폴더 "${res.rootFolderName}" 확인 및 동기화를 완료했습니다.`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '루트 폴더를 확인하지 못했습니다.')
    } finally {
      setActionBusy(false)
    }
  }

  async function handleDisconnect() {
    if (!familyId) return
    setActionBusy(true)
    setNotice(null)
    setError(null)
    try {
      await disconnectFamilyStorage(familyId)
      setStorage({ status: 'DISCONNECTED', rootFolderName: null })
      setNotice('Google Drive 연결을 해제했습니다.')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '연결 해제에 실패했습니다.')
    } finally {
      setActionBusy(false)
    }
  }

  const meta = storage ? STATUS_META[storage.status] : STATUS_META.DISCONNECTED

  return (
    <AppShell title="Google Drive 저장소" backTo={`/families/${encodeURIComponent(familyId)}`}>
      <div className="space-y-section-gap">
        {/* Shown even when the status request itself fails, so a failed connect attempt is never silent. */}
        {callbackMessage && (
          <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger" role="alert">
            {callbackMessage}
          </p>
        )}
        {loading ? (
          <LoadingState message="저장소 상태를 확인하는 중입니다..." />
        ) : error && !storage ? (
          <ErrorState message={error} onRetry={loadStorage} />
        ) : (
          <Section divided>
            <ListRow className="space-y-1">
              <div className="flex items-center justify-between gap-inline">
                <div className="flex items-center gap-inline text-text">
                  <HardDrive className="h-5 w-5 text-text-secondary" aria-hidden="true" />
                  <h2 className="text-lg font-bold">Owner Google Drive (BYOS)</h2>
                </div>
                <Badge variant={meta.variant}>{meta.label}</Badge>
              </div>
              <p className="text-sm text-text-secondary">{meta.description}</p>
            </ListRow>

            <ListRow className="space-y-1">
              <span className="text-xs font-bold text-muted">전용 루트 폴더</span>
              <p className="text-base font-extrabold text-text">
                {storage?.rootFolderName || '아직 생성되지 않음'}
              </p>
              <p className="text-xs text-text-secondary">
                앱이 생성한 <code>drive.file</code> 폴더와 파일만 안전하게 접근합니다.
              </p>
            </ListRow>

            <ListRow className="space-y-stack">
              {notice && (
                <p className="rounded-control bg-success-soft p-3 text-sm font-bold text-success">
                  {notice}
                </p>
              )}

              {error && (
                <p className="rounded-control bg-danger-soft p-3 text-sm font-medium text-danger">
                  {error}
                </p>
              )}

              <Button
                size="lg"
                className="w-full"
                onClick={handleConnect}
                disabled={actionBusy}
              >
                <RefreshCw className="h-5 w-5" aria-hidden="true" />
                {storage?.status === 'CONNECTED' ? 'Google Drive 재연결' : 'Google Drive 연결하기'}
              </Button>

              {storage?.status === 'CONNECTED' && (
                <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={handleEnsureRootFolder}
                    disabled={actionBusy}
                  >
                    <FolderCheck className="h-5 w-5" aria-hidden="true" />
                    루트 폴더 확인
                  </Button>
                  <Button
                    variant="outline"
                    size="lg"
                    onClick={handleDisconnect}
                    disabled={actionBusy}
                    className="text-danger border-danger-border hover:bg-danger-soft"
                  >
                    <Unplug className="h-5 w-5" aria-hidden="true" />
                    연결 해제
                  </Button>
                </div>
              )}
            </ListRow>
          </Section>
        )}
      </div>
    </AppShell>
  )
}
