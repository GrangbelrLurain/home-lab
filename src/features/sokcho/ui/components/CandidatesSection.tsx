import React, { useState } from 'react';
import type { CandidateGroup, CandidateItem, CommentItem, VoteState } from '../types';
import { copyText } from '../utils';
import type { MenuItemDef } from './ActionMenu';
import { CommentsBox } from './CommentsBox';
import { InlineCell } from './InlineCell';
import { LinksChips } from './LinksChips';
import type { ItemStatus } from './ScheduleSection';

export interface LocalDraftItem {
  tempId: string;
  groupId: string;
  name: string;
  note: string;
  status?: ItemStatus;
}

interface CandidatesSectionProps {
  groups: CandidateGroup[];
  votes: Record<string, VoteState>;
  comments: CommentItem[];
  itemStatuses: Record<string, ItemStatus>;
  groupStatuses: Record<string, ItemStatus>;
  localItems: LocalDraftItem[];
  onToggleVote: (itemId: string) => void;
  onUpdateGroup: (groupId: string, patch: Partial<Pick<CandidateGroup, 'tag' | 'sub'>>) => void;
  onUpdateItem: (itemId: string, patch: Partial<Pick<CandidateItem, 'name' | 'note'>>) => void;
  onAddLocalItem: (groupId: string) => void;
  onCommitLocalItem: (tempId: string, name: string, note: string) => void;
  onDiscardLocalItem: (tempId: string) => void;
  onDeleteItem: (itemId: string) => void;
  onOpenLinks: (kind: 'item', id: string) => void;
  onOpenSchedule: (itemId: string) => void;
  onOpenMenu: (anchor: HTMLElement, items: MenuItemDef[]) => void;
  onAddComment: (target: string, body: string) => Promise<boolean>;
  onDeleteComment: (id: number) => Promise<void>;
  onNotice: (msg: string) => void;
}

const ThumbIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M7 11v9H4v-9h3zm0 0l4-8c1.5 0 2.5 1 2.5 2.5V9h5a1.5 1.5 0 0 1 1.5 1.8l-1.3 7A2 2 0 0 1 16.7 19.5H7" />
  </svg>
);

export const CandidatesSection: React.FC<CandidatesSectionProps> = ({
  groups,
  votes,
  comments,
  itemStatuses,
  groupStatuses,
  localItems,
  onToggleVote,
  onUpdateGroup,
  onUpdateItem,
  onAddLocalItem,
  onCommitLocalItem,
  onDiscardLocalItem,
  onDeleteItem,
  onOpenLinks,
  onOpenSchedule,
  onOpenMenu,
  onAddComment,
  onDeleteComment,
  onNotice,
}) => {
  const [nameEditTriggers, setNameEditTriggers] = useState<Record<string, number>>({});

  const triggerNameEdit = (id: string) => {
    setNameEditTriggers((prev) => ({ ...prev, [id]: (prev[id] || 0) + 1 }));
  };

  return (
    <section className="section" aria-labelledby="sec-candidates">
      <div className="section-head">
        <h2 id="sec-candidates">후보</h2>
        <span className="section-badge">미정</span>
      </div>
      <div className="card">
        <div className="cand-groups">
          {groups.map((g) => {
            let maxVote = 0;
            let maxCount = 0;
            g.items.forEach((it) => {
              const up = votes[it.id]?.up || 0;
              if (up > maxVote) {
                maxVote = up;
                maxCount = 1;
              } else if (up === maxVote) {
                maxCount++;
              }
            });
            const drafts = localItems.filter((d) => d.groupId === g.id);
            const gSt = groupStatuses[g.id];

            return (
              <div key={g.id} className="cand-group" data-id={g.id} data-st={gSt?.state}>
                <div className="cand-head">
                  <div className="cand-title">
                    <span>{g.title}</span>
                    {g.tag && (
                      <InlineCell
                        tag="span"
                        className="cand-crit"
                        fieldKey="groupTag"
                        value={g.tag}
                        onNotice={onNotice}
                        onCommit={(next) => {
                          if (next !== g.tag) onUpdateGroup(g.id, { tag: next });
                        }}
                      />
                    )}
                  </div>
                  {g.sub && (
                    <InlineCell
                      tag="span"
                      className="cand-sub"
                      fieldKey="groupSub"
                      value={g.sub}
                      onNotice={onNotice}
                      onCommit={(next) => {
                        if (next !== g.sub) onUpdateGroup(g.id, { sub: next });
                      }}
                    />
                  )}
                </div>

                <ul className="chip-list">
                  {g.items.map((it) => {
                    const v = votes[it.id] || { up: 0, mine: false, voters: [] };
                    const isLeading = v.up > 0 && v.up === maxVote && maxCount === 1;
                    const st = itemStatuses[it.id];

                    const menuItems: MenuItemDef[] = [
                      {
                        label: '이름 변경',
                        onSelect: () => triggerNameEdit(it.id),
                      },
                      {
                        label: '복사',
                        onSelect: async () => {
                          const ok = await copyText(it.name);
                          onNotice(ok ? '복사됨' : '복사 실패');
                        },
                      },
                      {
                        label: '링크 추가/편집',
                        onSelect: () => onOpenLinks('item', it.id),
                      },
                      {
                        label: '일정에 넣기',
                        onSelect: () => onOpenSchedule(it.id),
                      },
                      {
                        label: '삭제',
                        danger: true,
                        confirm: `"${it.name}" 후보를 삭제할까요?\n추천·댓글은 화면에서 사라짐`,
                        onSelect: () => onDeleteItem(it.id),
                      },
                    ];

                    return (
                      <li
                        key={it.id}
                        data-id={it.id}
                        data-st={st?.state}
                        className={`chip${isLeading ? ' leading' : ''}${it.links?.length ? ' has-links' : ''}${st?.state === 'failed' ? ' lv-failed' : ''}`}
                      >
                        <InlineCell
                          tag="span"
                          className="chip-name"
                          fieldKey="itemName"
                          value={it.name}
                          placeholder="후보 이름"
                          editTrigger={nameEditTriggers[it.id] || 0}
                          onNotice={onNotice}
                          onCommit={(next) => {
                            if (!next) {
                              onNotice('이름 입력 필요. 이전 값 유지');
                              return;
                            }
                            if (next !== it.name) onUpdateItem(it.id, { name: next });
                          }}
                        />
                        {it.note && (
                          <InlineCell
                            tag="span"
                            className="chip-note"
                            fieldKey="itemNote"
                            value={it.note}
                            onNotice={onNotice}
                            onCommit={(next) => {
                              if (next !== it.note) onUpdateItem(it.id, { note: next });
                            }}
                          />
                        )}
                        <button
                          type="button"
                          className="lv-ib lv-more"
                          aria-label="후보 메뉴"
                          onClick={(e) => onOpenMenu(e.currentTarget, menuItems)}
                        />
                        <button
                          type="button"
                          className="vote-btn"
                          aria-pressed={v.mine}
                          aria-label={`${it.name} 추천`}
                          title={v.voters.length ? `추천: ${v.voters.join(', ')}` : ''}
                          onClick={() => onToggleVote(it.id)}
                        >
                          <ThumbIcon />
                          <span>{v.up}</span>
                        </button>
                        <span className="vote-who">
                          {v.voters.length ? v.voters.join(', ') : ''}
                        </span>
                        <span className="sr-only">{isLeading ? '(선두)' : ''}</span>
                        <LinksChips links={it.links} />
                      </li>
                    );
                  })}

                  {drafts.map((draft) => (
                    <li
                      key={draft.tempId}
                      data-st={draft.status?.state}
                      className={`chip lv-local${draft.status?.state === 'failed' || draft.status?.state === 'invalid' ? ' lv-failed' : ''}`}
                    >
                      <InlineCell
                        tag="span"
                        className="chip-name"
                        fieldKey="itemName"
                        value={draft.name}
                        placeholder="후보 이름"
                        autoFocusEdit
                        editTrigger={nameEditTriggers[draft.tempId] || 0}
                        onNotice={onNotice}
                        onCancelEmptyLocal={() => onDiscardLocalItem(draft.tempId)}
                        onCommit={(next) => {
                          onCommitLocalItem(draft.tempId, next, draft.note);
                        }}
                      />
                      <button
                        type="button"
                        className="lv-ib lv-more"
                        aria-label="후보 메뉴"
                        onClick={(e) =>
                          onOpenMenu(e.currentTarget, [
                            { label: '이름 변경', onSelect: () => triggerNameEdit(draft.tempId) },
                            {
                              label: '복사',
                              onSelect: async () => {
                                const ok = await copyText(draft.name);
                                onNotice(ok ? '복사됨' : '복사 실패');
                              },
                            },
                            { label: '링크 추가/편집', disabled: true, onSelect: () => {} },
                            { label: '일정에 넣기', disabled: true, onSelect: () => {} },
                            {
                              label: '삭제',
                              danger: true,
                              confirm: `"${draft.name}" 후보를 삭제할까요?`,
                              onSelect: () => onDiscardLocalItem(draft.tempId),
                            },
                          ])
                        }
                      />
                    </li>
                  ))}

                  <li className="chip-add">
                    <button
                      type="button"
                      className="lv-addbtn"
                      onClick={() => onAddLocalItem(g.id)}
                    >
                      + 후보 추가
                    </button>
                  </li>
                </ul>
              </div>
            );
          })}
        </div>
        <p className="note">주차·가격·영업시간은 후기 기준. 방문 전 재확인 필요.</p>
      </div>
      <CommentsBox
        target="candidates"
        comments={comments}
        onAdd={onAddComment}
        onDelete={onDeleteComment}
      />
    </section>
  );
};
