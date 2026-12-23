import React, { useState } from 'react';
import type { CommentItem } from '../types';
import { LIMITS, relTime } from '../utils';

interface CommentsBoxProps {
  target: string;
  comments: CommentItem[];
  onAdd: (target: string, body: string) => Promise<boolean>;
  onDelete: (id: number) => Promise<void>;
}

export const CommentsBox: React.FC<CommentsBoxProps> = ({
  target,
  comments,
  onAdd,
  onDelete,
}) => {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const inputRef = React.useRef<HTMLTextAreaElement>(null);
  const panelId = `cmt-${target}`;

  const handleToggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = body.trim();
    if (!trimmed || sending) return;
    setSending(true);
    const ok = await onAdd(target, trimmed);
    setSending(false);
    if (ok) setBody('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <div className="cmt">
      <button
        type="button"
        className="cmt-toggle"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={handleToggle}
      >
        <span>댓글</span>
        <span className="cmt-count">{comments.length}</span>
      </button>
      <div id={panelId} className="cmt-panel" hidden={!open}>
        <ul className="cmt-list">
          {comments.map((c) => (
            <li key={c.id}>
              <div className="cmt-meta">
                <span className="cmt-author">{c.author}</span>
                <span>{relTime(c.created_at)}</span>
                {c.mine && (
                  <button
                    type="button"
                    className="cmt-del"
                    aria-label="내 댓글 삭제"
                    onClick={() => onDelete(c.id)}
                  >
                    삭제
                  </button>
                )}
              </div>
              <p className="cmt-body">{c.body}</p>
            </li>
          ))}
        </ul>
        <form className="cmt-form" onSubmit={handleSubmit}>
          <textarea
            ref={inputRef}
            className="cmt-input"
            rows={1}
            maxLength={LIMITS.maxComment}
            aria-label="댓글 입력"
            placeholder="댓글 입력"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <button type="submit" className="cmt-send" disabled={sending}>
            등록
          </button>
        </form>
      </div>
    </div>
  );
};
