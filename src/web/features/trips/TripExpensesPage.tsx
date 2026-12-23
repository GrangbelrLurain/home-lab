import * as React from 'react'
import {
  Check,
  Copy,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  PiggyBank,
  Plus,
  Share2,
  Trash2,
  Users,
  Wallet,
} from 'lucide-react'
import { splitEvenly } from '../../../core/lib/settlement'
import { CommentSheet } from '../../components/comments/CommentSheet'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Badge } from '../../components/ui/badge'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { ListRow, Section, SectionHeader, SegmentedControl } from '../../components/ui/section'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/states'
import {
  ApiError,
  type ExpenseItem,
  type PoolContributionItem,
  type SettlementResponse,
  createPoolContribution,
  deleteExpense,
  getSettlement,
  listExpenses,
  listPoolContributions,
  updateExpense,
} from '../../lib/api-client'
import { formatSpentDateWithWeekday } from '../../lib/format-date'
import { copyShareText, shareViaKakaoOrCopy } from '../../lib/kakao-share'
import {
  formatCurrency,
  formatSettlementSummary,
  getVersionedUpdateErrorMessage,
  validateExpenseForm,
} from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'
import { QuickExpenseSheet } from './QuickExpenseSheet'
import { useTripContext } from './TripLayout'
import { useRegisterDirectAdd } from './trip-direct-add'

const EXPENSE_CATEGORIES = ['식비', '교통', '숙박', '관광', '쇼핑', '기타'] as const

export function TripExpensesPage() {
  const { trip, participants, userNames, familyNames, currentUser, canWrite, dataRevision } =
    useTripContext()

  const [expenses, setExpenses] = React.useState<ExpenseItem[]>([])
  const [contributions, setContributions] = React.useState<PoolContributionItem[]>([])
  const [settlement, setSettlement] = React.useState<SettlementResponse | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState<string | null>(null)
  const [actionError, setActionError] = React.useState<string | null>(null)

  const [showPoolForm, setShowPoolForm] = React.useState(false)
  const [poolAmount, setPoolAmount] = React.useState('')
  const [poolSubmitting, setPoolSubmitting] = React.useState(false)

  const [expandedId, setExpandedId] = React.useState<string | null>(null)
  const [shareFeedback, setShareFeedback] = React.useState<string | null>(null)
  const [showQuickSheet, setShowQuickSheet] = React.useState(false)
  const [actionExpense, setActionExpense] = React.useState<ExpenseItem | null>(null)

  const [editingExpense, setEditingExpense] = React.useState<ExpenseItem | null>(null)
  const [editTitle, setEditTitle] = React.useState('')
  const [editCategory, setEditCategory] = React.useState<string>('식비')
  const [editPaidByUserId, setEditPaidByUserId] = React.useState('')
  const [editAmount, setEditAmount] = React.useState('')
  const [editPoolCoveredInput, setEditPoolCoveredInput] = React.useState('0')
  const [editSplitMode, setEditSplitMode] = React.useState<'EVEN' | 'CUSTOM'>('EVEN')
  const [editCustomSplits, setEditCustomSplits] = React.useState<Record<string, string>>({})
  const [editErrors, setEditErrors] = React.useState<Record<string, string>>({})
  const [editError, setEditError] = React.useState<string | null>(null)
  const [editNotice, setEditNotice] = React.useState<string | null>(null)
  const [editSaving, setEditSaving] = React.useState(false)

  const [deletingExpense, setDeletingExpense] = React.useState<ExpenseItem | null>(null)
  const [deleteError, setDeleteError] = React.useState<string | null>(null)
  const [deleteSaving, setDeleteSaving] = React.useState(false)

  useRegisterDirectAdd(canWrite ? () => setShowQuickSheet(true) : null)

  const loadAll = React.useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [expRows, poolRows, settlementData] = await Promise.all([
        listExpenses(trip.id),
        listPoolContributions(trip.id),
        getSettlement(trip.id),
      ])
      setExpenses(expRows)
      setContributions(poolRows)
      setSettlement(settlementData)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '예산·정산 정보를 불러오지 못했습니다.')
    } finally {
      setLoading(false)
    }
  }, [trip.id])

  React.useEffect(() => {
    loadAll()
  }, [loadAll, dataRevision])

  const totalSpent = React.useMemo(
    () => expenses.reduce((sum, e) => sum + e.baseAmount, 0),
    [expenses],
  )
  const totalPoolContributed = React.useMemo(
    () => contributions.reduce((sum, c) => sum + c.baseAmount, 0),
    [contributions],
  )

  const participantIds = React.useMemo(
    () => participants.map((p) => p.userId),
    [participants],
  )

  const editNumericAmount = Math.max(0, Math.round(Number(editAmount) || 0))
  const editNumericPoolCovered = Math.max(0, Math.round(Number(editPoolCoveredInput) || 0))
  const editPersonalAmount = Math.max(0, editNumericAmount - editNumericPoolCovered)

  const editComputedSplits = React.useMemo(() => {
    if (participantIds.length === 0) return []
    if (editSplitMode === 'EVEN') {
      return splitEvenly(editPersonalAmount, participantIds)
    }
    return participantIds.map((uid) => ({
      userId: uid,
      shareAmount: Math.max(0, Math.round(Number(editCustomSplits[uid]) || 0)),
    }))
  }, [editSplitMode, editPersonalAmount, participantIds, editCustomSplits])

  function populateEditExpenseFields(exp: ExpenseItem) {
    setEditTitle(exp.title)
    setEditCategory(exp.category)
    setEditPaidByUserId(exp.paidByUserId)
    setEditAmount(String(exp.baseAmount))
    setEditPoolCoveredInput(String(exp.poolCoveredAmount))

    const personal = Math.max(0, exp.baseAmount - exp.poolCoveredAmount)
    const even = splitEvenly(personal, participantIds)
    const isEven =
      exp.splits.length === even.length &&
      even.every((e) => exp.splits.find((s) => s.userId === e.userId)?.shareAmount === e.shareAmount)

    if (isEven) {
      setEditSplitMode('EVEN')
      setEditCustomSplits({})
    } else {
      const custom: Record<string, string> = {}
      for (const uid of participantIds) {
        const match = exp.splits.find((s) => s.userId === uid)
        custom[uid] = String(match?.shareAmount ?? 0)
      }
      setEditSplitMode('CUSTOM')
      setEditCustomSplits(custom)
    }
  }

  function openEditExpense(exp: ExpenseItem) {
    setActionExpense(null)
    setEditingExpense(exp)
    populateEditExpenseFields(exp)
    setEditErrors({})
    setEditError(null)
    setEditNotice(null)
  }

  function closeEditExpense() {
    if (editSaving) return
    setEditingExpense(null)
    setEditErrors({})
    setEditError(null)
    setEditNotice(null)
  }

  function handleSwitchEditSplitMode(mode: 'EVEN' | 'CUSTOM') {
    if (mode === 'CUSTOM' && editSplitMode === 'EVEN') {
      const even = splitEvenly(editPersonalAmount, participantIds)
      const next: Record<string, string> = {}
      for (const s of even) next[s.userId] = String(s.shareAmount)
      setEditCustomSplits(next)
    }
    setEditSplitMode(mode)
  }

  async function handleSaveEditExpense(e: React.FormEvent) {
    e.preventDefault()
    if (!editingExpense) return
    const validation = validateExpenseForm({
      title: editTitle,
      paidByUserId: editPaidByUserId,
      baseAmount: editNumericAmount,
      poolCoveredAmount: editNumericPoolCovered,
      splits: editComputedSplits,
    })
    if (!validation.ok) {
      setEditErrors(validation.errors)
      return
    }
    setEditErrors({})
    setEditSaving(true)
    setEditError(null)
    setEditNotice(null)
    try {
      const amountUnchanged = editNumericAmount === editingExpense.baseAmount
      await updateExpense(trip.id, editingExpense.id, {
        version: editingExpense.version,
        paidByUserId: editPaidByUserId,
        category: editCategory,
        title: editTitle.trim(),
        originalAmount: amountUnchanged ? editingExpense.originalAmount : editNumericAmount,
        originalCurrency: amountUnchanged ? editingExpense.originalCurrency : trip.baseCurrency,
        exchangeRate: amountUnchanged ? editingExpense.exchangeRate : 1,
        baseAmount: editNumericAmount,
        poolCoveredAmount: editNumericPoolCovered,
        spentAt: editingExpense.spentAt,
        splits: editComputedSplits,
      })
      setEditingExpense(null)
      await loadAll()
    } catch (err) {
      const { message, isConflict } = getVersionedUpdateErrorMessage(err, '지출')
      if (isConflict) {
        try {
          const latest = await listExpenses(trip.id)
          setExpenses(latest)
          const fresh = latest.find((x) => x.id === editingExpense.id)
          if (fresh) {
            setEditingExpense(fresh)
            populateEditExpenseFields(fresh)
            setEditNotice(message)
          } else {
            setEditingExpense(null)
            await loadAll()
            setActionError('다른 곳에서 지출이 삭제되어 목록을 새로고침했습니다.')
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

  async function handleConfirmDeleteExpense() {
    if (!deletingExpense) return
    setDeleteSaving(true)
    setDeleteError(null)
    try {
      await deleteExpense(trip.id, deletingExpense.id, deletingExpense.version)
      setDeletingExpense(null)
      await loadAll()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        await loadAll()
        setDeletingExpense(null)
        setActionError('다른 곳에서 지출이 먼저 변경되어 최신 내역을 불러왔습니다. 확인 후 다시 삭제해 주세요.')
      } else {
        setDeleteError(err instanceof ApiError ? err.message : '지출을 삭제하지 못했습니다.')
      }
    } finally {
      setDeleteSaving(false)
    }
  }

  async function handleAddPool(e: React.FormEvent) {
    e.preventDefault()
    const amt = Math.round(Number(poolAmount) || 0)
    if (amt <= 0) return
    setPoolSubmitting(true)
    setActionError(null)
    try {
      const meParticipant = participants.find((p) => p.userId === currentUser?.id)
      await createPoolContribution(trip.id, {
        originalAmount: amt,
        originalCurrency: trip.baseCurrency,
        baseAmount: amt,
        sourceFamilyId: meParticipant?.sourceFamilyId ?? trip.hostFamilyId,
      })
      setPoolAmount('')
      setShowPoolForm(false)
      await loadAll()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : '공금 납입을 등록하지 못했습니다.')
    } finally {
      setPoolSubmitting(false)
    }
  }

  const formattedSummaryText = React.useMemo(() => {
    if (!settlement) return ''
    return formatSettlementSummary({
      tripTitle: trip.title,
      baseCurrency: trip.baseCurrency,
      net: settlement.net,
      householdNet: settlement.householdNet,
      transfers: settlement.transfers,
      poolBalance: settlement.poolBalance,
      userNames,
      familyNames,
    })
  }, [settlement, trip.title, trip.baseCurrency, userNames, familyNames])

  async function handleCopySettlement() {
    if (!formattedSummaryText) return
    await copyShareText(formattedSummaryText)
    setShareFeedback('정산 요약을 클립보드에 복사했습니다.')
    window.setTimeout(() => setShareFeedback(null), 2500)
  }

  async function handleKakaoShare() {
    if (!formattedSummaryText) return
    const result = await shareViaKakaoOrCopy({
      title: `${trip.title} 정산 요약`,
      description: `총 지출 ${formatCurrency(totalSpent, trip.baseCurrency)} · 공금 잔액 ${formatCurrency(settlement?.poolBalance ?? 0, trip.baseCurrency)}`,
      linkUrl: window.location.href,
      copyText: formattedSummaryText,
      buttonTitle: '정산 내역 보기',
    })
    setShareFeedback(
      result.method === 'kakao'
        ? '카카오톡 공유 창을 열었습니다.'
        : '카카오 키가 없어 정산 요약을 클립보드에 복사했습니다.',
    )
    window.setTimeout(() => setShareFeedback(null), 2500)
  }

  const budgetRatio =
    trip.budgetAmount && trip.budgetAmount > 0
      ? Math.min(100, Math.round((totalSpent / trip.budgetAmount) * 100))
      : null

  return (
    <div className="space-y-section-gap">
      {/* 요약 섹션: 예산 vs 지출 · 공금 잔액 */}
      <Section divided>
        <ListRow className="space-y-2">
          <div className="flex items-center justify-between gap-inline">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-text-secondary">
              <Wallet className="h-4 w-4 text-text-secondary" aria-hidden="true" />
              총 지출 {trip.budgetAmount != null ? '/ 예산' : ''}
            </span>
            {budgetRatio !== null && (
              <Badge variant={budgetRatio > 100 ? 'warn' : 'default'}>{budgetRatio}%</Badge>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-inline">
            <p className="text-2xl font-extrabold tabular-nums text-text">
              {formatCurrency(totalSpent, trip.baseCurrency)}
            </p>
            {trip.budgetAmount != null && (
              <p className="text-sm font-medium tabular-nums text-text-secondary">
                예산 {formatCurrency(trip.budgetAmount, trip.baseCurrency)}
              </p>
            )}
          </div>
          {trip.budgetAmount != null && (
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
              <div
                className={cn(
                  'h-full rounded-full',
                  budgetRatio != null && budgetRatio > 100 ? 'bg-warn' : 'bg-accent-solid',
                )}
                style={{ width: `${Math.min(100, budgetRatio ?? 0)}%` }}
              />
            </div>
          )}
        </ListRow>

        <ListRow className="flex items-center justify-between gap-stack">
          <div className="min-w-0">
            <span className="inline-flex items-center gap-1.5 text-sm font-bold text-text-secondary">
              <PiggyBank className="h-4 w-4 text-text-secondary" aria-hidden="true" />
              공금 잔액
            </span>
            <p className="text-xl font-extrabold tabular-nums text-text">
              {formatCurrency(settlement?.poolBalance ?? totalPoolContributed, trip.baseCurrency)}
            </p>
            <p className="text-xs font-medium tabular-nums text-muted">
              누적 납입 {formatCurrency(totalPoolContributed, trip.baseCurrency)} ({contributions.length}건)
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setShowPoolForm((v) => !v)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            공금 납입
          </Button>
        </ListRow>
      </Section>

      {actionError && (
        <Section bordered className="border-danger-border bg-danger-soft px-row-x py-3 text-sm font-medium text-danger">
          {actionError}
        </Section>
      )}

      {showPoolForm && (
        <Section className="p-section-x space-y-stack">
          <div>
            <h3 className="text-base font-bold text-text">공금 납입 기록</h3>
            <p className="text-sm text-text-secondary">공동 경비에 납입한 금액을 입력합니다.</p>
          </div>
          <form onSubmit={handleAddPool} className="flex gap-inline">
            <Input
              type="number"
              min={1}
              inputMode="numeric"
              pattern="[0-9]*"
              value={poolAmount}
              onChange={(e) => setPoolAmount(e.target.value)}
              placeholder="납입 금액 (원)"
              aria-label="공금 납입 금액"
            />
            <Button type="submit" disabled={poolSubmitting} className="shrink-0">
              {poolSubmitting ? '저장 중' : '납입 저장'}
            </Button>
          </form>
        </Section>
      )}

      {loading ? (
        <LoadingState message="정산 내역을 계산하는 중입니다..." />
      ) : error ? (
        <ErrorState message={error} onRetry={loadAll} />
      ) : (
        <>
          {/* 정산 요약 */}
          {settlement && (
            <div className="space-y-2">
              <SectionHeader
                title="정산 요약"
                action={
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="secondary" onClick={handleKakaoShare}>
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                      카톡 공유
                    </Button>
                    <Button size="sm" variant="outline" onClick={handleCopySettlement}>
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      복사
                    </Button>
                  </div>
                }
              />

              {shareFeedback && (
                <p className="inline-flex items-center gap-1 px-1 text-xs font-bold text-success">
                  <Check className="h-4 w-4" aria-hidden="true" />
                  {shareFeedback}
                </p>
              )}

              <Section divided>
                <ListRow className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted">
                    개인별 정산
                  </h3>
                  <ul className="space-y-1.5 text-sm">
                    {Object.entries(settlement.net).map(([uid, val]) => (
                      <li key={uid} className="flex items-center justify-between gap-inline">
                        <span className="font-semibold text-text">{userNames[uid] || uid}</span>
                        <span
                          className={cn(
                            'font-bold tabular-nums',
                            val > 0 ? 'text-success' : val < 0 ? 'text-warn' : 'text-muted',
                          )}
                        >
                          {val > 0 ? '+' : ''}
                          {formatCurrency(val, trip.baseCurrency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </ListRow>

                <ListRow className="space-y-2">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted flex items-center gap-1">
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    가구별 정산
                  </h3>
                  <ul className="space-y-1.5 text-sm">
                    {Object.entries(settlement.householdNet).map(([fid, val]) => (
                      <li key={fid} className="flex items-center justify-between gap-inline">
                        <span className="font-semibold text-text">
                          {fid === 'none' ? '개별 참가자' : familyNames[fid] || fid}
                        </span>
                        <span
                          className={cn(
                            'font-bold tabular-nums',
                            val > 0 ? 'text-success' : val < 0 ? 'text-warn' : 'text-muted',
                          )}
                        >
                          {val > 0 ? '+' : ''}
                          {formatCurrency(val, trip.baseCurrency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </ListRow>

                <ListRow className="space-y-1.5">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-muted">
                    송금 안내
                  </h3>
                  {settlement.transfers.length === 0 ? (
                    <p className="text-sm text-text-secondary">추가 송금이 필요하지 않습니다.</p>
                  ) : (
                    <ul className="space-y-1 text-sm font-bold text-text">
                      {settlement.transfers.map((t, i) => (
                        <li key={i} className="flex items-center justify-between gap-inline">
                          <span>
                            {userNames[t.from] || t.from} → {userNames[t.to] || t.to}
                          </span>
                          <span className="text-accent tabular-nums">
                            {formatCurrency(t.amount, trip.baseCurrency)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </ListRow>
              </Section>
            </div>
          )}

          {/* 지출 내역 가계부 리스트 */}
          <div className="space-y-2">
            <SectionHeader title={`지출 내역 (${expenses.length})`} />
            {expenses.length === 0 ? (
              <EmptyState
                title="등록된 지출이 없습니다"
                description="사용한 경비를 입력하면 개인별·가구별 정산이 자동 계산됩니다."
              />
            ) : (
              <Section>
                <ul className="divide-stroke">
                  {expenses.map((exp) => {
                    const isExpanded = expandedId === exp.id
                    return (
                      <li key={exp.id} className="px-row-x py-row-y">
                        <div className="flex items-start justify-between gap-inline">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <h4 className="text-base font-bold text-text">{exp.title}</h4>
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-text-secondary">
                              <span>{exp.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">
                                {formatSpentDateWithWeekday(exp.spentAt)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>결제 {userNames[exp.paidByUserId] || exp.paidByUserId}</span>
                              {exp.poolCoveredAmount > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-accent tabular-nums">
                                    공금 {formatCurrency(exp.poolCoveredAmount, trip.baseCurrency)}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            <span className="mr-1 text-base font-extrabold tabular-nums text-text">
                              {formatCurrency(exp.baseAmount, trip.baseCurrency)}
                            </span>
                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : exp.id)}
                              aria-label={`${exp.title} 댓글`}
                              aria-expanded={isExpanded}
                              title="댓글"
                              className={cn(
                                'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-control hover:bg-surface-subtle cursor-pointer',
                                isExpanded ? 'text-accent bg-accent-soft' : 'text-text-secondary',
                              )}
                            >
                              <MessageSquare className="h-4 w-4" aria-hidden="true" />
                            </button>
                            {canWrite && (
                              <button
                                type="button"
                                onClick={() => setActionExpense(exp)}
                                aria-label={`${exp.title} 작업 더보기`}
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
                            entityType="expense"
                            entityId={exp.id}
                            title="지출 댓글"
                          />
                        )}
                      </li>
                    )
                  })}
                </ul>
              </Section>
            )}
          </div>
        </>
      )}

      <BottomSheet
        open={actionExpense !== null}
        onClose={() => setActionExpense(null)}
        title={actionExpense ? actionExpense.title : '지출 작업'}
      >
        {actionExpense && (
          <div className="grid grid-cols-2 gap-inline">
            <Button variant="secondary" onClick={() => openEditExpense(actionExpense)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              지출 수정
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                const target = actionExpense
                setActionExpense(null)
                setDeleteError(null)
                setDeletingExpense(target)
              }}
              className="text-danger border-danger-border hover:bg-danger-soft"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              지출 삭제
            </Button>
          </div>
        )}
      </BottomSheet>

      <BottomSheet
        open={editingExpense !== null}
        onClose={closeEditExpense}
        title="지출 수정"
      >
        <form onSubmit={handleSaveEditExpense} className="space-y-stack" noValidate>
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

          <div className="grid grid-cols-1 gap-inline sm:grid-cols-3">
            <div>
              <label htmlFor="edit-exp-category" className="mb-1 block text-xs font-bold text-text-secondary">
                카테고리
              </label>
              <Select
                id="edit-exp-category"
                value={editCategory}
                onChange={(e) => setEditCategory(e.target.value)}
                aria-label="수정할 지출 카테고리"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="edit-exp-title" className="mb-1 block text-xs font-bold text-text-secondary">
                지출 내역
              </label>
              <Input
                id="edit-exp-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="지출 내역"
                aria-label="수정할 지출 내역"
              />
              {editErrors.title && (
                <p className="mt-1 text-xs font-semibold text-danger">{editErrors.title}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-inline sm:grid-cols-2">
            <div>
              <label htmlFor="edit-exp-payer" className="mb-1 block text-xs font-bold text-text-secondary">
                결제자
              </label>
              <Select
                id="edit-exp-payer"
                value={editPaidByUserId}
                onChange={(e) => setEditPaidByUserId(e.target.value)}
                aria-label="수정할 결제자"
              >
                {participants.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {userNames[p.userId] || p.userId}
                  </option>
                ))}
              </Select>
              {editErrors.paidByUserId && (
                <p className="mt-1 text-xs font-semibold text-danger">{editErrors.paidByUserId}</p>
              )}
            </div>
            <div>
              <label htmlFor="edit-exp-amount" className="mb-1 block text-xs font-bold text-text-secondary">
                총 지출 금액 ({trip.baseCurrency})
              </label>
              <Input
                id="edit-exp-amount"
                type="number"
                min={1}
                inputMode="numeric"
                value={editAmount}
                onChange={(e) => setEditAmount(e.target.value)}
                aria-label="수정할 총 지출 금액"
              />
              {editErrors.baseAmount && (
                <p className="mt-1 text-xs font-semibold text-danger">{editErrors.baseAmount}</p>
              )}
            </div>
          </div>

          <div className="rounded-container border-stroke border-line bg-surface-subtle p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-inline">
              <span className="text-xs font-bold text-text-secondary tabular-nums">
                공금 차감: {formatCurrency(editNumericPoolCovered, trip.baseCurrency)}
              </span>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={editNumericPoolCovered === 0 ? 'secondary' : 'outline'}
                  onClick={() => setEditPoolCoveredInput('0')}
                >
                  전액 개인
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    editNumericAmount > 0 && editNumericPoolCovered === editNumericAmount
                      ? 'secondary'
                      : 'outline'
                  }
                  onClick={() => setEditPoolCoveredInput(String(editNumericAmount))}
                >
                  전액 공금
                </Button>
              </div>
            </div>
            <Input
              type="number"
              min={0}
              inputMode="numeric"
              value={editPoolCoveredInput}
              onChange={(e) => setEditPoolCoveredInput(e.target.value)}
              aria-label="수정할 공금 사용 금액"
            />
            {editErrors.poolCoveredAmount && (
              <p className="text-xs font-semibold text-danger">{editErrors.poolCoveredAmount}</p>
            )}
            <p className="text-xs font-medium text-text-secondary tabular-nums">
              개인 정산 대상 금액: {formatCurrency(editPersonalAmount, trip.baseCurrency)}
            </p>
          </div>

          <div className="space-y-2">
            <span className="block text-sm font-bold text-text">분담 방식</span>
            <SegmentedControl
              fullWidth
              ariaLabel="분담 방식 선택"
              value={editSplitMode}
              onChange={handleSwitchEditSplitMode}
              options={[
                { value: 'EVEN', label: '1/N 자동' },
                { value: 'CUSTOM', label: '직접 수정' },
              ]}
            />

            <div className="divide-stroke rounded-container border-stroke border-line bg-surface">
              {editComputedSplits.map((split) => (
                <div
                  key={split.userId}
                  className="flex items-center justify-between gap-inline px-3 py-2"
                >
                  <span className="text-sm font-bold text-text">
                    {userNames[split.userId] || split.userId}
                  </span>
                  {editSplitMode === 'EVEN' ? (
                    <span className="text-sm font-semibold tabular-nums text-accent">
                      {formatCurrency(split.shareAmount, trip.baseCurrency)}
                    </span>
                  ) : (
                    <Input
                      type="number"
                      min={0}
                      inputMode="numeric"
                      value={editCustomSplits[split.userId] ?? String(split.shareAmount)}
                      onChange={(e) =>
                        setEditCustomSplits((prev) => ({
                          ...prev,
                          [split.userId]: e.target.value,
                        }))
                      }
                      aria-label={`${userNames[split.userId] || split.userId} 분담 금액`}
                      className="w-28 text-right"
                    />
                  )}
                </div>
              ))}
            </div>
            {editErrors.splits && (
              <p className="text-xs font-semibold text-danger">{editErrors.splits}</p>
            )}
          </div>

          <div className="flex gap-inline pt-1">
            <Button type="submit" size="lg" className="flex-1" disabled={editSaving}>
              {editSaving ? '저장 중...' : '수정 저장'}
            </Button>
            <Button type="button" size="lg" variant="outline" disabled={editSaving} onClick={closeEditExpense}>
              취소
            </Button>
          </div>
        </form>
      </BottomSheet>

      <BottomSheet
        open={deletingExpense !== null}
        onClose={() => {
          if (!deleteSaving) setDeletingExpense(null)
        }}
        title="지출 삭제 확인"
      >
        {deletingExpense && (
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-base font-extrabold text-text tabular-nums">
                {deletingExpense.title} ({formatCurrency(deletingExpense.baseAmount, trip.baseCurrency)})
              </p>
              <p className="text-sm text-text-secondary">
                이 지출 내역을 삭제하면 개인별·가구별 정산 금액이 다시 계산됩니다.
              </p>
            </div>
            {deleteError && (
              <p
                role="alert"
                className="rounded-control border-stroke border-danger-border bg-danger-soft p-3 text-sm font-medium text-danger"
              >
                {deleteError}
              </p>
            )}
            <div className="flex gap-inline pt-1">
              <Button
                type="button"
                variant="outline"
                size="lg"
                className="flex-1"
                disabled={deleteSaving}
                onClick={() => setDeletingExpense(null)}
              >
                취소
              </Button>
              <Button
                type="button"
                variant="danger"
                size="lg"
                className="flex-1"
                disabled={deleteSaving}
                onClick={handleConfirmDeleteExpense}
              >
                {deleteSaving ? '삭제 중...' : '삭제하기'}
              </Button>
            </div>
          </div>
        )}
      </BottomSheet>

      <QuickExpenseSheet
        open={showQuickSheet}
        onClose={() => setShowQuickSheet(false)}
        trip={trip}
        participants={participants}
        userNames={userNames}
        currentUser={currentUser}
        onCreated={loadAll}
      />
    </div>
  )
}
