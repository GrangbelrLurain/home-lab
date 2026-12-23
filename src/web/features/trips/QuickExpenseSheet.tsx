import * as React from 'react'
import { splitEvenly } from '../../../core/lib/settlement'
import { BottomSheet } from '../../components/ui/BottomSheet'
import { Button } from '../../components/ui/button'
import { Input, Select } from '../../components/ui/input'
import { SegmentedControl } from '../../components/ui/section'
import {
  ApiError,
  type TripParticipantItem,
  type TripSummary,
  type UserProfile,
  createExpense,
} from '../../lib/api-client'
import { applyAmountDelta } from '../../lib/today-helpers'
import { formatCurrency, validateExpenseForm } from '../../lib/trip-helpers'
import { cn } from '../../lib/utils'

const EXPENSE_CATEGORIES = ['식비', '교통', '숙박', '관광', '쇼핑', '기타'] as const
const AMOUNT_PRESETS = [
  { label: '+1천', delta: 1000 },
  { label: '+5천', delta: 5000 },
  { label: '+1만', delta: 10000 },
  { label: '+5만', delta: 50000 },
] as const

export interface QuickExpenseSheetProps {
  open: boolean
  onClose: () => void
  trip: TripSummary
  participants: TripParticipantItem[]
  userNames: Record<string, string>
  currentUser: UserProfile | null
  onCreated: () => Promise<void> | void
}

export function QuickExpenseSheet({
  open,
  onClose,
  trip,
  participants,
  userNames,
  currentUser,
  onCreated,
}: QuickExpenseSheetProps) {
  const [expTitle, setExpTitle] = React.useState('')
  const [expCategory, setExpCategory] = React.useState<string>('식비')
  const [paidByUserId, setPaidByUserId] = React.useState<string>(
    currentUser?.id || participants[0]?.userId || '',
  )
  const [expAmount, setExpAmount] = React.useState('')
  const [poolCoveredInput, setPoolCoveredInput] = React.useState('0')
  const [splitMode, setSplitMode] = React.useState<'EVEN' | 'CUSTOM'>('EVEN')
  const [customSplits, setCustomSplits] = React.useState<Record<string, string>>({})
  const [showAdvanced, setShowAdvanced] = React.useState(false)
  const [expErrors, setExpErrors] = React.useState<Record<string, string>>({})
  const [submitError, setSubmitError] = React.useState<string | null>(null)
  const [submitting, setSubmitting] = React.useState(false)

  React.useEffect(() => {
    if (!paidByUserId && (currentUser?.id || participants[0]?.userId)) {
      setPaidByUserId(currentUser?.id || participants[0]!.userId)
    }
  }, [currentUser, participants, paidByUserId])

  const participantIds = React.useMemo(
    () => participants.map((p) => p.userId),
    [participants],
  )

  const numericAmount = Math.max(0, Math.round(Number(expAmount) || 0))
  const numericPoolCovered = Math.max(0, Math.round(Number(poolCoveredInput) || 0))
  const personalAmount = Math.max(0, numericAmount - numericPoolCovered)

  const computedSplits = React.useMemo(() => {
    if (participantIds.length === 0) return []
    if (splitMode === 'EVEN') {
      return splitEvenly(personalAmount, participantIds)
    }
    return participantIds.map((uid) => ({
      userId: uid,
      shareAmount: Math.max(0, Math.round(Number(customSplits[uid]) || 0)),
    }))
  }, [splitMode, personalAmount, participantIds, customSplits])

  function handleSwitchSplitMode(mode: 'EVEN' | 'CUSTOM') {
    if (mode === 'CUSTOM' && splitMode === 'EVEN') {
      const even = splitEvenly(personalAmount, participantIds)
      const next: Record<string, string> = {}
      for (const s of even) next[s.userId] = String(s.shareAmount)
      setCustomSplits(next)
    }
    setSplitMode(mode)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const effectiveTitle = expTitle.trim() || `${expCategory} 지출`
    const validation = validateExpenseForm({
      title: effectiveTitle,
      paidByUserId,
      baseAmount: numericAmount,
      poolCoveredAmount: numericPoolCovered,
      splits: computedSplits,
    })
    if (!validation.ok) {
      setExpErrors(validation.errors)
      return
    }
    setExpErrors({})
    setSubmitting(true)
    setSubmitError(null)
    try {
      await createExpense(trip.id, {
        title: effectiveTitle,
        category: expCategory,
        paidByUserId,
        originalAmount: numericAmount,
        originalCurrency: trip.baseCurrency,
        exchangeRate: 1,
        baseAmount: numericAmount,
        poolCoveredAmount: numericPoolCovered,
        spentAt: new Date().toISOString(),
        splits: computedSplits,
      })
      setExpTitle('')
      setExpAmount('')
      setPoolCoveredInput('0')
      setSplitMode('EVEN')
      setShowAdvanced(false)
      await onCreated()
      onClose()
    } catch (err) {
      setSubmitError(err instanceof ApiError ? err.message : '지출을 등록하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <BottomSheet open={open} onClose={onClose} title="빠른 지출 입력">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-bold text-text">
            얼마를 썼나요? ({trip.baseCurrency})
          </label>
          <Input
            type="number"
            inputMode="numeric"
            pattern="[0-9]*"
            min={0}
            value={expAmount}
            onChange={(e) => setExpAmount(e.target.value)}
            placeholder="0"
            aria-label="지출 금액"
            className="text-xl font-extrabold tabular-nums"
          />
          {expErrors.baseAmount && (
            <p className="mt-1 text-sm font-medium text-danger">{expErrors.baseAmount}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            {AMOUNT_PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => setExpAmount((prev) => applyAmountDelta(prev, preset.delta))}
                className="min-h-[44px] rounded-control border-stroke border-line-strong bg-surface-subtle px-3 text-sm font-bold text-text hover:border-accent cursor-pointer"
              >
                {preset.label}
              </button>
            ))}
            {expAmount && (
              <button
                type="button"
                onClick={() => setExpAmount('')}
                className="min-h-[44px] rounded-control border-stroke border-line px-3 text-sm font-semibold text-text-secondary hover:bg-surface-subtle cursor-pointer"
              >
                지우기
              </button>
            )}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-sm font-bold text-text">카테고리</span>
          <div className="grid grid-cols-3 gap-1.5">
            {EXPENSE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setExpCategory(cat)}
                className={cn(
                  'min-h-[44px] rounded-control border-stroke px-3 text-sm font-bold transition-colors cursor-pointer',
                  expCategory === cat
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line-strong bg-surface text-text hover:bg-surface-subtle',
                )}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-bold text-text">
            어디에 썼나요? (비워두면 &quot;{expCategory} 지출&quot;)
          </label>
          <Input
            value={expTitle}
            onChange={(e) => setExpTitle(e.target.value)}
            placeholder="예: 점심 물회, 택시, 카페"
            aria-label="지출 내용"
          />
          {expErrors.title && (
            <p className="mt-1 text-sm font-medium text-danger">{expErrors.title}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="min-h-[44px] text-sm font-bold text-accent underline cursor-pointer"
        >
          {showAdvanced ? '세부 설정 접기' : '결제자 · 공금 · 직접 나누기 설정'}
        </button>

        {showAdvanced && (
          <div className="space-y-stack rounded-container border-stroke border-line bg-surface-subtle p-3">
            <div>
              <label className="mb-1 block text-sm font-bold text-text">결제한 사람</label>
              <Select
                value={paidByUserId}
                onChange={(e) => setPaidByUserId(e.target.value)}
                aria-label="결제한 사람"
              >
                {participants.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {userNames[p.userId] || p.userId}
                  </option>
                ))}
              </Select>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-inline">
                <label className="text-sm font-bold text-text">공금에서 낸 금액</label>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant={numericPoolCovered === 0 ? 'secondary' : 'outline'}
                    onClick={() => setPoolCoveredInput('0')}
                  >
                    전액 개인
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={
                      numericAmount > 0 && numericPoolCovered === numericAmount
                        ? 'secondary'
                        : 'outline'
                    }
                    onClick={() => setPoolCoveredInput(String(numericAmount))}
                  >
                    전액 공금
                  </Button>
                </div>
              </div>
              <Input
                type="number"
                inputMode="numeric"
                pattern="[0-9]*"
                min={0}
                value={poolCoveredInput}
                onChange={(e) => setPoolCoveredInput(e.target.value)}
                aria-label="공금 사용 금액"
              />
              {expErrors.poolCoveredAmount && (
                <p className="text-sm font-medium text-danger">{expErrors.poolCoveredAmount}</p>
              )}
              <p className="text-xs font-medium text-text-secondary tabular-nums">
                개인 정산 대상 금액: {formatCurrency(personalAmount, trip.baseCurrency)}
              </p>
            </div>

            <div>
              <span className="mb-1.5 block text-sm font-bold text-text">나누기 방식</span>
              <SegmentedControl
                fullWidth
                ariaLabel="나누기 방식"
                value={splitMode}
                onChange={handleSwitchSplitMode}
                options={[
                  { value: 'EVEN', label: 'N분의 1 균등' },
                  { value: 'CUSTOM', label: '직접 입력' },
                ]}
              />
              {splitMode === 'CUSTOM' && (
                <div className="mt-2 space-y-2">
                  {participants.map((p) => (
                    <div key={p.userId} className="flex items-center gap-inline">
                      <span className="w-24 truncate text-sm font-semibold text-text">
                        {userNames[p.userId] || p.userId}
                      </span>
                      <Input
                        type="number"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        min={0}
                        value={customSplits[p.userId] ?? '0'}
                        onChange={(e) =>
                          setCustomSplits((prev) => ({ ...prev, [p.userId]: e.target.value }))
                        }
                        aria-label={`${userNames[p.userId] || p.userId} 부담액`}
                      />
                    </div>
                  ))}
                </div>
              )}
              {expErrors.splits && (
                <p className="mt-1 text-sm font-medium text-danger">{expErrors.splits}</p>
              )}
            </div>
          </div>
        )}

        {submitError && <p className="text-sm font-medium text-danger">{submitError}</p>}

        <Button type="submit" size="lg" className="w-full" disabled={submitting}>
          {submitting
            ? '저장 중...'
            : numericAmount > 0
              ? `${formatCurrency(numericAmount, trip.baseCurrency)} 저장하기`
              : '지출 저장하기'}
        </Button>
      </form>
    </BottomSheet>
  )
}
