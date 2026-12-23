import * as React from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { Section, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type ChecklistItem,
  createChecklistItem,
  deleteChecklistItem,
  listChecklists,
  updateChecklistItem,
} from '../../lib/api-client'
import { computeReorderTarget, getVersionedUpdateErrorMessage } from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

export function TripChecklistsPage() {
  const { trip, participants, userNames, canWrite, dataRevision } = useTripContext()
  const [items, setItems] = React.useState<ChecklistItem[]>([])
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)

  const [scope, setScope] = React.useState<'SHARED' | 'PERSONAL'>('SHARED')
  const [newTitle, setNewTitle] = React.useState('')
  const [newAssignee, setNewAssignee] = React.useState<string>('')
  const [submitting, setSubmitting] = React.useState(false)
  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [draggedId, setDraggedId] = React.useState<string | null>(null)
  const [actionItem, setActionItem] = React.useState<ChecklistItem | null>(null)

  const [editingItem, setEditingItem] = React.useState<ChecklistItem | null>(null)
  const [editTitle, setEditTitle] = React.useState('')
  const [editAssignee, setEditAssignee] = React.useState('')
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editNotice, setEditNotice] = React.useState<string | null>(null)
  const [editSaving, setEditSaving] = React.useState(false)

  const newInputRef = React.useRef<HTMLInputElement | null>(null)
  const canAddCurrentScope = scope === 'PERSONAL' || canWrite

  useRegisterDirectAdd(
    canAddCurrentScope
      ? () => {
          newInputRef.current?.focus()
        }
      : null,
  )

  const loadItems = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rows = await listChecklists(trip.id)
      setItems(rows)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '준비물 목록을 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [trip.id])

  React.useEffect(() => {
    loadItems()
  }, [loadItems, dataRevision])

  const visibleItems = React.useMemo(() => {
    return items.filter((x) => x.scope === scope)
  }, [items, scope])

  const checkedCount = visibleItems.filter((x) => x.isChecked).length

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = newTitle.trim()
    if (!trimmed) return
    setSubmitting(true)
    setActionError(null)
    try {
      const created = await createChecklistItem(trip.id, {
        scope,
        title: trimmed,
        assigneeUserId: scope === 'SHARED' ? newAssignee || null : null,
      })
      setItems((prev) => [...prev, created])
      setNewTitle('')
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '준비물을 추가하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleToggleCheck(item: ChecklistItem) {
    setActionError(null)
    const nextChecked = !item.isChecked
    setItems((prev) =>
      prev.map((x) => (x.id === item.id ? { ...x, isChecked: nextChecked } : x)),
    )
    try {
      const updated = await updateChecklistItem(trip.id, item.id, {
        version: item.version,
        isChecked: nextChecked,
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '체크 상태를 변경하지 못했습니다.')
      loadItems()
    }
  }

  async function handleChangeAssignee(item: ChecklistItem, assigneeUserId: string | null) {
    setActionError(null)
    try {
      const updated = await updateChecklistItem(trip.id, item.id, {
        version: item.version,
        assigneeUserId,
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setActionItem((prev) => (prev?.id === updated.id ? updated : prev))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '담당자를 변경하지 못했습니다.')
    }
  }

  async function handleReorder(fromIndex: number, toIndex: number) {
    const result = computeReorderTarget(visibleItems, fromIndex, toIndex)
    if (!result) return
    setActionError(null)

    const others = items.filter((x) => x.scope !== scope)
    setItems([...others, ...result.reordered])

    try {
      const updated = await updateChecklistItem(trip.id, result.movedItem.id, {
        version: result.movedItem.version,
        beforeId: result.beforeId,
        afterId: result.afterId,
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '순서를 변경하지 못했습니다.')
      loadItems()
    }
  }

  function openEditChecklist(item: ChecklistItem) {
    setActionItem(null)
    setEditingItem(item)
    setEditTitle(item.title)
    setEditAssignee(item.assigneeUserId ?? '')
    setEditError(null)
    setEditNotice(null)
  }

  function closeEditChecklist() {
    if (editSaving) return
    setEditingItem(null)
    setEditError(null)
    setEditNotice(null)
  }

  async function handleSaveEditChecklist(e: React.FormEvent) {
    e.preventDefault()
    if (!editingItem) return
    const trimmed = editTitle.trim()
    if (!trimmed) {
      setEditError('준비물 이름을 입력해 주세요.')
      return
    }
    setEditSaving(true)
    setEditError(null)
    setEditNotice(null)
    try {
      const updated = await updateChecklistItem(trip.id, editingItem.id, {
        version: editingItem.version,
        title: trimmed,
        ...(editingItem.scope === 'SHARED' ? { assigneeUserId: editAssignee || null } : {}),
      })
      setItems((prev) => prev.map((x) => (x.id === updated.id ? updated : x)))
      setEditingItem(null)
    } catch (err) {
      const { message, isConflict } = getVersionedUpdateErrorMessage(err, '준비물')
      if (isConflict) {
        try {
          const latest = await listChecklists(trip.id)
          setItems(latest)
          const fresh = latest.find((x) => x.id === editingItem.id)
          if (fresh) {
            setEditingItem(fresh)
            setEditTitle(fresh.title)
            setEditAssignee(fresh.assigneeUserId ?? '')
            setEditNotice(message)
          } else {
            setEditingItem(null)
            setActionError('다른 곳에서 준비물이 삭제되어 목록을 새로고침했습니다.')
          }
        } catch {
          setEditError(message)
        }
      } else {
        setEditError(message)
      }
    } finally {
      setEditSaving(false)
    }
  }

  async function handleDelete(item: ChecklistItem) {
    setActionError(null)
    setActionItem(null)
    try {
      await deleteChecklistItem(trip.id, item.id)
      setItems((prev) => prev.filter((x) => x.id !== item.id))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '준비물을 삭제하지 못했습니다.')
    }
  }

  const actionItemIndex = actionItem
    ? visibleItems.findIndex((x) => x.id === actionItem.id)
    : -1

  return (
    <div className="space-y-section-gap">
      <div className="flex items-center justify-between gap-inline">
        <SegmentedControl
          ariaLabel="준비물 구분"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'SHARED', label: '공동 준비물' },
            { value: 'PERSONAL', label: '내 준비물' },
          ]}
        />
        <span className="shrink-0 text-sm font-bold text-text-secondary tabular-nums">
          {checkedCount} / {visibleItems.length} 완료
        </span>
      </div>

      {canAddCurrentScope && (
        <Section className="p-section-x">
          <form onSubmit={handleAdd} className="space-y-2.5">
            <div className="flex gap-inline">
              <Input
                ref={newInputRef}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder={
                  scope === 'SHARED'
                    ? '공동 준비물 입력 (예: 멀티탭, 구급약)'
                    : '개인 준비물 입력 (예: 여권, 충전기)'
                }
                aria-label="준비물 이름"
              />
              <Button
                type="submit"
                variant="secondary"
                disabled={submitting || !newTitle.trim()}
                className="shrink-0"
                aria-label="준비물 추가"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                추가
              </Button>
            </div>
            {scope === 'SHARED' && (
              <div className="flex items-center gap-inline">
                <label htmlFor="new-checklist-assignee" className="text-xs font-bold text-text-secondary shrink-0">
                  담당자
                </label>
                <Select
                  id="new-checklist-assignee"
                  value={newAssignee}
                  onChange={(e) => setNewAssignee(e.target.value)}
                  aria-label="새 준비물 담당자"
                  className="text-sm"
                >
                  <option value="">미지정</option>
                  {participants.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {userNames[p.userId] || p.userId}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </form>
        </Section>
      )}

      {actionError && (
        <Section bordered className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
          {actionError}
        </Section>
      )}

      {loading ? (
        <LoadingState message="준비물 목록을 불러오는 중입니다..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadItems} />
      ) : visibleItems.length === 0 ? (
        <EmptyState
          title={scope === 'SHARED' ? '공동 준비물이 없습니다' : '개인 준비물이 없습니다'}
          description="빠뜨리기 쉬운 준비물을 추가하고 체크해 보세요."
        />
      ) : (
        <Section>
          <ul className="divide-stroke">
            {visibleItems.map((item, idx) => {
              const assigneeName = item.assigneeUserId
                ? userNames[item.assigneeUserId] || item.assigneeUserId
                : null
              const isExpanded = expandedId === item.id
              const canEditItem = item.scope === 'PERSONAL' || canWrite

              return (
                <li
                  key={item.id}
                  draggable={canEditItem}
                  onDragStart={() => {
                    if (canEditItem) setDraggedId(item.id)
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (!canEditItem || !draggedId || draggedId === item.id) return
                    const fromIdx = visibleItems.findIndex((x) => x.id === draggedId)
                    if (fromIdx >= 0) handleReorder(fromIdx, idx)
                    setDraggedId(null)
                  }}
                  onDragEnd={() => setDraggedId(null)}
                  className={cn(
                    'px-row-x py-2 transition-colors',
                    draggedId === item.id && 'bg-accent-soft/40 opacity-75',
                  )}
                >
                  <div className="flex items-center gap-inline">
                    <button
                      type="button"
                      disabled={!canEditItem}
                      onClick={() => handleToggleCheck(item)}
                      aria-pressed={item.isChecked}
                      aria-label={`${item.title} 체크`}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-stack text-left cursor-pointer disabled:cursor-default"
                    >
                      <span
                        className={cn(
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded-control transition-colors',
                          item.isChecked
                            ? 'bg-accent-solid text-on-accent'
                            : 'border-stroke border-line-strong bg-surface',
                        )}
                      >
                        {item.isChecked && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                      </span>
                      <span
                        className={cn(
                          'min-w-0 flex-1 break-words text-base',
                          item.isChecked
                            ? 'font-medium text-muted line-through'
                            : 'font-semibold text-text',
                        )}
                      >
                        {item.title}
                      </span>
                    </button>

                    {scope === 'SHARED' && assigneeName && (
                      <span className="shrink-0 rounded-full bg-surface-subtle px-2.5 py-0.5 text-xs font-semibold text-text-secondary">
                        {assigneeName}
                      </span>
                    )}

                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        aria-label={`${item.title} 댓글`}
                        aria-expanded={isExpanded}
                        title="댓글"
                        className={cn(
                          'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-surface-subtle cursor-pointer',
                          isExpanded ? 'text-accent bg-accent-soft' : 'text-text-secondary',
                        )}
                      >
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                      </button>
                      {canEditItem && (
                        <button
                          type="button"
                          onClick={() => setActionItem(item)}
                          aria-label={`${item.title} 작업 더보기`}
                          title="더보기"
                          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text cursor-pointer"
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <CommentSheet
                      entityType="checklist"
                      entityId={item.id}
                      title="준비물 댓글"
                    />
                  )}
                </li>
              )
            })}
          </ul>
        </Section>
      )}

      <BottomSheet
        open={actionItem !== null}
        onClose={() => setActionItem(null)}
        title={actionItem ? actionItem.title : '준비물 작업'}
      >
        {actionItem && (
          <div className="space-y-stack">
            <div className="grid grid-cols-2 gap-inline">
              <Button
                variant="outline"
                disabled={actionItemIndex <= 0}
                onClick={() => {
                  if (actionItemIndex > 0) {
                    void handleReorder(actionItemIndex, actionItemIndex - 1)
                    setActionItem(null)
                  }
                }}
              >
                <ArrowUp className="h-4 w-4" aria-hidden="true" />
                위로 이동
              </Button>
              <Button
                variant="outline"
                disabled={actionItemIndex < 0 || actionItemIndex >= visibleItems.length - 1}
                onClick={() => {
                  if (actionItemIndex >= 0 && actionItemIndex < visibleItems.length - 1) {
                    void handleReorder(actionItemIndex, actionItemIndex + 1)
                    setActionItem(null)
                  }
                }}
              >
                <ArrowDown className="h-4 w-4" aria-hidden="true" />
                아래로 이동
              </Button>
            </div>

            {actionItem.scope === 'SHARED' && (
              <div>
                <label htmlFor="action-checklist-assignee" className="mb-1 block text-xs font-bold text-text-secondary">
                  담당자 변경
                </label>
                <Select
                  id="action-checklist-assignee"
                  aria-label="담당자 변경"
                  value={actionItem.assigneeUserId ?? ''}
                  onChange={(e) =>
                    void handleChangeAssignee(actionItem, e.target.value || null)
                  }
                >
                  <option value="">담당자 미지정</option>
                  {participants.map((p) => (
                    <option key={p.userId} value={p.userId}>
                      {userNames[p.userId] || p.userId}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className="grid grid-cols-2 gap-inline pt-1">
              <Button variant="secondary" onClick={() => openEditChecklist(actionItem)}>
                <Pencil className="h-4 w-4" aria-hidden="true" />
                준비물 수정
              </Button>
              <Button
                variant="outline"
                onClick={() => void handleDelete(actionItem)}
                className="text-danger border-danger-border hover:bg-danger-soft"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                준비물 삭제
              </Button>
            </div>
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={editingItem !== null}
        onClose={closeEditChecklist}
        title="준비물 수정"
      >
        <form onSubmit={handleSaveEditChecklist} className="space-y-stack" noValidate>
          {editNotice && (
            <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">
              {editNotice}
            </p>
          )}
          {editError && (
            <p
              role="alert"
              className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
            >
              {editError}
            </p>
          )}
          <div>
            <label htmlFor="edit-checklist-title" className="mb-1 block text-sm font-bold text-text">
              준비물 이름
            </label>
            <Input
              id="edit-checklist-title"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="준비물 이름"
              aria-label="수정할 준비물 이름"
            />
          </div>
          {editingItem?.scope === 'SHARED' && (
            <div>
              <label htmlFor="edit-checklist-assignee" className="mb-1 block text-sm font-bold text-text">
                담당자
              </label>
              <Select
                id="edit-checklist-assignee"
                value={editAssignee}
                onChange={(e) => setEditAssignee(e.target.value)}
                aria-label="수정할 담당자"
              >
                <option value="">미지정</option>
                {participants.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {userNames[p.userId] || p.userId}
                  </option>
                ))}
              </Select>
            </div>
          )}
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={editSaving}>
              {editSaving ? '저장 중...' : '수정 저장'}
            </Button>
            <Button
              type="button"
              size="lg"
              variant="outline"
              disabled={editSaving}
              onClick={closeEditChecklist}
            >
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>
    </div>
  )
}
