import * as React from 'react'
import { useSearchParams } from 'react-router'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Megaphone,
  MoreHorizontal,
  Pin,
  PinOff,
  Plus,
  Trash2,
  Vote,
  X,
} from 'lucide-react'
import { AppShell } from '../../components/layout/AppShell'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select, Textarea } from '../../components/ui/input'
import { Section, SectionHeader, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  clearDoneFamilyTasks,
  closeFamilyPoll,
  createFamilyPoll,
  createFamilyTask,
  deleteFamilyPoll,
  deleteFamilyTask,
  type FamilyMemberItem,
  type FamilyPollItem,
  type FamilySummary,
  type FamilyTaskItem,
  type FamilyTaskKind,
  getCurrentUser,
  getFamilyTask,
  listFamilies,
  listFamilyMembers,
  listFamilyPolls,
  listFamilyTasks,
  reorderFamilyTask,
  toggleFamilyTask,
  updateFamily,
  updateFamilyTask,
  voteFamilyPoll,
} from '../../lib/api-client'
import { hasTasksFeature, toggleFeature } from '../../lib/family-features'
import { formatDateTimeWithWeekday, formatLongDateWithWeekday } from '../../lib/format-date'
import {
  dueDateStatus,
  filterFamilyTasks,
  partitionFamilyTasks,
  shouldReleaseTasksInitialLoading,
  validatePollOptions,
} from '../../../core/lib/tasks'
import { todayInKst } from '../../../core/lib/calendar'
import {
  assigneeDisplayLabel,
  assignableMembers,
  taskEditFormFromTask,
  taskEditFormIsPristine,
  taskSegmentFromParam,
} from '../../lib/tasks-helpers'
import { computeReorderTarget } from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'

type Segment = FamilyTaskKind

const SEGMENTS: Array<{ value: Segment; label: string }> = [
  { value: 'SHOPPING', label: '장보기' },
  { value: 'CHORE', label: '집안일' },
  { value: 'NOTICE', label: '공지·투표' },
]

const KIND_LABEL: Record<FamilyTaskKind, string> = {
  SHOPPING: '장보기',
  CHORE: '집안일',
  NOTICE: '공지',
}

export function TasksPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const familyParam = searchParams.get('familyId') || ''
  const tabParam = searchParams.get('tab')
  const [segment, setSegment] = React.useState<Segment>(() => taskSegmentFromParam(tabParam))

  // Notification links open /tasks?tab=notice; follow the param when it changes.
  React.useEffect(() => {
    if (tabParam) setSegment(taskSegmentFromParam(tabParam))
  }, [tabParam])

  const [families, setFamilies] = React.useState<FamilySummary[]>([])
  const [selectedId, setSelectedId] = React.useState('')
  const [tasks, setTasks] = React.useState<FamilyTaskItem[]>([])
  const [polls, setPolls] = React.useState<FamilyPollItem[]>([])
  const [members, setMembers] = React.useState<FamilyMemberItem[]>([])
  const [meId, setMeId] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [familiesInitialized, setFamiliesInitialized] = React.useState(false)
  const [loadError, setLoadError] = React.useState<string | null>(null)
  const [featureDisabled, setFeatureDisabled] = React.useState(false)
  const [membersError, setMembersError] = React.useState(false)
  const [actionError, setActionError] = React.useState<string | null>(null)
  const loadSeq = React.useRef(0)
  const [showDone, setShowDone] = React.useState<Partial<Record<Segment, boolean>>>({})
  const [enabling, setEnabling] = React.useState(false)

  const [quickTitle, setQuickTitle] = React.useState('')
  const [quickSubmitting, setQuickSubmitting] = React.useState(false)

  const [createKind, setCreateKind] = React.useState<FamilyTaskKind | null>(null)
  const [createTitle, setCreateTitle] = React.useState('')
  const [createNote, setCreateNote] = React.useState('')
  const [createAssignee, setCreateAssignee] = React.useState('')
  const [createDueDate, setCreateDueDate] = React.useState('')
  const [createPinned, setCreatePinned] = React.useState(false)
  const [createError, setCreateError] = React.useState<string | null>(null)
  const [createSaving, setCreateSaving] = React.useState(false)

  const [editingTask, setEditingTask] = React.useState<FamilyTaskItem | null>(null)
  const [editTitle, setEditTitle] = React.useState('')
  const [editNote, setEditNote] = React.useState('')
  const [editAssignee, setEditAssignee] = React.useState('')
  const [editDueDate, setEditDueDate] = React.useState('')
  const [editPinned, setEditPinned] = React.useState(false)
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editNotice, setEditNotice] = React.useState<string | null>(null)
  const [editSaving, setEditSaving] = React.useState(false)

  const [pollSheetOpen, setPollSheetOpen] = React.useState(false)
  const [pollQuestion, setPollQuestion] = React.useState('')
  const [pollOptions, setPollOptions] = React.useState<string[]>(['', ''])
  const [pollError, setPollError] = React.useState<string | null>(null)
  const [pollSaving, setPollSaving] = React.useState(false)

  const defaultFamily = React.useMemo(
    () => families.find((f) => hasTasksFeature(f.enabledFeatures)) ?? families[0] ?? null,
    [families],
  )
  const selectedFamily =
    families.find((f) => f.id === familyParam) ??
    families.find((f) => f.id === selectedId) ??
    defaultFamily
  const familyId = selectedFamily?.id ?? ''
  // Latest familyId for mutation handlers: a response that lands after a
  // family switch must not be applied to the new family's screen.
  const familyIdRef = React.useRef(familyId)
  familyIdRef.current = familyId

  const myRole = React.useMemo(
    () => members.find((m) => m.id === meId)?.role ?? null,
    [members, meId],
  )
  const canEdit = myRole === 'OWNER' || myRole === 'MEMBER'
  const isOwner = myRole === 'OWNER'
  const tasksEnabled = selectedFamily ? hasTasksFeature(selectedFamily.enabledFeatures) && !featureDisabled : false
  const editingMoveRange = React.useMemo(() => {
    if (!editingTask) return null
    const current = tasks.find((t) => t.id === editingTask.id) ?? editingTask
    const groups = partitionFamilyTasks(filterFamilyTasks(tasks, { kind: current.kind }))
    const list = current.isDone ? groups.done : groups.active
    return { index: list.findIndex((t) => t.id === current.id), count: list.length }
  }, [editingTask, tasks])

  const loadFamilies = React.useCallback(async (): Promise<FamilySummary[] | null> => {
    try {
      const [familyRows, me] = await Promise.all([listFamilies(), getCurrentUser().catch(() => null)])
      setFamilies(familyRows)
      setMeId(me?.id ?? null)
      return familyRows
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : '가족 목록을 불러오지 못했습니다.')
      return null
    }
  }, [])

  const loadData = React.useCallback(async (targetFamilyId: string) => {
    // A stale closure (e.g. a catch handler captured for the previous
    // family) must neither bump the sequence — which would steal it from
    // the current family's load — nor touch this screen at all.
    if (!targetFamilyId || familyIdRef.current !== targetFamilyId) return
    const seq = ++loadSeq.current
    setLoading(true)
    setLoadError(null)
    setFeatureDisabled(false)
    setMembersError(false)
    let membersFailed = false
    try {
      const [taskRows, pollRows, memberRows] = await Promise.all([
        listFamilyTasks(targetFamilyId),
        listFamilyPolls(targetFamilyId),
        listFamilyMembers(targetFamilyId).catch(() => {
          membersFailed = true
          return [] as FamilyMemberItem[]
        }),
      ])
      if (loadSeq.current !== seq) return
      setTasks(taskRows)
      setPolls(pollRows)
      setMembers(memberRows)
      setMembersError(membersFailed)
    } catch (err) {
      if (loadSeq.current !== seq) return
      if (err instanceof ApiError && err.code === 'FEATURE_DISABLED') {
        setFeatureDisabled(true)
        setTasks([])
        setPolls([])
        try {
          const fetchedMembers = await listFamilyMembers(targetFamilyId)
          if (loadSeq.current !== seq) return
          setMembers(fetchedMembers)
          setMembersError(false)
        } catch {
          if (loadSeq.current !== seq) return
          setMembers([])
          setMembersError(true)
        }
      } else {
        setLoadError(err instanceof ApiError ? err.message : '할 일 목록을 불러오지 못했습니다.')
      }
    } finally {
      if (loadSeq.current === seq) setLoading(false)
    }
  }, [])

  /** Reloads only when the handler's family is still the one on screen. */
  const reloadIfCurrent = React.useCallback(
    (targetFamilyId: string) => {
      if (familyIdRef.current === targetFamilyId) void loadData(targetFamilyId)
    },
    [loadData],
  )

  React.useEffect(() => {
    let cancelled = false
    void loadFamilies().then((rows) => {
      if (cancelled) return
      setFamiliesInitialized(true)
      // No family selected yet (load failed or the user belongs to none):
      // release the initial loading flag so ErrorState/EmptyState can render.
      if (
        shouldReleaseTasksInitialLoading({
          initialized: true,
          hasSelectedFamily: Boolean(rows?.length),
          failed: rows === null,
        })
      ) {
        setLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [loadFamilies])

  // Switching families drops the previous family's lists immediately, so a
  // slow response for the new family never shows the old family's rows.
  React.useEffect(() => {
    setTasks([])
    setPolls([])
    setMembers([])
    setMembersError(false)
    setLoadError(null)
    setFeatureDisabled(false)
    setEditingTask(null)
  }, [familyId])

  React.useEffect(() => {
    if (!familiesInitialized) return
    if (!familyId) {
      setLoading(false)
      return
    }
    void loadData(familyId)
  }, [familiesInitialized, familyId, loadData])

  async function handleRetryLoad() {
    setLoading(true)
    setLoadError(null)
    if (!familiesInitialized || !familyId) {
      const rows = await loadFamilies()
      setFamiliesInitialized(true)
      if (!rows?.length) setLoading(false)
      return
    }
    await loadData(familyId)
  }

  function changeFamily(nextId: string) {
    setSelectedId(nextId)
    const next = new URLSearchParams(searchParams)
    next.set('familyId', nextId)
    setSearchParams(next)
  }

  const memberName = React.useCallback(
    (userId: string | null) => {
      if (!userId) return null
      return members.find((m) => m.id === userId)?.name ?? null
    },
    [members],
  )

  async function handleEnableTasks() {
    if (!selectedFamily) return
    setEnabling(true)
    setActionError(null)
    const targetFamilyId = selectedFamily.id
    try {
      const updated = await updateFamily(targetFamilyId, {
        enabledFeatures: toggleFeature(selectedFamily.enabledFeatures, 'tasks', true),
        version: selectedFamily.version,
      })
      setFamilies((prev) => prev.map((f) => (f.id === updated.id ? updated : f)))
      if (familyIdRef.current !== targetFamilyId) return
      setFeatureDisabled(false)
      await loadData(targetFamilyId)
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '할 일 모듈을 켜지 못했습니다. (Owner 권한 필요)')
    } finally {
      setEnabling(false)
    }
  }

  async function handleQuickAdd(e: React.FormEvent) {
    e.preventDefault()
    const title = quickTitle.trim()
    if (!title || !familyId) return
    setQuickSubmitting(true)
    setActionError(null)
    const targetFamilyId = familyId
    try {
      const created = await createFamilyTask(targetFamilyId, { kind: 'SHOPPING', title })
      if (familyIdRef.current !== targetFamilyId) return
      setTasks((prev) => [...prev, created])
      setQuickTitle('')
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '장보기 항목을 추가하지 못했습니다.')
    } finally {
      setQuickSubmitting(false)
    }
  }

  async function handleToggle(task: FamilyTaskItem) {
    if (!canEdit) return
    setActionError(null)
    const optimisticDone = !task.isDone
    const targetFamilyId = familyId
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, isDone: optimisticDone } : t)))
    try {
      const updated = await toggleFamilyTask(targetFamilyId, task.id, task.version)
      if (familyIdRef.current !== targetFamilyId) return
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)))
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(
        err instanceof ApiError && err.status === 409
          ? '다른 곳에서 먼저 변경되었어요. 최신 상태로 새로고침했습니다.'
          : err instanceof ApiError
            ? err.message
            : '완료 상태를 변경하지 못했습니다.',
      )
      reloadIfCurrent(targetFamilyId)
    }
  }

  async function handleClearDone(kind: FamilyTaskKind, count: number) {
    if (!canEdit) return
    if (!window.confirm(`완료한 ${KIND_LABEL[kind]} ${count}개를 모두 지울까요?`)) return
    setActionError(null)
    const targetFamilyId = familyId
    try {
      await clearDoneFamilyTasks(targetFamilyId, kind)
      // The confirm count came from the family shown at click time; never
      // apply the local filter to a family the user has since switched to.
      if (familyIdRef.current !== targetFamilyId) return
      setTasks((prev) => prev.filter((t) => !(t.kind === kind && t.isDone)))
      setShowDone((prev) => ({ ...prev, [kind]: false }))
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '완료 항목을 비우지 못했습니다.')
    }
  }

  function openCreate(kind: FamilyTaskKind) {
    setCreateKind(kind)
    setCreateTitle('')
    setCreateNote('')
    setCreateAssignee('')
    setCreateDueDate('')
    setCreatePinned(false)
    setCreateError(null)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!createKind) return
    if (!createTitle.trim()) {
      setCreateError(`${KIND_LABEL[createKind]} 제목을 입력해 주세요.`)
      return
    }
    setCreateSaving(true)
    setCreateError(null)
    const targetFamilyId = familyId
    try {
      const created = await createFamilyTask(targetFamilyId, {
        kind: createKind,
        title: createTitle.trim(),
        note: createNote.trim() || null,
        assigneeUserId: createKind === 'CHORE' ? createAssignee || null : null,
        dueDate: createKind === 'CHORE' ? createDueDate || null : null,
        isPinned: createKind === 'NOTICE' ? createPinned : false,
      })
      if (familyIdRef.current !== targetFamilyId) return
      setTasks((prev) => [...prev, created])
      setCreateKind(null)
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setCreateError(err instanceof ApiError ? err.message : '추가하지 못했습니다.')
    } finally {
      setCreateSaving(false)
    }
  }

  function openEdit(task: FamilyTaskItem) {
    setEditingTask(task)
    setEditTitle(task.title)
    setEditNote(task.note ?? '')
    setEditAssignee(task.assigneeUserId ?? '')
    setEditDueDate(task.dueDate ?? '')
    setEditPinned(task.isPinned)
    setEditError(null)
    setEditNotice(null)
  }

  async function applyUpdatedTask(task: FamilyTaskItem) {
    setTasks((prev) => prev.map((t) => (t.id === task.id ? task : t)))
  }

  function currentEditFormValues() {
    return {
      title: editTitle,
      note: editNote,
      assigneeUserId: editAssignee,
      dueDate: editDueDate,
      isPinned: editPinned,
    }
  }

  /**
   * Syncs the sheet to the freshest server copy after a 409: the version
   * (and list row) always move forward so a retry can succeed, but form
   * fields are only overwritten when the user has no unsaved edits —
   * otherwise their input is kept and they are told via notice instead.
   * Returns true when the form was pristine and got synced.
   */
  function syncEditingTaskFromFresh(fresh: FamilyTaskItem): boolean {
    const pristine = editingTask
      ? taskEditFormIsPristine(editingTask, currentEditFormValues())
      : true
    setEditingTask(fresh)
    setTasks((prev) => prev.map((t) => (t.id === fresh.id ? fresh : t)))
    if (pristine) {
      const form = taskEditFormFromTask(fresh)
      setEditTitle(form.title)
      setEditNote(form.note)
      setEditAssignee(form.assigneeUserId)
      setEditDueDate(form.dueDate)
      setEditPinned(form.isPinned)
    }
    return pristine
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editingTask) return
    if (!editTitle.trim()) {
      setEditError('제목을 입력해 주세요.')
      return
    }
    setEditSaving(true)
    setEditError(null)
    setEditNotice(null)
    const targetFamilyId = familyId
    // A departed/VIEWER assignee kept unchanged must not be re-sent: the
    // server would reject it and block unrelated edits. Omitting the field
    // keeps the stored assignee; picking a current member or 미지정 sends it.
    const assigneeStillAssignable =
      !editAssignee || assignableMembers(members).some((m) => m.id === editAssignee)
    try {
      const updated = await updateFamilyTask(targetFamilyId, editingTask.id, {
        version: editingTask.version,
        title: editTitle.trim(),
        note: editNote.trim() || null,
        // Non-CHORE tasks have no assignee control in this form: omit the
        // field entirely so the stored value is kept server-side and a
        // legacy (e.g. VIEWER) assignee never blocks saving.
        ...(editingTask.kind === 'CHORE'
          ? assigneeStillAssignable
            ? { assigneeUserId: editAssignee || null }
            : {}
          : {}),
        dueDate: editingTask.kind === 'CHORE' ? editDueDate || null : editingTask.dueDate,
        isPinned: editingTask.kind === 'NOTICE' ? editPinned : false,
      })
      if (familyIdRef.current !== targetFamilyId) return
      await applyUpdatedTask(updated)
      setEditingTask(null)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const fresh = await getFamilyTask(targetFamilyId, editingTask.id).catch(() => null)
        if (familyIdRef.current !== targetFamilyId) return
        if (fresh) {
          const pristine = syncEditingTaskFromFresh(fresh)
          setEditNotice(
            pristine
              ? '다른 곳에서 먼저 변경되었어요. 최신 내용으로 다시 저장해 주세요.'
              : '다른 곳에서 먼저 변경되었어요. 작성 중인 내용은 그대로 두고 버전만 최신 상태로 맞췄습니다. 확인 후 저장해 주세요.',
          )
          return
        }
        setEditingTask(null)
        setActionError('다른 곳에서 삭제되어 목록을 새로고침했습니다.')
        reloadIfCurrent(targetFamilyId)
      } else {
        if (familyIdRef.current !== targetFamilyId) return
        setEditError(err instanceof ApiError ? err.message : '저장하지 못했습니다.')
      }
    } finally {
      setEditSaving(false)
    }
  }

  async function handleDeleteEditing() {
    if (!editingTask) return
    if (!window.confirm('이 항목을 삭제할까요?')) return
    setEditSaving(true)
    setEditError(null)
    const targetFamilyId = familyId
    try {
      await deleteFamilyTask(targetFamilyId, editingTask.id, editingTask.version)
      if (familyIdRef.current !== targetFamilyId) return
      setTasks((prev) => prev.filter((t) => t.id !== editingTask.id))
      setEditingTask(null)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Refresh the version so pressing delete again can succeed instead
        // of repeating the same stale 409 forever.
        const fresh = await getFamilyTask(targetFamilyId, editingTask.id).catch(() => null)
        if (familyIdRef.current !== targetFamilyId) return
        if (fresh) {
          syncEditingTaskFromFresh(fresh)
          setEditNotice('다른 곳에서 먼저 변경되었어요. 최신 상태로 다시 삭제할 수 있습니다.')
          return
        }
        setEditingTask(null)
        setActionError('다른 곳에서 삭제되어 목록을 새로고침했습니다.')
        reloadIfCurrent(targetFamilyId)
        return
      }
      if (familyIdRef.current !== targetFamilyId) return
      setEditError(err instanceof ApiError ? err.message : '삭제하지 못했습니다.')
    } finally {
      setEditSaving(false)
    }
  }

  async function handleMove(task: FamilyTaskItem, direction: -1 | 1) {
    const current = tasks.find((t) => t.id === task.id) ?? task
    // Anchor within the same on-screen group (active vs done) the user sees,
    // so a completed item sitting between two active ones cannot swallow the move.
    const groups = partitionFamilyTasks(filterFamilyTasks(tasks, { kind: current.kind }))
    const list = current.isDone ? groups.done : groups.active
    const index = list.findIndex((t) => t.id === current.id)
    const target = computeReorderTarget(list, index, index + direction)
    if (!target) return
    setActionError(null)
    const targetFamilyId = familyId
    try {
      const updated = await reorderFamilyTask(targetFamilyId, {
        taskId: current.id,
        version: current.version,
        ...(target.beforeId ? { beforeId: target.beforeId } : {}),
        ...(target.afterId ? { afterId: target.afterId } : {}),
      })
      if (familyIdRef.current !== targetFamilyId) return
      await applyUpdatedTask(updated)
      // Keep the sheet open for consecutive moves, with the fresh version.
      setEditingTask(updated)
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const fresh = await getFamilyTask(targetFamilyId, current.id).catch(() => null)
        if (familyIdRef.current !== targetFamilyId) return
        if (fresh) {
          const pristine = syncEditingTaskFromFresh(fresh)
          setEditNotice(
            pristine
              ? '다른 곳에서 먼저 변경되었어요. 최신 내용으로 다시 시도해 주세요.'
              : '다른 곳에서 먼저 변경되었어요. 작성 중인 내용은 그대로 두고 버전만 최신 상태로 맞췄습니다. 확인 후 다시 시도해 주세요.',
          )
          return
        }
        setEditingTask(null)
        setActionError('다른 곳에서 삭제되어 목록을 새로고침했습니다.')
        reloadIfCurrent(targetFamilyId)
        return
      }
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '순서를 변경하지 못했습니다.')
      reloadIfCurrent(targetFamilyId)
    }
  }

  async function handleTogglePin(task: FamilyTaskItem) {
    if (!canEdit) return
    setActionError(null)
    const targetFamilyId = familyId
    try {
      const updated = await updateFamilyTask(targetFamilyId, task.id, {
        version: task.version,
        isPinned: !task.isPinned,
      })
      if (familyIdRef.current !== targetFamilyId) return
      await applyUpdatedTask(updated)
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '고정 상태를 변경하지 못했습니다.')
      reloadIfCurrent(targetFamilyId)
    }
  }

  async function handleVote(poll: FamilyPollItem, optionId: string) {
    if (!canEdit || poll.status !== 'OPEN') return
    setActionError(null)
    const targetFamilyId = familyId
    try {
      const updated = await voteFamilyPoll(targetFamilyId, poll.id, optionId)
      if (familyIdRef.current !== targetFamilyId) return
      if (updated) setPolls((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '투표하지 못했습니다.')
      reloadIfCurrent(targetFamilyId)
    }
  }

  async function handleClosePoll(poll: FamilyPollItem) {
    setActionError(null)
    const targetFamilyId = familyId
    try {
      const updated = await closeFamilyPoll(targetFamilyId, poll.id)
      if (familyIdRef.current !== targetFamilyId) return
      if (updated) setPolls((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '투표를 마감하지 못했습니다.')
    }
  }

  async function handleDeletePoll(poll: FamilyPollItem) {
    if (!window.confirm('이 투표를 삭제할까요? 투표 기록도 함께 지워집니다.')) return
    setActionError(null)
    const targetFamilyId = familyId
    try {
      await deleteFamilyPoll(targetFamilyId, poll.id)
      if (familyIdRef.current !== targetFamilyId) return
      setPolls((prev) => prev.filter((p) => p.id !== poll.id))
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setActionError(err instanceof ApiError ? err.message : '투표를 삭제하지 못했습니다.')
    }
  }

  async function handleCreatePoll(e: React.FormEvent) {
    e.preventDefault()
    const validation = validatePollOptions(pollOptions)
    if (!pollQuestion.trim()) {
      setPollError('질문을 입력해 주세요.')
      return
    }
    if (!validation.ok) {
      setPollError(
        validation.reason === 'too_few'
          ? '선택지는 최소 2개가 필요합니다.'
          : validation.reason === 'too_many'
            ? '선택지는 최대 6개까지 가능합니다.'
            : validation.reason === 'empty'
              ? '빈 선택지는 입력할 수 없습니다.'
              : '같은 선택지를 중복해서 입력할 수 없습니다.',
      )
      return
    }
    setPollSaving(true)
    setPollError(null)
    const targetFamilyId = familyId
    try {
      const created = await createFamilyPoll(targetFamilyId, {
        question: pollQuestion.trim(),
        options: validation.options,
      })
      if (familyIdRef.current !== targetFamilyId) return
      setPolls((prev) => [created, ...prev])
      setPollSheetOpen(false)
      setPollQuestion('')
      setPollOptions(['', ''])
    } catch (err) {
      if (familyIdRef.current !== targetFamilyId) return
      setPollError(err instanceof ApiError ? err.message : '투표를 만들지 못했습니다.')
    } finally {
      setPollSaving(false)
    }
  }

  const today = todayInKst()

  function dueBadge(task: FamilyTaskItem) {
    if (!task.dueDate) return null
    const status = dueDateStatus(task.dueDate, today)
    const label =
      status === 'overdue'
        ? `기한 지남 · ${formatLongDateWithWeekday(task.dueDate)}`
        : status === 'today'
          ? `오늘까지 · ${formatLongDateWithWeekday(task.dueDate)}`
          : status === 'tomorrow'
            ? `내일 · ${formatLongDateWithWeekday(task.dueDate)}`
            : formatLongDateWithWeekday(task.dueDate)
    return (
      <Badge variant={status === 'overdue' || status === 'today' ? 'danger' : status === 'tomorrow' ? 'warn' : 'default'}>
        {label}
      </Badge>
    )
  }

  function renderToggleRow(task: FamilyTaskItem, subtitle?: React.ReactNode) {
    return (
      <li key={task.id} className="px-row-x py-2">
        <div className="flex items-center gap-inline">
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => void handleToggle(task)}
            aria-pressed={task.isDone}
            aria-label={`${task.title} 완료 토글`}
            className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-stack text-left disabled:cursor-default"
          >
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-control transition-colors',
                task.isDone ? 'bg-accent-solid text-on-accent' : 'border-stroke border-line-strong bg-surface',
              )}
            >
              {task.isDone && <Check className="h-4 w-4" aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  'block break-words text-base',
                  task.isDone ? 'font-medium text-muted line-through' : 'font-semibold text-text',
                )}
              >
                {task.title}
              </span>
              {subtitle}
            </span>
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openEdit(task)}
              aria-label={`${task.title} 수정`}
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text"
            >
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
      </li>
    )
  }

  function renderDoneSection(kind: FamilyTaskKind, doneTasks: FamilyTaskItem[]) {
    if (!doneTasks.length) return null
    const expanded = Boolean(showDone[kind])
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-inline px-1">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setShowDone((prev) => ({ ...prev, [kind]: !expanded }))}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 text-sm font-bold text-text-secondary"
          >
            완료한 {KIND_LABEL[kind]} {doneTasks.length}개 {expanded ? '접기' : '펼치기'}
          </button>
          {canEdit && (
            <Button variant="ghost" size="sm" onClick={() => void handleClearDone(kind, doneTasks.length)}>
              완료 비우기
            </Button>
          )}
        </div>
        {expanded && (
          <Section>
            <ul className="divide-stroke">{doneTasks.map((t) => renderToggleRow(t))}</ul>
          </Section>
        )}
      </div>
    )
  }

  function renderShopping() {
    const { active, done } = partitionFamilyTasks(filterFamilyTasks(tasks, { kind: 'SHOPPING' }))
    return (
      <div className="space-y-section-gap pb-28">
        {active.length === 0 && done.length === 0 ? (
          <EmptyState title="장보기 목록이 비어 있습니다" description="아래 입력창에 필요한 물건을 적어 보세요." />
        ) : (
          <>
            {active.length > 0 && (
              <Section>
                <ul className="divide-stroke">{active.map((t) => renderToggleRow(t))}</ul>
              </Section>
            )}
            {renderDoneSection('SHOPPING', done)}
          </>
        )}
      </div>
    )
  }

  function renderChores() {
    const { active, done } = partitionFamilyTasks(filterFamilyTasks(tasks, { kind: 'CHORE' }))
    return (
      <div className="space-y-section-gap pb-28">
        {active.length === 0 && done.length === 0 ? (
          <EmptyState title="등록된 집안일이 없습니다" description="새 집안일을 추가하고 담당자와 기한을 정해 보세요." />
        ) : (
          <>
            {active.length > 0 && (
              <Section>
                <ul className="divide-stroke">
                  {active.map((t) => {
                    const assignee = assigneeDisplayLabel(t.assigneeUserId, members)
                    return renderToggleRow(
                      t,
                      <span className="mt-1 flex flex-wrap items-center gap-inline">
                        {assignee && <Badge variant="accent">{assignee}</Badge>}
                        {dueBadge(t)}
                        {!t.assigneeUserId && !t.dueDate && <span className="text-xs text-muted">담당자 미지정</span>}
                      </span>,
                    )
                  })}
                </ul>
              </Section>
            )}
            {renderDoneSection('CHORE', done)}
          </>
        )}
      </div>
    )
  }

  function renderNoticesAndPolls() {
    const notices = filterFamilyTasks(tasks, { kind: 'NOTICE' })
    return (
      <div className="space-y-section-gap pb-36">
        <div className="space-y-2">
          <SectionHeader
            title="공지"
            description="고정한 공지가 맨 위에 표시됩니다."
          />
          {notices.length === 0 ? (
            <EmptyState title="등록된 공지가 없습니다" description="가족에게 전할 소식을 공지로 남겨 보세요." />
          ) : (
            <div className="space-y-stack">
              {notices.map((task) => (
                <Section key={task.id} bordered={task.isPinned} className={cn(task.isPinned && 'border-accent-border bg-accent-soft/40')}>
                  <div className="px-row-x py-row-y">
                    <div className="flex items-start justify-between gap-inline">
                      <h3 className="flex min-w-0 flex-1 break-words text-base font-extrabold text-text">
                        {task.isPinned && <Pin className="mr-1 mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />}
                        {task.title}
                      </h3>
                      {canEdit && (
                        <div className="flex shrink-0 items-center">
                          <button
                            type="button"
                            onClick={() => void handleTogglePin(task)}
                            aria-pressed={task.isPinned}
                            aria-label={task.isPinned ? `${task.title} 고정 해제` : `${task.title} 고정`}
                            className={cn(
                              'inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-control hover:bg-surface-subtle',
                              task.isPinned ? 'text-accent' : 'text-text-secondary',
                            )}
                          >
                            {task.isPinned ? <PinOff className="h-5 w-5" aria-hidden="true" /> : <Pin className="h-5 w-5" aria-hidden="true" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(task)}
                            aria-label={`${task.title} 수정`}
                            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-control text-text-secondary hover:bg-surface-subtle hover:text-text"
                          >
                            <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                    {task.note && <p className="mt-1 break-words whitespace-pre-wrap text-sm text-text-secondary">{task.note}</p>}
                    <p className="mt-2 text-xs font-medium text-muted">
                      {memberName(task.createdBy) ?? '가족'} · {formatDateTimeWithWeekday(task.createdAt)}
                    </p>
                  </div>
                </Section>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <SectionHeader title="간단 투표" description="한 사람당 한 표, 언제든 바꿀 수 있습니다." />
          {polls.length === 0 ? (
            <EmptyState title="진행 중인 투표가 없습니다" description="가족 의견을 빠르게 물어보고 싶을 때 투표를 만들어 보세요." />
          ) : (
            <div className="space-y-stack">
              {polls.map((poll) => {
                const canManage = canEdit && (isOwner || poll.createdBy === meId)
                return (
                  <Section key={poll.id} bordered>
                    <div className="px-row-x py-row-y">
                      <div className="flex items-start justify-between gap-inline">
                        <h3 className="min-w-0 flex-1 break-words text-base font-extrabold text-text">{poll.question}</h3>
                        <Badge variant={poll.status === 'OPEN' ? 'success' : 'default'}>
                          {poll.status === 'OPEN' ? '투표 중' : '마감됨'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs font-medium text-muted">
                        {memberName(poll.createdBy) ?? '가족'} · {formatDateTimeWithWeekday(poll.createdAt)}
                        {poll.closedAt ? ` · 마감 ${formatDateTimeWithWeekday(poll.closedAt)}` : ''}
                      </p>
                      <div className="mt-3 space-y-2">
                        {poll.options.map((option) => {
                          const mine = poll.myOptionId === option.id
                          const percent = poll.totalVotes > 0 ? Math.round((option.votes / poll.totalVotes) * 100) : 0
                          return (
                            <button
                              key={option.id}
                              type="button"
                              disabled={!canEdit || poll.status !== 'OPEN'}
                              aria-pressed={mine}
                              onClick={() => void handleVote(poll, option.id)}
                              className={cn(
                                'relative w-full overflow-hidden rounded-control border-stroke px-3.5 py-2 text-left transition-colors',
                                mine ? 'border-accent-border bg-accent-soft' : 'border-line bg-surface',
                                poll.status === 'OPEN' && canEdit && 'cursor-pointer hover:border-accent-border',
                              )}
                            >
                              <span
                                className="absolute inset-y-0 left-0 bg-accent/10"
                                style={{ width: `${percent}%` }}
                                aria-hidden="true"
                              />
                              <span className="relative flex min-h-[28px] items-center justify-between gap-inline">
                                <span className={cn('flex min-w-0 items-center gap-inline text-base', mine ? 'font-extrabold text-accent' : 'font-semibold text-text')}>
                                  {mine && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                                  <span className="break-words">{option.label}</span>
                                </span>
                                <span className="shrink-0 text-sm font-bold text-text-secondary tabular-nums">
                                  {option.votes}표 · {percent}%
                                </span>
                              </span>
                            </button>
                          )
                        })}
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-inline">
                        <span className="text-xs font-semibold text-muted">총 {poll.totalVotes}표{poll.myOptionId ? ' · 내 선택 완료' : ''}</span>
                        {canManage && (
                          <span className="flex items-center gap-inline">
                            {poll.status === 'OPEN' && (
                              <Button variant="outline" size="sm" onClick={() => void handleClosePoll(poll)}>
                                마감하기
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleDeletePoll(poll)}
                              className="text-danger hover:bg-danger-soft"
                              aria-label="투표 삭제"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </Button>
                          </span>
                        )}
                      </div>
                    </div>
                  </Section>
                )
              })}
            </div>
          )}
        </div>
      </div>
    )
  }

  const showFamilyDisabled = Boolean(selectedFamily && !tasksEnabled)

  return (
    <AppShell title="할 일">
      <div className="space-y-section-gap">
        {families.length > 1 ? (
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="tasks-family">
              가족 선택
            </label>
            <Select
              id="tasks-family"
              value={familyId}
              onChange={(e) => changeFamily(e.target.value)}
              aria-label="가족 선택"
            >
              {families.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} {!hasTasksFeature(f.enabledFeatures) ? '(할 일 모듈 비활성)' : ''}
                </option>
              ))}
            </Select>
          </div>
        ) : selectedFamily ? (
          <p className="text-sm font-bold text-text-secondary">{selectedFamily.name}</p>
        ) : null}

        <SegmentedControl
          ariaLabel="할 일 종류"
          value={segment}
          onChange={setSegment}
          options={SEGMENTS}
          fullWidth
        />

        {actionError && (
          <Section bordered role="alert" className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
            {actionError}
          </Section>
        )}

        {membersError && !loading && (
          <Section bordered role="alert" className="border-warn-border bg-warn-soft px-row-x py-3 text-sm font-medium text-warn">
            구성원 목록을 불러오지 못해 권한과 이름을 표시할 수 없습니다. 새로고침으로 다시 시도해 주세요.
          </Section>
        )}

        {loading ? (
          <LoadingState message="할 일을 불러오는 중입니다..." />
        ) : loadError ? (
          <ErrorState message={loadError} onRetry={() => void handleRetryLoad()} />
        ) : !selectedFamily ? (
          <EmptyState title="소속된 가족이 없습니다" description="가족을 만든 뒤 할 일 목록을 시작해 보세요." />
        ) : showFamilyDisabled ? (
          <Section bordered className="border-warn-border bg-warn-soft px-row-x py-4">
            <p className="text-sm font-semibold text-warn">이 가족의 할 일 모듈이 꺼져 있습니다.</p>
            <p className="mt-1 text-sm text-text-secondary">Owner가 가족 상세 설정에서 할 일 모듈을 켤 수 있습니다.</p>
            {isOwner && (
              <Button className="mt-3" onClick={() => void handleEnableTasks()} disabled={enabling}>
                {enabling ? '켜는 중...' : '할 일 모듈 켜기'}
              </Button>
            )}
          </Section>
        ) : (
          <>
            {!canEdit && members.length > 0 && (
              <p className="px-1 text-sm font-medium text-text-secondary">열람 권한이라 할 일을 수정할 수 없습니다.</p>
            )}
            {segment === 'SHOPPING' && renderShopping()}
            {segment === 'CHORE' && renderChores()}
            {segment === 'NOTICE' && renderNoticesAndPolls()}
          </>
        )}
      </div>

      {/* Thumb-reachable fixed action bar (above the bottom navigation) */}
      {!loading && !loadError && selectedFamily && tasksEnabled && canEdit && (
        <div className="fixed inset-x-0 bottom-[calc(58px+env(safe-area-inset-bottom)+8px)] z-20">
          <div className="mx-auto w-full max-w-2xl px-page-x">
            {segment === 'SHOPPING' ? (
              <form onSubmit={handleQuickAdd} className="flex items-center gap-inline rounded-container border-stroke border-line bg-surface p-2 shadow-float">
                <Input
                  value={quickTitle}
                  onChange={(e) => setQuickTitle(e.target.value)}
                  placeholder="장보기 항목 추가 (예: 우유)"
                  aria-label="장보기 항목"
                  className="min-h-[48px] flex-1"
                />
                <Button type="submit" size="lg" disabled={quickSubmitting || !quickTitle.trim()} className="shrink-0" aria-label="장보기 추가">
                  <Plus className="h-5 w-5" aria-hidden="true" />
                  추가
                </Button>
              </form>
            ) : segment === 'CHORE' ? (
              <Button size="lg" className="w-full shadow-float" onClick={() => openCreate('CHORE')}>
                <Plus className="h-5 w-5" aria-hidden="true" />
                새 집안일 추가
              </Button>
            ) : (
              <div className="grid grid-cols-2 gap-inline">
                <Button size="lg" className="shadow-float" onClick={() => openCreate('NOTICE')}>
                  <Megaphone className="h-5 w-5" aria-hidden="true" />
                  공지 쓰기
                </Button>
                <Button variant="secondary" size="lg" className="shadow-float" onClick={() => setPollSheetOpen(true)}>
                  <Vote className="h-5 w-5" aria-hidden="true" />
                  투표 만들기
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <BottomSheet
        open={createKind !== null}
        onClose={() => {
          if (!createSaving) setCreateKind(null)
        }}
        title={createKind === 'NOTICE' ? '공지 쓰기' : '새 집안일'}
      >
        <form onSubmit={handleCreate} className="space-y-stack" noValidate>
          {createError && (
            <p role="alert" className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
              {createError}
            </p>
          )}
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="create-task-title">
              {createKind === 'NOTICE' ? '공지 제목' : '집안일 이름'}
            </label>
            <Input
              id="create-task-title"
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
              placeholder={createKind === 'NOTICE' ? '예: 주말에 김장합니다' : '예: 화장실 청소'}
              aria-label={createKind === 'NOTICE' ? '공지 제목' : '집안일 이름'}
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="create-task-note">
              메모 (선택)
            </label>
            <Textarea id="create-task-note" value={createNote} onChange={(e) => setCreateNote(e.target.value)} placeholder="자세한 내용" />
          </div>
          {createKind === 'CHORE' && (
            <>
              <div>
                <label className="mb-1 block text-sm font-bold text-text" htmlFor="create-task-assignee">
                  담당자
                </label>
                <Select id="create-task-assignee" value={createAssignee} onChange={(e) => setCreateAssignee(e.target.value)} aria-label="담당자">
                  <option value="">미지정</option>
                  {assignableMembers(members).map((m) => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-bold text-text" htmlFor="create-task-due">
                  기한 (선택)
                </label>
                <Input id="create-task-due" type="date" value={createDueDate} onChange={(e) => setCreateDueDate(e.target.value)} aria-label="기한" />
                {createDueDate && <p className="mt-1 text-xs font-medium text-text-secondary">{formatLongDateWithWeekday(createDueDate)}</p>}
              </div>
            </>
          )}
          {createKind === 'NOTICE' && (
            <label className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text">
              <input
                type="checkbox"
                checked={createPinned}
                onChange={(e) => setCreatePinned(e.target.checked)}
                className="h-5 w-5 shrink-0 accent-accent"
                aria-label="공지에 고정하기"
              />
              맨 위에 고정하기
            </label>
          )}
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={createSaving}>
              {createSaving ? '추가 중...' : '추가하기'}
            </Button>
            <Button type="button" variant="outline" size="lg" disabled={createSaving} onClick={() => setCreateKind(null)}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={editingTask !== null}
        onClose={() => {
          if (!editSaving) setEditingTask(null)
        }}
        title={editingTask ? `${KIND_LABEL[editingTask.kind]} 수정` : '수정'}
      >
        {editingTask && (
          <form onSubmit={handleSaveEdit} className="space-y-stack" noValidate>
            {editNotice && (
              <p className="rounded-control border-stroke border-warn-border bg-warn-soft p-3 text-sm font-medium text-warn">{editNotice}</p>
            )}
            {editError && (
              <p role="alert" className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
                {editError}
              </p>
            )}
            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="edit-task-title">제목</label>
              <Input id="edit-task-title" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} aria-label="제목" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-bold text-text" htmlFor="edit-task-note">메모 (선택)</label>
              <Textarea id="edit-task-note" value={editNote} onChange={(e) => setEditNote(e.target.value)} placeholder="자세한 내용" />
            </div>
            {editingTask.kind === 'CHORE' && (
              <>
                <div>
                  <label className="mb-1 block text-sm font-bold text-text" htmlFor="edit-task-assignee">담당자</label>
                  <Select id="edit-task-assignee" value={editAssignee} onChange={(e) => setEditAssignee(e.target.value)} aria-label="담당자">
                    <option value="">미지정</option>
                    {editAssignee && !assignableMembers(members).some((m) => m.id === editAssignee) && (
                      <option value={editAssignee}>{memberName(editAssignee) ?? '(탈퇴한 구성원)'}</option>
                    )}
                    {assignableMembers(members).map((m) => (
                      <option key={m.id} value={m.id}>{m.name}</option>
                    ))}
                  </Select>
                </div>
                <div>
                  <label className="mb-1 block text-sm font-bold text-text" htmlFor="edit-task-due">기한 (선택)</label>
                  <Input id="edit-task-due" type="date" value={editDueDate} onChange={(e) => setEditDueDate(e.target.value)} aria-label="기한" />
                  {editDueDate && <p className="mt-1 text-xs font-medium text-text-secondary">{formatLongDateWithWeekday(editDueDate)}</p>}
                </div>
              </>
            )}
            {editingTask.kind === 'NOTICE' && (
              <label className="flex min-h-[44px] cursor-pointer items-center gap-inline text-base font-semibold text-text">
                <input
                  type="checkbox"
                  checked={editPinned}
                  onChange={(e) => setEditPinned(e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-accent"
                  aria-label="공지에 고정하기"
                />
                맨 위에 고정하기
              </label>
            )}
            {editingTask.kind !== 'NOTICE' && (
              <div className="grid grid-cols-2 gap-inline">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!editingMoveRange || editingMoveRange.index <= 0}
                  onClick={() => void handleMove(editingTask, -1)}
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" /> 위로 이동
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!editingMoveRange || editingMoveRange.index < 0 || editingMoveRange.index >= editingMoveRange.count - 1}
                  onClick={() => void handleMove(editingTask, 1)}
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" /> 아래로 이동
                </Button>
              </div>
            )}
            <div className="flex gap-inline pt-1">
              <Button type="submit" size="lg" className="flex-1" disabled={editSaving}>
                {editSaving ? '저장 중...' : '저장하기'}
              </Button>
              <Button type="button" variant="outline" size="lg" disabled={editSaving} onClick={() => setEditingTask(null)}>
                취소
              </Button>
            </div>
            <Button
              type="button"
              variant="ghost"
              className="w-full text-danger hover:bg-danger-soft"
              disabled={editSaving}
              onClick={() => void handleDeleteEditing()}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" /> 삭제하기
            </Button>
          </form>
        )}
      </BottomSheet>

      <BottomSheet
        open={pollSheetOpen}
        onClose={() => {
          if (!pollSaving) setPollSheetOpen(false)
        }}
        title="새 투표 만들기"
      >
        <form onSubmit={handleCreatePoll} className="space-y-stack" noValidate>
          {pollError && (
            <p role="alert" className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger">
              {pollError}
            </p>
          )}
          <div>
            <label className="mb-1 block text-sm font-bold text-text" htmlFor="poll-question">질문</label>
            <Textarea id="poll-question" value={pollQuestion} onChange={(e) => setPollQuestion(e.target.value)} placeholder="예: 주말에 무엇을 먹을까요?" />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-bold text-text">선택지 (2~6개)</p>
            {pollOptions.map((label, index) => (
              <div key={index} className="flex items-center gap-inline">
                <Input
                  value={label}
                  onChange={(e) => setPollOptions((prev) => prev.map((v, i) => (i === index ? e.target.value : v)))}
                  placeholder={`선택지 ${index + 1}`}
                  aria-label={`선택지 ${index + 1}`}
                  className="flex-1"
                />
                {pollOptions.length > 2 && (
                  <button
                    type="button"
                    aria-label={`선택지 ${index + 1} 제거`}
                    onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== index))}
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-control text-danger hover:bg-danger-soft"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
            {pollOptions.length < 6 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPollOptions((prev) => [...prev, ''])}
              >
                <Plus className="h-4 w-4" aria-hidden="true" /> 선택지 추가
              </Button>
            )}
          </div>
          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={pollSaving}>
              {pollSaving ? '만드는 중...' : '투표 만들기'}
            </Button>
            <Button type="button" variant="outline" size="lg" disabled={pollSaving} onClick={() => setPollSheetOpen(false)}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>
    </AppShell>
  )
}
