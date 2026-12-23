import * as React from 'react'
import { MessageSquare, Send } from 'lucide-react'
import {
  ApiError,
  type CommentItem,
  createComment,
  listComments,
} from '../../lib/api-client'
import { Button } from '../ui/button'
import { Input } from '../ui/input'

export interface CommentSheetProps {
  entityType: string
  entityId: string
  title?: string
  initialComments?: CommentItem[]
}

export function CommentSheet({
  entityType,
  entityId,
  title = '가족 댓글',
  initialComments,
}: CommentSheetProps) {
  const [comments, setComments] = React.useState<CommentItem[]>(initialComments ?? [])
  const [loading, setLoading] = React.useState(initialComments == null)
  const [body, setBody] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (initialComments != null) return
    let active = true
    setLoading(true)
    listComments(entityType, entityId)
      .then((items) => {
        if (active) setComments(items)
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : '댓글을 불러오지 못했습니다.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [entityType, entityId, initialComments])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = body.trim()
    if (!trimmed) return
    setSubmitting(true)
    setError(null)
    try {
      const created = await createComment({ entityType, entityId, body: trimmed })
      setComments((prev) => [...prev, created])
      setBody('')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '댓글을 등록하지 못했습니다.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mt-2.5 border-t-stroke border-line pt-3 pl-2 space-y-stack">
      <div className="flex items-center gap-inline">
        <MessageSquare className="h-4 w-4 text-text-secondary" aria-hidden="true" />
        <h3 className="text-sm font-bold text-text">{title}</h3>
        <span className="text-xs font-semibold text-muted tabular-nums">({comments.length})</span>
      </div>

      {loading ? (
        <p className="text-sm text-text-secondary">댓글을 불러오는 중...</p>
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted">아직 남겨진 댓글이 없습니다.</p>
      ) : (
        <ul className="divide-stroke">
          {comments.map((item) => (
            <li key={item.id} className="py-2 first:pt-0 last:pb-0">
              <div className="flex items-center justify-between gap-inline text-xs text-muted">
                <span className="font-bold text-text">
                  {item.authorName || '가족 구성원'}
                </span>
                <span>
                  {new Date(item.createdAt).toLocaleString('ko-KR', { weekday: 'short' })}
                </span>
              </div>
              <p className="mt-0.5 text-sm text-text whitespace-pre-wrap">{item.body}</p>
            </li>
          ))}
        </ul>
      )}

      {error && <p className="text-sm font-medium text-danger">{error}</p>}

      <form onSubmit={handleSubmit} className="flex gap-inline">
        <Input
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="짧은 메모나 의견을 남기세요"
          aria-label="댓글 입력"
          disabled={submitting}
        />
        <Button type="submit" variant="secondary" disabled={submitting || !body.trim()} className="shrink-0">
          <Send className="h-4 w-4" aria-hidden="true" />
          등록
        </Button>
      </form>
    </div>
  )
}
