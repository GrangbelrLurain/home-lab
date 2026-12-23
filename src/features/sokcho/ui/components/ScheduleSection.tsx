import React, { useRef, useState } from 'react';
import type { CommentItem, ScheduleDay, ScheduleRow, TouchedInfo } from '../types';
import { copyText, relTime } from '../utils';
import type { MenuItemDef } from './ActionMenu';
import { CommentsBox } from './CommentsBox';
import { InlineCell } from './InlineCell';
import { LinksChips } from './LinksChips';

export type ItemStatus = { state: 'saving' | 'saved' | 'failed' | 'invalid'; message?: string };

export interface LocalDraftRow {
  tempId: string;
  dayId: string;
  time: string;
  text: string;
  status?: ItemStatus;
}

interface ScheduleSectionProps {
  days: ScheduleDay[];
  touched: Record<string, TouchedInfo>;
  commentsByTarget: Record<string, CommentItem[]>;
  rowStatuses: Record<string, ItemStatus>;
  dayStatuses: Record<string, ItemStatus>;
  localRows: LocalDraftRow[];
  onUpdateDay: (dayId: string, patch: Partial<Pick<ScheduleDay, 'date' | 'title' | 'tag' | 'note'>>) => void;
  onUpdateRow: (dayId: string, rowId: string, patch: Partial<Pick<ScheduleRow, 'time' | 'text'>>) => void;
  onRetryRow: (dayId: string, rowId: string) => void;
  onAddLocalRow: (dayId: string) => void;
  onCommitLocalRow: (tempId: string, time: string, text: string) => void;
  onDiscardLocalRow: (tempId: string) => void;
  onMoveRow: (dayId: string, rowId: string, afterId: string | null) => void;
  onDeleteRow: (dayId: string, rowId: string) => void;
  onOpenLinks: (kind: 'row', id: string) => void;
  onOpenUnschedule: (rowId: string) => void;
  onOpenMenu: (anchor: HTMLElement, items: MenuItemDef[]) => void;
  onOpenHistory: () => void;
  onAddComment: (target: string, body: string) => Promise<boolean>;
  onDeleteComment: (id: number) => Promise<void>;
  onNotice: (msg: string) => void;
  onDraggingChange: (dragging: boolean) => void;
}

const HINT_KEY = 'living-hint';

export const ScheduleSection: React.FC<ScheduleSectionProps> = ({
  days,
  touched,
  commentsByTarget,
  rowStatuses,
  dayStatuses,
  localRows,
  onUpdateDay,
  onUpdateRow,
  onRetryRow,
  onAddLocalRow,
  onCommitLocalRow,
  onDiscardLocalRow,
  onMoveRow,
  onDeleteRow,
  onOpenLinks,
  onOpenUnschedule,
  onOpenMenu,
  onOpenHistory,
  onAddComment,
  onDeleteComment,
  onNotice,
  onDraggingChange,
}) => {
  const [hintSeen, setHintSeen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HINT_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [rowEditTriggers, setRowEditTriggers] = useState<Record<string, number>>({});
  const [flashId, setFlashId] = useState<string | null>(null);
  const lastDragEndRef = useRef(0);

  const dismissHint = () => {
    setHintSeen(true);
    try {
      localStorage.setItem(HINT_KEY, '1');
    } catch {
      // ignore
    }
  };

  const triggerRowTextEdit = (id: string) => {
    setRowEditTriggers((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  };

  const handleMoveStep = (day: ScheduleDay, index: number, dir: -1 | 1) => {
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= day.rows.length) return;
    const row = day.rows[index];
    const afterId = dir < 0 ? (targetIdx === 0 ? null : day.rows[targetIdx - 1].id) : day.rows[targetIdx].id;
    onMoveRow(day.id, row.id, afterId);
    setFlashId(row.id);
    setTimeout(() => setFlashId((cur) => (cur === row.id ? null : cur)), 700);
  };

  const startDrag = (e: React.PointerEvent<HTMLButtonElement>, day: ScheduleDay, row: ScheduleRow) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (day.rows.length < 2) return;
    const grip = e.currentTarget;
    const li = grip.closest('li.lv-row') as HTMLElement | null;
    const ol = li?.parentElement;
    if (!li || !ol) return;

    e.preventDefault();
    const rowEls = Array.from(ol.children).filter(
      (n): n is HTMLElement => n.classList.contains('lv-row') && !n.classList.contains('lv-local'),
    );
    if (rowEls.length < 2) return;

    const sy = window.scrollY;
    const rects = rowEls.map((n) => {
      const r = n.getBoundingClientRect();
      return { top: r.top + sy, h: r.height };
    });
    const from = rowEls.indexOf(li);
    if (from < 0) return;
    const gap = rects.length > 1 ? Math.max(0, rects[1].top - rects[0].top - rects[0].h) : 0;
    const step = rects[from].h + gap;
    const startY = e.clientY + sy;
    let clientY = e.clientY;
    let to = from;
    let raf = 0;

    onDraggingChange(true);
    document.body.classList.add('lv-dragmode');
    li.classList.add('lv-dragging');
    rowEls.forEach((n) => {
      if (n !== li) n.classList.add('lv-shift');
    });
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (navigator.vibrate) {
      try {
        navigator.vibrate(8);
      } catch {
        // ignore
      }
    }

    const place = () => {
      const curSy = window.scrollY;
      const lo = rects[0].top - rects[from].top;
      const hi = rects[rects.length - 1].top + rects[rects.length - 1].h - rects[from].top - rects[from].h;
      const dy = Math.max(lo, Math.min(hi, clientY + curSy - startY));
      li.style.transform = `translateY(${dy}px)`;
      const center = rects[from].top + rects[from].h / 2 + dy;
      let nextTo = 0;
      rects.forEach((r, i) => {
        if (i !== from && r.top + r.h / 2 < center) nextTo++;
      });
      if (nextTo !== to) {
        to = nextTo;
        rowEls.forEach((n, i) => {
          if (n === li) return;
          let s = 0;
          if (from < to && i > from && i <= to) s = -step;
          else if (from > to && i >= to && i < from) s = step;
          n.style.transform = s ? `translateY(${s}px)` : '';
        });
      }
    };

    const cleanup = (cancel: boolean) => {
      grip.removeEventListener('pointermove', onMove);
      grip.removeEventListener('pointerup', onUp);
      grip.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('keydown', onEsc, true);
      cancelAnimationFrame(raf);
      rowEls.forEach((n) => {
        n.classList.remove('lv-shift');
        n.style.transform = '';
      });
      li.classList.remove('lv-dragging');
      li.style.transform = '';
      document.body.classList.remove('lv-dragmode');
      lastDragEndRef.current = performance.now();
      onDraggingChange(false);

      if (!cancel && to !== from) {
        const others = day.rows.filter((r) => r.id !== row.id);
        const afterId = to === 0 ? null : others[to - 1]?.id ?? null;
        onMoveRow(day.id, row.id, afterId);
      }
    };

    const onMove = (ev: PointerEvent) => {
      clientY = ev.clientY;
      place();
    };
    const onUp = () => cleanup(false);
    const onCancel = () => cleanup(true);
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cleanup(true);
    };

    grip.addEventListener('pointermove', onMove);
    grip.addEventListener('pointerup', onUp);
    grip.addEventListener('pointercancel', onCancel);
    document.addEventListener('keydown', onEsc, true);

    const tick = () => {
      const y = clientY;
      const h = window.innerHeight;
      const zone = 72;
      const v = y < zone ? -Math.ceil((zone - y) / 5) : y > h - zone ? Math.ceil((y - (h - zone)) / 5) : 0;
      if (v) {
        window.scrollBy(0, v);
        place();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    place();
  };

  return (
    <section className="section" aria-labelledby="sec-schedule">
      <div className="section-head living-head">
        <h2 id="sec-schedule">일정</h2>
        <span className="living-tools">
          <button
            type="button"
            className="lv-hist"
            aria-label="수정 이력"
            onClick={onOpenHistory}
          >
            <span className="lv-hist-ic" />
            이력
          </button>
        </span>
      </div>
      {!hintSeen && (
        <p className="lv-hint">
          <span>항목을 눌러 바로 수정</span>
          <button
            type="button"
            className="lv-hint-x"
            aria-label="안내 닫기"
            onClick={dismissHint}
          >
            닫기
          </button>
        </p>
      )}
      <div className="days">
        {days.map((day) => {
          const drafts = localRows.filter((d) => d.dayId === day.id);
          const totalRows = day.rows.length + drafts.length;
          const t = touched[day.id];
          const daySt = dayStatuses[day.id];

          return (
            <article
              key={day.id}
              className="day-card"
              data-id={day.id}
              data-st={daySt?.state}
            >
              <div className="day-head">
                <div className="day-title-group">
                  <InlineCell
                    tag="span"
                    className="day-date"
                    fieldKey="dayDate"
                    value={day.date}
                    onNotice={onNotice}
                    onCommit={(next) => {
                      if (!next) {
                        onNotice('날짜 입력 필요. 이전 값 유지');
                        return;
                      }
                      if (next !== day.date) onUpdateDay(day.id, { date: next });
                    }}
                  />
                  <InlineCell
                    tag="h3"
                    fieldKey="dayTitle"
                    value={day.title}
                    onNotice={onNotice}
                    onCommit={(next) => {
                      if (!next) {
                        onNotice('제목 입력 필요. 이전 값 유지');
                        return;
                      }
                      if (next !== day.title) onUpdateDay(day.id, { title: next });
                    }}
                  />
                </div>
                {day.tag && (
                  <InlineCell
                    tag="span"
                    className="tag"
                    fieldKey="dayTag"
                    value={day.tag}
                    onNotice={onNotice}
                    onCommit={(next) => {
                      if (next !== day.tag) onUpdateDay(day.id, { tag: next });
                    }}
                  />
                )}
              </div>

              <ol className={`timeline${totalRows < 2 ? ' single' : ''}`}>
                {day.rows.map((row, idx) => {
                  const st = rowStatuses[row.id];
                  const menuItems: MenuItemDef[] = [
                    {
                      label: '복사',
                      onSelect: async () => {
                        const ok = await copyText(row.text);
                        onNotice(ok ? '복사됨' : '복사 실패');
                      },
                    },
                    {
                      label: '링크 추가/편집',
                      onSelect: () => onOpenLinks('row', row.id),
                    },
                    {
                      label: '후보로 보내기',
                      onSelect: () => onOpenUnschedule(row.id),
                    },
                    {
                      label: '위로',
                      disabled: idx <= 0,
                      onSelect: () => handleMoveStep(day, idx, -1),
                    },
                    {
                      label: '아래로',
                      disabled: idx >= day.rows.length - 1,
                      onSelect: () => handleMoveStep(day, idx, 1),
                    },
                    {
                      label: '삭제',
                      danger: true,
                      confirm: '이 행을 삭제할까요?',
                      onSelect: () => onDeleteRow(day.id, row.id),
                    },
                  ];

                  return (
                    <li
                      key={row.id}
                      data-id={row.id}
                      className={`lv-row${row.links?.length ? ' has-links' : ''}${flashId === row.id ? ' lv-flash' : ''}${st?.state === 'failed' || st?.state === 'invalid' ? ' lv-failed' : ''}`}
                    >
                      <button
                        type="button"
                        className="lv-ib lv-grip"
                        aria-label="순서 이동"
                        tabIndex={-1}
                        onPointerDown={(e) => startDrag(e, day, row)}
                      />
                      <InlineCell
                        tag="span"
                        className="time-label"
                        fieldKey="rowTime"
                        value={row.time}
                        lastDragEndRef={lastDragEndRef}
                        onNotice={onNotice}
                        onAdvanceNext={() => triggerRowTextEdit(row.id)}
                        onCommit={(next) => {
                          if (!next) {
                            onNotice('시간 입력 필요. 이전 값 유지');
                            return;
                          }
                          if (next !== row.time) onUpdateRow(day.id, row.id, { time: next });
                        }}
                      />
                      <InlineCell
                        tag="span"
                        className="time-body"
                        fieldKey="rowText"
                        value={row.text}
                        multiline
                        inlineBold
                        editTrigger={rowEditTriggers[row.id] || 0}
                        lastDragEndRef={lastDragEndRef}
                        onNotice={onNotice}
                        onCommit={(next) => {
                          if (!next) {
                            onNotice('내용 입력 필요. 이전 값 유지');
                            return;
                          }
                          if (next !== row.text) onUpdateRow(day.id, row.id, { text: next });
                        }}
                      />
                      <LinksChips links={row.links} />
                      <button
                        type="button"
                        className="lv-ib lv-pen"
                        aria-label="내용 수정"
                        onClick={() => triggerRowTextEdit(row.id)}
                      />
                      <button
                        type="button"
                        className="lv-ib lv-more"
                        aria-label="행 메뉴"
                        onClick={(e) => onOpenMenu(e.currentTarget, menuItems)}
                      />
                      {st && (
                        <span className="lv-state" role="status" data-s={st.state}>
                          {st.message ||
                            (st.state === 'saving'
                              ? '저장 중…'
                              : st.state === 'saved'
                                ? '저장됨'
                                : st.state === 'invalid'
                                  ? '시간·내용 입력 필요'
                                  : '저장 실패')}
                          {st.state === 'failed' && (
                            <button
                              type="button"
                              className="lv-retry"
                              onClick={() => onRetryRow(day.id, row.id)}
                            >
                              다시 시도
                            </button>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}

                {drafts.map((draft) => {
                  const st = draft.status;
                  return (
                    <li
                      key={draft.tempId}
                      className={`lv-row lv-local${st?.state === 'failed' || st?.state === 'invalid' ? ' lv-failed' : ''}`}
                    >
                      <button
                        type="button"
                        className="lv-ib lv-grip"
                        aria-label="순서 이동"
                        tabIndex={-1}
                        disabled
                      />
                      <InlineCell
                        tag="span"
                        className="time-label"
                        fieldKey="rowTime"
                        value={draft.time}
                        placeholder="시간"
                        autoFocusEdit
                        onNotice={onNotice}
                        onAdvanceNext={() => triggerRowTextEdit(draft.tempId)}
                        onCancelEmptyLocal={() => {
                          if (!draft.text) onDiscardLocalRow(draft.tempId);
                        }}
                        onCommit={(next) => {
                          onCommitLocalRow(draft.tempId, next, draft.text);
                        }}
                      />
                      <InlineCell
                        tag="span"
                        className="time-body"
                        fieldKey="rowText"
                        value={draft.text}
                        placeholder="내용"
                        multiline
                        inlineBold
                        editTrigger={rowEditTriggers[draft.tempId] || 0}
                        onNotice={onNotice}
                        onCancelEmptyLocal={() => {
                          if (!draft.time) onDiscardLocalRow(draft.tempId);
                        }}
                        onCommit={(next) => {
                          onCommitLocalRow(draft.tempId, draft.time, next);
                        }}
                      />
                      <button
                        type="button"
                        className="lv-ib lv-pen"
                        aria-label="내용 수정"
                        onClick={() => triggerRowTextEdit(draft.tempId)}
                      />
                      <button
                        type="button"
                        className="lv-ib lv-more"
                        aria-label="행 메뉴"
                        onClick={(e) =>
                          onOpenMenu(e.currentTarget, [
                            {
                              label: '복사',
                              onSelect: async () => {
                                const ok = await copyText(draft.text);
                                onNotice(ok ? '복사됨' : '복사 실패');
                              },
                            },
                            { label: '링크 추가/편집', disabled: true, onSelect: () => {} },
                            { label: '후보로 보내기', disabled: true, onSelect: () => {} },
                            { label: '위로', disabled: true, onSelect: () => {} },
                            { label: '아래로', disabled: true, onSelect: () => {} },
                            {
                              label: '삭제',
                              danger: true,
                              confirm: '이 행을 삭제할까요?',
                              onSelect: () => onDiscardLocalRow(draft.tempId),
                            },
                          ])
                        }
                      />
                      {st && (
                        <span className="lv-state" role="status" data-s={st.state}>
                          {st.message ||
                            (st.state === 'saving'
                              ? '저장 중…'
                              : st.state === 'invalid'
                                ? '시간·내용 입력 필요'
                                : '저장 실패')}
                          {st.state === 'failed' && (
                            <button
                              type="button"
                              className="lv-retry"
                              onClick={() => onCommitLocalRow(draft.tempId, draft.time, draft.text)}
                            >
                              다시 시도
                            </button>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}

                <li className="lv-add">
                  <button
                    type="button"
                    className="lv-addbtn"
                    onClick={() => onAddLocalRow(day.id)}
                  >
                    + 행 추가
                  </button>
                </li>
              </ol>

              {day.note && (
                <InlineCell
                  tag="div"
                  className="day-note"
                  fieldKey="dayNote"
                  value={day.note}
                  multiline
                  inlineBold
                  onNotice={onNotice}
                  onCommit={(next) => {
                    if (next !== day.note) onUpdateDay(day.id, { note: next });
                  }}
                />
              )}

              {t && (
                <p className="living-changed">
                  수정됨 · {t.by} · {relTime(t.at)}
                </p>
              )}

              <CommentsBox
                target={day.id}
                comments={commentsByTarget[day.id] || []}
                onAdd={onAddComment}
                onDelete={onDeleteComment}
              />
            </article>
          );
        })}
      </div>
    </section>
  );
};
