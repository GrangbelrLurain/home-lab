import * as React from 'react'
import { ExternalLink, MapPin, Pencil, Plus, Trash2 } from 'lucide-react'
import { SavedPlaceIcon } from '../../components/saved-places/SavedPlaceIcon'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select, Textarea } from '../../components/ui/input'
import { Section, SectionHeader } from '../../components/ui/section'
import { ErrorState } from '../../components/ui/states'
import {
  ApiError,
  createSavedPlace,
  deleteSavedPlace,
  listSavedPlaces,
  type FamilyMemberItem,
  type SavedPlaceIcon as SavedPlaceIconType,
  type SavedPlaceItem,
  updateSavedPlace,
} from '../../lib/api-client'
import {
  buildCreateSavedPlacePayload,
  buildUpdateSavedPlacePayload,
  getSavedPlaceErrorKind,
  getSavedPlaceOwnerLabel,
  getSavedPlaceShareAction,
  getSavedPlaceShareStatusLabel,
  partitionSavedPlaces,
  savedPlaceToFormDraft,
  SAVED_PLACE_ALIAS_CONFLICT_MESSAGE,
  SAVED_PLACE_ICON_LABELS,
  SAVED_PLACE_ICON_OPTIONS,
  SAVED_PLACE_VERSION_CONFLICT_MESSAGE,
  validateSavedPlaceForm,
  type SavedPlaceFormDraft,
} from '../../lib/saved-places-helpers'
import { cn } from '../../lib/utils'

interface Notice {
  tone: 'success' | 'warn'
  text: string
}

const EMPTY_DRAFT: SavedPlaceFormDraft = {
  alias: '',
  name: '',
  address: '',
  icon: 'pin',
  googleMapUrl: '',
  naverMapUrl: '',
  note: '',
}

function SavedPlaceMapLinks({ place }: { place: SavedPlaceItem }) {
  const links = [
    { label: '구글 지도', url: place.googleMapUrl },
    { label: '네이버 지도', url: place.naverMapUrl },
  ].filter((link): link is { label: string; url: string } => Boolean(link.url))
  if (links.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-inline">
      {links.map((link) => (
        <a
          key={link.label}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`${place.alias} ${link.label} 열기`}
          className="inline-flex min-h-[44px] items-center gap-1 rounded-control px-2 text-sm font-semibold text-accent hover:bg-surface-subtle"
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {link.label}
        </a>
      ))}
    </div>
  )
}

function PlaceDetails({ place }: { place: SavedPlaceItem }) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="truncate font-bold text-text">{place.alias}</p>
      <p className="truncate text-sm text-text-secondary">{place.name}</p>
      {place.address && (
        <p className="flex items-center gap-1 text-sm text-text-secondary">
          <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{place.address}</span>
        </p>
      )}
      {place.note && <p className="truncate text-sm text-muted">{place.note}</p>}
    </div>
  )
}

export function FamilySavedPlacesSection({
  familyId,
  members,
}: {
  familyId: string
  members: FamilyMemberItem[]
}) {
  const [places, setPlaces] = React.useState<SavedPlaceItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<Notice | null>(null)
  const [busyPlaceId, setBusyPlaceId] = React.useState<string | null>(null)

  const [editingPlace, setEditingPlace] = React.useState<SavedPlaceItem | null>(null)
  const [sheetOpen, setSheetOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<SavedPlaceFormDraft>(EMPTY_DRAFT)
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({})
  const [formError, setFormError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  const memberNames = React.useMemo(
    () => Object.fromEntries(members.map((m) => [m.id, m.name])),
    [members],
  )

  const loadPlaces = React.useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const rows = await listSavedPlaces()
      setPlaces(rows)
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '장소를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [])

  React.useEffect(() => {
    void loadPlaces()
  }, [loadPlaces])

  const { sharedToFamily, myPlaces } = React.useMemo(
    () => partitionSavedPlaces(places, familyId),
    [places, familyId],
  )

  function closeSheet(force = false) {
    if (saving && !force) return
    setSheetOpen(false)
    setEditingPlace(null)
    setFieldErrors({})
    setFormError(null)
    setConfirmDelete(false)
  }

  function openCreateSheet() {
    setEditingPlace(null)
    setDraft(EMPTY_DRAFT)
    setFieldErrors({})
    setFormError(null)
    setConfirmDelete(false)
    setSheetOpen(true)
  }

  function openEditSheet(place: SavedPlaceItem) {
    setEditingPlace(place)
    setDraft(savedPlaceToFormDraft(place))
    setFieldErrors({})
    setFormError(null)
    setConfirmDelete(false)
    setSheetOpen(true)
  }

  /** Version conflict: refresh the list and tell the user to retry from fresh data. */
  async function handleVersionConflict() {
    // Force-close: a submit/delete conflict is handled while `saving` is still true.
    closeSheet(true)
    setNotice({ tone: 'warn', text: SAVED_PLACE_VERSION_CONFLICT_MESSAGE })
    await loadPlaces()
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const validation = validateSavedPlaceForm(draft)
    if (!validation.ok) {
      setFieldErrors(validation.errors)
      return
    }
    setFieldErrors({})
    setFormError(null)
    setSaving(true)
    try {
      if (editingPlace) {
        const updated = await updateSavedPlace(
          editingPlace.id,
          buildUpdateSavedPlacePayload(editingPlace, draft),
        )
        setPlaces((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
        setNotice({ tone: 'success', text: '장소를 수정했습니다.' })
      } else {
        const created = await createSavedPlace(buildCreateSavedPlacePayload(draft))
        // Server lists by createdAt ascending, so append to match a reload.
        setPlaces((prev) => [...prev, created])
        setNotice({
          tone: 'success',
          text: '장소를 저장했습니다. 원하면 아래 목록에서 이 가족에 공유할 수 있어요.',
        })
      }
      setSheetOpen(false)
      setEditingPlace(null)
      setConfirmDelete(false)
    } catch (err) {
      const kind = getSavedPlaceErrorKind(err)
      if (kind === 'alias-conflict') {
        setFieldErrors({ alias: SAVED_PLACE_ALIAS_CONFLICT_MESSAGE })
      } else if (kind === 'version-conflict') {
        await handleVersionConflict()
      } else {
        setFormError(err instanceof ApiError ? err.message : '장소를 저장하지 못했습니다.')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!editingPlace) return
    setSaving(true)
    setFormError(null)
    try {
      await deleteSavedPlace(editingPlace.id, editingPlace.version)
      setPlaces((prev) => prev.filter((p) => p.id !== editingPlace.id))
      setNotice({ tone: 'success', text: '장소를 삭제했습니다.' })
      setSheetOpen(false)
      setEditingPlace(null)
      setConfirmDelete(false)
    } catch (err) {
      if (getSavedPlaceErrorKind(err) === 'version-conflict') {
        await handleVersionConflict()
      } else {
        setFormError(err instanceof ApiError ? err.message : '장소를 삭제하지 못했습니다.')
      }
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleShare(place: SavedPlaceItem) {
    const action = getSavedPlaceShareAction(place, familyId)
    setBusyPlaceId(place.id)
    setNotice(null)
    try {
      const updated = await updateSavedPlace(place.id, {
        version: place.version,
        familyId: action.nextFamilyId,
      })
      setPlaces((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
      setNotice({
        tone: 'success',
        text:
          action.nextFamilyId === null
            ? `"${place.alias}" 공유를 해제했습니다.`
            : `"${place.alias}"을(를) 이 가족에 공유했습니다.`,
      })
    } catch (err) {
      if (getSavedPlaceErrorKind(err) === 'version-conflict') {
        await handleVersionConflict()
      } else {
        setNotice({
          tone: 'warn',
          text: err instanceof ApiError ? err.message : '공유 설정을 변경하지 못했습니다.',
        })
      }
    } finally {
      setBusyPlaceId(null)
    }
  }

  const field = (name: keyof SavedPlaceFormDraft) => ({
    value: draft[name],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setDraft((prev) => ({ ...prev, [name]: e.target.value })),
  })

  return (
    <div className="space-y-2">
      <SectionHeader
        title={
          <span className="inline-flex items-center gap-inline">
            <MapPin className="h-4 w-4 text-text-secondary" aria-hidden="true" />
            장소
          </span>
        }
        description="개인 장소는 나만 볼 수 있고, 원하면 내 가족 하나에 공유할 수 있어요."
        action={
          <Button size="sm" onClick={openCreateSheet}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            장소 추가
          </Button>
        }
      />

      {notice && (
        <p
          role="status"
          className={cn(
            'rounded-control border-stroke px-3 py-2.5 text-sm font-semibold',
            notice.tone === 'warn'
              ? 'border-warn-border bg-warn-soft text-warn'
              : 'border-success-border bg-success-soft text-success',
          )}
        >
          {notice.text}
        </p>
      )}

      {loading ? (
        <p role="status" className="px-1 py-2 text-sm text-text-secondary">
          장소를 불러오는 중입니다...
        </p>
      ) : loadError ? (
        <ErrorState message={loadError} onRetry={loadPlaces} />
      ) : (
        <>
          <div className="space-y-2">
            <h3 className="px-1 text-sm font-bold text-text-secondary">
              이 가족에 공유된 장소 ({sharedToFamily.length})
            </h3>
            <Section>
              {sharedToFamily.length === 0 ? (
                <p className="px-row-x py-row-y text-sm text-text-secondary">
                  아직 이 가족에 공유된 장소가 없습니다.
                </p>
              ) : (
                <ul className="divide-stroke">
                  {sharedToFamily.map((place) => (
                    <li key={place.id} className="px-row-x py-row-y">
                      <div className="flex items-start gap-stack">
                        <SavedPlaceIcon icon={place.icon} />
                        <div className="min-w-0 flex-1 space-y-1">
                          <PlaceDetails place={place} />
                          <p className="text-xs font-semibold text-text-secondary">
                            소유자 · {getSavedPlaceOwnerLabel(place, memberNames)}
                            {place.ownerIsMe ? '' : ' (읽기 전용)'}
                          </p>
                          <SavedPlaceMapLinks place={place} />
                        </div>
                        {place.ownerIsMe && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => openEditSheet(place)}
                            aria-label={`${place.alias} 수정`}
                          >
                            수정
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>

          <div className="space-y-2">
            <h3 className="px-1 text-sm font-bold text-text-secondary">
              내 개인 장소 ({myPlaces.length})
            </h3>
            <Section>
              {myPlaces.length === 0 ? (
                <p className="px-row-x py-row-y text-sm text-text-secondary">
                  아직 저장한 개인 장소가 없습니다. &lsquo;장소 추가&rsquo;로 첫 장소를 저장해 보세요.
                </p>
              ) : (
                <ul className="divide-stroke">
                  {myPlaces.map((place) => {
                    const action = getSavedPlaceShareAction(place, familyId)
                    return (
                      <li key={place.id} className="px-row-x py-row-y space-y-2">
                        <div className="flex items-start gap-stack">
                          <SavedPlaceIcon icon={place.icon} />
                          <div className="min-w-0 flex-1 space-y-1">
                            <PlaceDetails place={place} />
                            <SavedPlaceMapLinks place={place} />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-inline">
                          <Badge variant={action.isSharedWithFamily ? 'accent' : 'default'}>
                            {getSavedPlaceShareStatusLabel(place, familyId)}
                          </Badge>
                          <div className="ml-auto flex flex-wrap gap-inline">
                            <Button
                              variant={action.isSharedWithFamily ? 'outline' : 'secondary'}
                              size="sm"
                              disabled={busyPlaceId === place.id}
                              onClick={() => void handleToggleShare(place)}
                              aria-pressed={action.isSharedWithFamily}
                            >
                              {busyPlaceId === place.id ? '변경 중...' : action.label}
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openEditSheet(place)}
                              aria-label={`${place.alias} 수정`}
                            >
                              <Pencil className="h-4 w-4" aria-hidden="true" />
                              수정
                            </Button>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Section>
          </div>
        </>
      )}

      <BottomSheet
        open={sheetOpen}
        onClose={closeSheet}
        title={editingPlace ? '장소 수정' : '장소 추가'}
      >
        <form onSubmit={handleSubmit} className="space-y-stack">
          {formError && (
            <p
              role="alert"
              className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              {formError}
            </p>
          )}

          <div>
            <label htmlFor="saved-place-alias" className="mb-1 block text-sm font-bold text-text">
              별칭 (필수)
            </label>
            <Input
              id="saved-place-alias"
              {...field('alias')}
              placeholder="예: 아버님댁"
              aria-label="별칭"
              aria-invalid={Boolean(fieldErrors.alias)}
              maxLength={30}
              required
            />
            {fieldErrors.alias && (
              <p className="mt-1 text-xs font-semibold text-danger">{fieldErrors.alias}</p>
            )}
          </div>

          <div>
            <label htmlFor="saved-place-name" className="mb-1 block text-sm font-bold text-text">
              장소명 (필수)
            </label>
            <Input
              id="saved-place-name"
              {...field('name')}
              placeholder="예: 아버님댁 (마포구 소재)"
              aria-label="장소명"
              aria-invalid={Boolean(fieldErrors.name)}
              maxLength={100}
              required
            />
            {fieldErrors.name && (
              <p className="mt-1 text-xs font-semibold text-danger">{fieldErrors.name}</p>
            )}
          </div>

          <div>
            <label htmlFor="saved-place-address" className="mb-1 block text-sm font-bold text-text">
              주소 (선택)
            </label>
            <Input
              id="saved-place-address"
              {...field('address')}
              placeholder="예: 서울시 마포구 ..."
              aria-label="주소"
              maxLength={500}
            />
          </div>

          <div>
            <label htmlFor="saved-place-icon" className="mb-1 block text-sm font-bold text-text">
              아이콘
            </label>
            <Select
              id="saved-place-icon"
              value={draft.icon}
              onChange={(e) => setDraft((prev) => ({ ...prev, icon: e.target.value as SavedPlaceIconType }))}
              aria-label="아이콘"
            >
              {SAVED_PLACE_ICON_OPTIONS.map((icon) => (
                <option key={icon} value={icon}>
                  {SAVED_PLACE_ICON_LABELS[icon]}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label htmlFor="saved-place-google-url" className="mb-1 block text-sm font-bold text-text">
              구글 지도 URL (선택)
            </label>
            <Input
              id="saved-place-google-url"
              type="url"
              inputMode="url"
              {...field('googleMapUrl')}
              placeholder="https://www.google.com/maps/..."
              aria-label="구글 지도 URL"
              aria-invalid={Boolean(fieldErrors.googleMapUrl)}
            />
            {fieldErrors.googleMapUrl && (
              <p className="mt-1 text-xs font-semibold text-danger">{fieldErrors.googleMapUrl}</p>
            )}
          </div>

          <div>
            <label htmlFor="saved-place-naver-url" className="mb-1 block text-sm font-bold text-text">
              네이버 지도 URL (선택)
            </label>
            <Input
              id="saved-place-naver-url"
              type="url"
              inputMode="url"
              {...field('naverMapUrl')}
              placeholder="https://map.naver.com/..."
              aria-label="네이버 지도 URL"
              aria-invalid={Boolean(fieldErrors.naverMapUrl)}
            />
            {fieldErrors.naverMapUrl && (
              <p className="mt-1 text-xs font-semibold text-danger">{fieldErrors.naverMapUrl}</p>
            )}
          </div>

          <div>
            <label htmlFor="saved-place-note" className="mb-1 block text-sm font-bold text-text">
              메모 (선택)
            </label>
            <Textarea
              id="saved-place-note"
              rows={3}
              {...field('note')}
              placeholder="예: 현관 앞 주차 가능"
              aria-label="메모"
              maxLength={1000}
            />
          </div>

          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={saving}>
              {saving ? '저장 중...' : editingPlace ? '수정 저장' : '장소 저장'}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={saving} onClick={() => closeSheet()}>
              취소
            </Button>
          </div>

          {editingPlace && (
            <div className="space-y-inline border-t-stroke border-line pt-3">
              {confirmDelete ? (
                <>
                  <p role="alert" className="text-sm font-semibold text-danger">
                    &lsquo;{editingPlace.alias}&rsquo;을(를) 삭제할까요? 공유한 가족에서도 사라집니다.
                  </p>
                  <div className="flex gap-inline">
                    <Button
                      type="button"
                      variant="danger"
                      className="flex-1"
                      disabled={saving}
                      onClick={() => void handleDelete()}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      삭제하기
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={saving}
                      onClick={() => setConfirmDelete(false)}
                    >
                      취소
                    </Button>
                  </div>
                </>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full text-danger border-danger-border hover:bg-danger-soft"
                  disabled={saving}
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  장소 삭제
                </Button>
              )}
            </div>
          )}
        </form>
      </BottomSheet>
    </div>
  )
}
