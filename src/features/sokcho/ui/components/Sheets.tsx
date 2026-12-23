import React, { useEffect, useRef, useState } from 'react';
import type { CandidateGroup, LinkItem, RevisionSummary, ScheduleDay } from '../types';
import { LIMITS, linkError, relTime, SOURCE_LABELS } from '../utils';

interface ModalDialogProps {
  open: boolean;
  className: string;
  titleId: string;
  onClose: () => void;
  children: React.ReactNode;
}

const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  className,
  titleId,
  onClose,
  children,
}) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={ref}
      className={className}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      {children}
    </dialog>
  );
};

/* ---------- 일정에 넣기 시트 ---------- */
interface ScheduleSheetProps {
  open: boolean;
  itemName: string;
  itemNote: string;
  days: ScheduleDay[];
  onClose: () => void;
  onConfirm: (dayId: string, time: string, memo: string) => void;
}

export const ScheduleSheet: React.FC<ScheduleSheetProps> = ({
  open,
  itemName,
  itemNote,
  days,
  onClose,
  onConfirm,
}) => {
  const [dayId, setDayId] = useState(days[0]?.id || '');
  const [time, setTime] = useState('');
  const [memo, setMemo] = useState(itemNote);
  const timeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setDayId(days[0]?.id || '');
      setTime('');
      setMemo(itemNote);
      setTimeout(() => timeRef.current?.focus({ preventScroll: true }), 30);
    }
  }, [open, days, itemNote]);

  return (
    <ModalDialog
      open={open}
      className="living-dlg lv-sheet"
      titleId="lv-schedule-title"
      onClose={onClose}
    >
      <h2 id="lv-schedule-title">일정에 넣기</h2>
      <div className="lv-sheet-body">
        <p className="lv-sheet-sub">{itemName}</p>
        <div className="lv-field">
          <div className="lv-flabel">날짜</div>
          <div className="lv-pills" role="radiogroup" aria-label="날짜">
            {days.map((d) => (
              <button
                key={d.id}
                type="button"
                className="lv-pill"
                role="radio"
                aria-checked={d.id === dayId}
                onClick={() => setDayId(d.id)}
              >
                {d.date}
              </button>
            ))}
          </div>
        </div>
        <label className="lv-field">
          <span className="lv-flabel">시간</span>
          <input
            ref={timeRef}
            type="text"
            className="lv-input"
            maxLength={LIMITS.rowTime}
            placeholder="예: 14:00, 점심"
            value={time}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <label className="lv-field">
          <span className="lv-flabel">메모 (선택)</span>
          <input
            type="text"
            className="lv-input"
            maxLength={LIMITS.itemNote}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </label>
      </div>
      <div className="lv-sheet-foot">
        <button type="button" className="living-btn" onClick={onClose}>
          취소
        </button>
        <button
          type="button"
          className="living-btn lv-sheet-ok"
          onClick={() => {
            onConfirm(dayId, time.trim() || '미정', memo.trim());
            onClose();
          }}
        >
          넣기
        </button>
      </div>
    </ModalDialog>
  );
};

/* ---------- 후보로 보내기 시트 ---------- */
interface UnscheduleSheetProps {
  open: boolean;
  rowText: string;
  groups: CandidateGroup[];
  onClose: () => void;
  onConfirm: (groupId: string) => void;
}

export const UnscheduleSheet: React.FC<UnscheduleSheetProps> = ({
  open,
  rowText,
  groups,
  onClose,
  onConfirm,
}) => {
  const [groupId, setGroupId] = useState(groups[0]?.id || '');

  useEffect(() => {
    if (open) {
      setGroupId(groups[0]?.id || '');
    }
  }, [open, groups]);

  const flat = rowText.replace(/\s*\n\s*/g, ' ');
  const summary = flat.length > 80 ? `${flat.slice(0, 80)}…` : flat;

  return (
    <ModalDialog
      open={open}
      className="living-dlg lv-sheet"
      titleId="lv-unschedule-title"
      onClose={onClose}
    >
      <h2 id="lv-unschedule-title">후보로 보내기</h2>
      <div className="lv-sheet-body">
        <p className="lv-sheet-sub">{summary}</p>
        <div className="lv-field">
          <div className="lv-flabel">그룹</div>
          <div className="lv-pills" role="radiogroup" aria-label="그룹">
            {groups.map((g) => (
              <button
                key={g.id}
                type="button"
                className="lv-pill"
                role="radio"
                aria-checked={g.id === groupId}
                onClick={() => setGroupId(g.id)}
              >
                {g.title}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="lv-sheet-foot">
        <button type="button" className="living-btn" onClick={onClose}>
          취소
        </button>
        <button
          type="button"
          className="living-btn lv-sheet-ok"
          onClick={() => {
            onConfirm(groupId);
            onClose();
          }}
        >
          보내기
        </button>
      </div>
    </ModalDialog>
  );
};

/* ---------- 참고 링크 시트 ---------- */
interface LinksSheetProps {
  open: boolean;
  subjectName: string;
  initialLinks: LinkItem[];
  onClose: () => void;
  onSave: (nextLinks: LinkItem[]) => void;
}

export const LinksSheet: React.FC<LinksSheetProps> = ({
  open,
  subjectName,
  initialLinks,
  onClose,
  onSave,
}) => {
  const [slots, setSlots] = useState<{ url: string; title: string }[]>([
    { url: '', title: '' },
    { url: '', title: '' },
    { url: '', title: '' },
  ]);
  const [errorMsg, setErrorMsg] = useState('');
  const urlRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    if (open) {
      const next = Array.from({ length: LIMITS.maxLinks }, (_, i) => ({
        url: initialLinks[i]?.url || '',
        title: initialLinks[i]?.title || '',
      }));
      setSlots(next);
      setErrorMsg('');
      const firstEmptyIdx = next.findIndex((s) => !s.url);
      const focusIdx = firstEmptyIdx >= 0 ? firstEmptyIdx : 0;
      setTimeout(() => urlRefs.current[focusIdx]?.focus({ preventScroll: true }), 30);
    }
  }, [open, initialLinks]);

  const flatName = subjectName.replace(/\s*\n\s*/g, ' ');
  const summary = flatName.length > 60 ? `${flatName.slice(0, 60)}…` : flatName;

  const handleSave = () => {
    const out: LinkItem[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < slots.length; i++) {
      const u = slots[i].url.trim();
      const t = slots[i].title.trim();
      if (!u && !t) continue;
      const err = linkError(u) || (seen.has(u) ? '같은 주소가 중복됨' : '');
      if (err) {
        setErrorMsg(`링크 ${i + 1}: ${err}`);
        urlRefs.current[i]?.focus({ preventScroll: true });
        return;
      }
      seen.add(u);
      out.push(t ? { title: t, url: u } : { url: u });
    }
    onSave(out);
    onClose();
  };

  return (
    <ModalDialog
      open={open}
      className="living-dlg lv-sheet"
      titleId="lv-links-title"
      onClose={onClose}
    >
      <h2 id="lv-links-title">참고 링크</h2>
      <div className="lv-sheet-body">
        <p className="lv-sheet-sub">{summary}</p>
        {slots.map((slot, i) => (
          <div key={i} className="lv-field lv-linkslot">
            <div className="lv-linkhead">
              <span className="lv-flabel">링크 {i + 1}</span>
              <button
                type="button"
                className="lv-linkdel"
                onClick={() => {
                  setSlots((prev) =>
                    prev.map((s, idx) => (idx === i ? { url: '', title: '' } : s)),
                  );
                  urlRefs.current[i]?.focus({ preventScroll: true });
                }}
              >
                삭제
              </button>
            </div>
            <input
              ref={(el) => {
                urlRefs.current[i] = el;
              }}
              type="url"
              inputMode="url"
              className="lv-input"
              maxLength={LIMITS.linkUrl}
              placeholder="https://…"
              autoCapitalize="off"
              autoComplete="off"
              spellCheck={false}
              aria-label={`링크 ${i + 1} 주소`}
              value={slot.url}
              onChange={(e) => {
                const v = e.target.value;
                setSlots((prev) => prev.map((s, idx) => (idx === i ? { ...s, url: v } : s)));
              }}
            />
            <input
              type="text"
              className="lv-input lv-input-sm"
              maxLength={LIMITS.linkTitle}
              placeholder="제목 (선택, 비우면 도메인 표시)"
              aria-label={`링크 ${i + 1} 제목`}
              value={slot.title}
              onChange={(e) => {
                const v = e.target.value;
                setSlots((prev) => prev.map((s, idx) => (idx === i ? { ...s, title: v } : s)));
              }}
            />
          </div>
        ))}
        <p className="lv-err" role="alert">
          {errorMsg}
        </p>
      </div>
      <div className="lv-sheet-foot">
        <button type="button" className="living-btn" onClick={onClose}>
          취소
        </button>
        <button type="button" className="living-btn lv-sheet-ok" onClick={handleSave}>
          저장
        </button>
      </div>
    </ModalDialog>
  );
};

/* ---------- 수정 이력 모달 ---------- */
interface RevisionDialogProps {
  open: boolean;
  revisions: RevisionSummary[] | null;
  error: boolean;
  onClose: () => void;
  onRevert: (rev: number) => Promise<void>;
}

export const RevisionDialog: React.FC<RevisionDialogProps> = ({
  open,
  revisions,
  error,
  onClose,
  onRevert,
}) => {
  const [revertingRev, setRevertingRev] = useState<number | null>(null);

  return (
    <ModalDialog
      open={open}
      className="living-dlg"
      titleId="living-dlg-title"
      onClose={onClose}
    >
      <div className="living-dlg-head">
        <h2 id="living-dlg-title">이력</h2>
        <button type="button" className="living-btn" onClick={onClose}>
          닫기
        </button>
      </div>
      <ul className="living-revs">
        {error ? (
          <li className="living-rev-empty">이력을 불러오지 못함</li>
        ) : revisions === null ? (
          <li className="living-rev-empty">불러오는 중</li>
        ) : revisions.length === 0 ? (
          <li className="living-rev-empty">이력 없음</li>
        ) : (
          revisions.map((v, i) => (
            <li key={v.rev} className="living-rev">
              <div className="living-rev-top">
                <b>rev {v.rev}</b>
                <span>
                  {v.author} · {SOURCE_LABELS[v.source] || v.source} · {relTime(v.created_at)}
                </span>
              </div>
              {v.message && <div className="living-rev-msg">{v.message}</div>}
              {i === 0 ? (
                <div className="living-rev-now">현재 버전</div>
              ) : (
                <button
                  type="button"
                  className="living-btn"
                  disabled={revertingRev !== null}
                  onClick={async () => {
                    if (!window.confirm(`rev ${v.rev} 내용으로 되돌리기?\n현재 내용은 이력에 남음`)) {
                      return;
                    }
                    setRevertingRev(v.rev);
                    await onRevert(v.rev);
                    setRevertingRev(null);
                  }}
                >
                  이 버전으로 되돌리기
                </button>
              )}
            </li>
          ))
        )}
      </ul>
    </ModalDialog>
  );
};
