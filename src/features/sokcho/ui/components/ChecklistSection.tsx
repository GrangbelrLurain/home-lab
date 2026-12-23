import React from 'react';
import type { CheckState, CommentItem } from '../types';
import type { ChecklistItemDef } from '../docData';
import { CommentsBox } from './CommentsBox';

interface ChecklistSectionProps {
  items: ChecklistItemDef[];
  checks: Record<string, CheckState>;
  comments: CommentItem[];
  onToggleCheck: (itemId: string, checked: boolean) => void;
  onAddComment: (target: string, body: string) => Promise<boolean>;
  onDeleteComment: (id: number) => Promise<void>;
}

export const ChecklistSection: React.FC<ChecklistSectionProps> = ({
  items,
  checks,
  comments,
  onToggleCheck,
  onAddComment,
  onDeleteComment,
}) => {
  const doneCount = items.reduce((acc, it) => acc + (checks[it.id]?.checked ? 1 : 0), 0);

  return (
    <section className="section" aria-labelledby="sec-checklist">
      <div className="section-head">
        <h2 id="sec-checklist">가기 전에 확인할 것</h2>
        <span className="section-badge" id="check-count" aria-live="polite">
          {doneCount} / {items.length}
        </span>
      </div>
      <div className="checklist-card">
        <ul className="checklist">
          {items.map((it) => {
            const st = checks[it.id];
            const checked = Boolean(st?.checked);
            return (
              <li key={it.id} data-id={it.id}>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onToggleCheck(it.id, e.target.checked)}
                  />
                  <span className="check-text">
                    {it.text}
                    {it.tel && (
                      <>
                        <a href={`tel:${it.tel}`} onClick={(e) => e.stopPropagation()}>
                          {it.tel}
                        </a>
                        )
                      </>
                    )}
                    {st?.by && <span className="check-by">· {st.by}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>
      <CommentsBox
        target="checklist"
        comments={comments}
        onAdd={onAddComment}
        onDelete={onDeleteComment}
      />
    </section>
  );
};
