import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  deleteComment,
  fetchContent,
  fetchRevisions,
  fetchState,
  postComment,
  postOps,
  putCheck,
  putVote,
  revertRevision,
} from './api';
import { ActionMenu, type MenuItemDef } from './components/ActionMenu';
import { CandidatesSection, type LocalDraftItem } from './components/CandidatesSection';
import { ChecklistSection } from './components/ChecklistSection';
import { type ItemStatus, type LocalDraftRow, ScheduleSection } from './components/ScheduleSection';
import {
  LinksSheet,
  RevisionDialog,
  ScheduleSheet,
  UnscheduleSheet,
} from './components/Sheets';
import {
  HeroSection,
  OverviewSection,
  RefsSection,
  WeatherSection,
} from './components/StaticSections';
import { SOKCHO_STATIC } from './docData';
import type {
  CandidateItem,
  CheckState,
  CommentItem,
  ContentOp,
  ContentResponse,
  DocContent,
  LinkItem,
  RevisionSummary,
  ScheduleDay,
  ScheduleRow,
  VoteState,
} from './types';

interface SokchoDocPageProps {
  doc: string;
  onNavigate: (path: string) => void;
}

interface QueuedJob {
  build: (currentModel: ContentResponse) => ContentOp[] | null;
  onOk?: (data: ContentResponse) => void;
  onFail?: (why: 'conflict' | 'http' | 'net', err?: unknown) => void;
  onSkip?: () => void;
}

const POLL_MS = 30000;

function loadCachedModel(doc: string): ContentResponse | null {
  try {
    const raw = localStorage.getItem(`living:${doc}`);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (v && Number.isInteger(v.rev) && v.content?.schedule && v.content?.candidates) {
      return v as ContentResponse;
    }
  } catch {
    // ignore
  }
  return null;
}

function saveCachedModel(doc: string, m: ContentResponse) {
  try {
    localStorage.setItem(`living:${doc}`, JSON.stringify(m));
  } catch {
    // ignore
  }
}

export const SokchoDocPage: React.FC<SokchoDocPageProps> = ({ doc, onNavigate }) => {
  const staticConfig = doc === 'sample-trip' ? SOKCHO_STATIC : null;

  useEffect(() => {
    document.title = staticConfig ? `${staticConfig.title} (${staticConfig.datePill})` : doc;
  }, [staticConfig, doc]);

  // Content model
  const [model, setModel] = useState<ContentResponse | null>(() => loadCachedModel(doc));
  const modelRef = useRef<ContentResponse | null>(model);
  modelRef.current = model;
  const [notFound, setNotFound] = useState(false);

  // Collab state
  const [me, setMe] = useState<{ email: string; name: string } | null>(null);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [checks, setChecks] = useState<Record<string, CheckState>>({});
  const [votes, setVotes] = useState<Record<string, VoteState>>({});

  // UI feedback
  const [noticeState, setNoticeState] = useState<{ msg: string; show: boolean }>({
    msg: '',
    show: false,
  });
  const noticeTimerRef = useRef<number>(0);

  const [toastState, setToastState] = useState<{
    msg: string;
    show: boolean;
    undo?: () => void;
  }>({ msg: '', show: false });
  const toastTimerRef = useRef<number>(0);

  // Statuses & drafts
  const [rowStatuses, setRowStatuses] = useState<Record<string, ItemStatus>>({});
  const [dayStatuses, setDayStatuses] = useState<Record<string, ItemStatus>>({});
  const [itemStatuses, setItemStatuses] = useState<Record<string, ItemStatus>>({});
  const [groupStatuses, setGroupStatuses] = useState<Record<string, ItemStatus>>({});
  const [localRows, setLocalRows] = useState<LocalDraftRow[]>([]);
  const [localItems, setLocalItems] = useState<LocalDraftItem[]>([]);
  const statusTimersRef = useRef<Record<string, number>>({});

  // Modals & Menus
  const [menuState, setMenuState] = useState<{ anchor: HTMLElement | null; items: MenuItemDef[] }>({
    anchor: null,
    items: [],
  });
  const [linksModal, setLinksModal] = useState<{
    kind: 'row' | 'item';
    id: string;
    name: string;
    links: LinkItem[];
  } | null>(null);
  const [scheduleModal, setScheduleModal] = useState<CandidateItem | null>(null);
  const [unscheduleModal, setUnscheduleModal] = useState<{
    dayId: string;
    row: ScheduleRow;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<RevisionSummary[] | null>(null);
  const [revisionsErr, setRevisionsErr] = useState(false);

  // Sync & Queue refs
  const epochRef = useRef(0);
  const inflightRef = useRef(false);
  const lastFetchRef = useRef(0);
  const queueRef = useRef<QueuedJob[]>([]);
  const queueRunningRef = useRef(false);
  const draggingRef = useRef(false);

  const showNotice = useCallback((msg: string, sticky = false) => {
    setNoticeState({ msg, show: true });
    window.clearTimeout(noticeTimerRef.current);
    if (!sticky) {
      noticeTimerRef.current = window.setTimeout(() => {
        setNoticeState((prev) => ({ ...prev, show: false }));
      }, 4000);
    }
  }, []);

  const hideNotice = useCallback(() => {
    setNoticeState((prev) => ({ ...prev, show: false }));
  }, []);

  const showToast = useCallback((msg: string, undo?: () => void) => {
    setToastState({ msg, show: true, undo });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setToastState((prev) => ({ ...prev, show: false }));
    }, 9000);
  }, []);

  const handleNetError = useCallback(
    (err: unknown, what: string) => {
      if (err instanceof ApiError && err.auth) {
        showNotice('로그인 만료. 새로고침 필요', true);
      } else {
        showNotice(`${what} 실패. 잠시 후 다시 시도`);
      }
    },
    [showNotice],
  );

  const adoptModel = useCallback(
    (next: ContentResponse) => {
      if (!next?.content) return;
      const cur = modelRef.current;
      if (cur && next.rev < cur.rev) return;
      modelRef.current = next;
      setModel(next);
      saveCachedModel(doc, next);
      setNotFound(false);
    },
    [doc],
  );

  const setTimedStatus = useCallback(
    (
      setter: React.Dispatch<React.SetStateAction<Record<string, ItemStatus>>>,
      id: string,
      st: ItemStatus | null,
    ) => {
      window.clearTimeout(statusTimersRef.current[id]);
      setter((prev) => {
        const next = { ...prev };
        if (st) next[id] = st;
        else delete next[id];
        return next;
      });
      if (st?.state === 'saved') {
        statusTimersRef.current[id] = window.setTimeout(() => {
          setter((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        }, 1500);
      }
    },
    [],
  );

  // Load state & content
  const loadContent = useCallback(async () => {
    try {
      const data = await fetchContent(doc);
      adoptModel(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
      } else {
        handleNetError(err, '일정 불러오기');
      }
    }
  }, [doc, adoptModel, handleNetError]);

  const loadState = useCallback(async () => {
    if (inflightRef.current) return;
    inflightRef.current = true;
    const e0 = epochRef.current;
    lastFetchRef.current = Date.now();
    try {
      const s = await fetchState(doc);
      if (e0 !== epochRef.current) {
        window.setTimeout(() => loadState(), 800);
        return;
      }
      setMe(s.me);
      setComments(s.comments || []);
      setChecks(s.checks || {});
      setVotes(s.votes || {});
      hideNotice();
      const curRev = modelRef.current?.rev || 0;
      if (s.content_rev && s.content_rev > curRev) {
        await loadContent();
      } else if (!modelRef.current) {
        await loadContent();
      }
    } catch (err) {
      handleNetError(err, '공유 데이터 불러오기');
    } finally {
      inflightRef.current = false;
    }
  }, [doc, hideNotice, loadContent, handleNetError]);

  useEffect(() => {
    setModel(loadCachedModel(doc));
    setNotFound(false);
    loadState();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadState();
    }, POLL_MS);
    const refreshIfStale = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastFetchRef.current > 5000) {
        loadState();
      }
    };
    document.addEventListener('visibilitychange', refreshIfStale);
    window.addEventListener('focus', refreshIfStale);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshIfStale);
      window.removeEventListener('focus', refreshIfStale);
    };
  }, [doc, loadState]);

  // Warn before unload if unsaved/failed
  const hasFailed = useMemo(() => {
    const checkFailed = (m: Record<string, ItemStatus>) =>
      Object.values(m).some((s) => s.state === 'failed' || s.state === 'invalid');
    return (
      checkFailed(rowStatuses) ||
      checkFailed(dayStatuses) ||
      checkFailed(itemStatuses) ||
      checkFailed(groupStatuses) ||
      localRows.some((d) => d.status?.state === 'failed' || d.status?.state === 'invalid') ||
      localItems.some((d) => d.status?.state === 'failed' || d.status?.state === 'invalid')
    );
  }, [rowStatuses, dayStatuses, itemStatuses, groupStatuses, localRows, localItems]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (queueRunningRef.current || queueRef.current.length > 0 || hasFailed) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasFailed]);

  // Serial ops queue
  const pumpQueue = useCallback(async () => {
    if (queueRunningRef.current) return;
    const job = queueRef.current.shift();
    if (!job) return;
    const cur = modelRef.current;
    if (!cur) {
      job.onSkip?.();
      pumpQueue();
      return;
    }
    const ops = job.build(cur);
    if (!ops || ops.length === 0) {
      job.onSkip?.();
      pumpQueue();
      return;
    }
    queueRunningRef.current = true;
    try {
      const data = await postOps(doc, cur.rev, ops);
      adoptModel(data);
      job.onOk?.(data);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 409 && err.latest) {
          adoptModel(err.latest);
          showNotice('다른 수정과 겹침. 최신 내용 반영, 입력은 유지');
          job.onFail?.('conflict', err);
        } else if (err.status === 400) {
          showNotice(`입력값 확인 필요${err.detail ? `: ${err.detail}` : ''}`);
          job.onFail?.('http', err);
        } else if (err.status === 423) {
          showNotice('보관된 문서. 수정 불가');
          job.onFail?.('http', err);
        } else {
          handleNetError(err, '저장');
          job.onFail?.(err.auth ? 'http' : 'net', err);
        }
      } else {
        handleNetError(err, '저장');
        job.onFail?.('net', err);
      }
    } finally {
      queueRunningRef.current = false;
      pumpQueue();
    }
  }, [doc, adoptModel, showNotice, handleNetError]);

  const enqueueOp = useCallback(
    (job: QueuedJob) => {
      queueRef.current.push(job);
      pumpQueue();
    },
    [pumpQueue],
  );

  // Helper to update model optimistically
  const mutateModelOptimistic = useCallback(
    (updater: (prev: DocContent) => DocContent) => {
      const cur = modelRef.current;
      if (!cur) return;
      const next: ContentResponse = {
        ...cur,
        content: updater(cur.content),
      };
      modelRef.current = next;
      setModel(next);
    },
    [],
  );

  // ---------- Checks ----------
  const handleToggleCheck = async (itemId: string, checked: boolean) => {
    const prev = checks[itemId];
    setChecks((c) => ({
      ...c,
      [itemId]: { checked, by: me?.name || '', at: new Date().toISOString() },
    }));
    epochRef.current++;
    try {
      await putCheck(doc, itemId, checked);
    } catch (err) {
      setChecks((c) => {
        const next = { ...c };
        if (prev) next[itemId] = prev;
        else delete next[itemId];
        return next;
      });
      handleNetError(err, '체크 저장');
    } finally {
      epochRef.current++;
    }
  };

  // ---------- Votes ----------
  const handleToggleVote = async (itemId: string) => {
    const cur = votes[itemId] || { up: 0, mine: false, voters: [] };
    const nextMine = !cur.mine;
    const myName = me?.name || '나';
    const nextVoters = cur.voters.filter((v) => v !== myName);
    if (nextMine) nextVoters.push(myName);

    setVotes((v) => ({
      ...v,
      [itemId]: { up: nextVoters.length, mine: nextMine, voters: nextVoters },
    }));
    epochRef.current++;
    try {
      await putVote(doc, itemId, nextMine ? 1 : 0);
    } catch (err) {
      setVotes((v) => ({ ...v, [itemId]: cur }));
      handleNetError(err, '추천 저장');
    } finally {
      epochRef.current++;
    }
  };

  // ---------- Comments ----------
  const commentsByTarget = useMemo(() => {
    const map: Record<string, CommentItem[]> = {};
    for (const c of comments) {
      (map[c.target] ||= []).push(c);
    }
    return map;
  }, [comments]);

  const handleAddComment = async (target: string, body: string): Promise<boolean> => {
    epochRef.current++;
    try {
      const comment = await postComment(doc, target, body);
      setComments((prev) => [...prev, comment]);
      return true;
    } catch (err) {
      handleNetError(err, '댓글 등록');
      return false;
    } finally {
      epochRef.current++;
    }
  };

  const handleDeleteComment = async (id: number) => {
    epochRef.current++;
    try {
      await deleteComment(doc, id);
      setComments((prev) => prev.filter((c) => c.id !== id));
    } catch (err) {
      handleNetError(err, '댓글 삭제');
    } finally {
      epochRef.current++;
    }
  };

  // ---------- Schedule & Candidate Ops ----------
  const handleUpdateDay = (
    dayId: string,
    patch: Partial<Pick<ScheduleDay, 'date' | 'title' | 'tag' | 'note'>>,
  ) => {
    mutateModelOptimistic((c) => ({
      ...c,
      schedule: {
        days: c.schedule.days.map((d) => (d.id === dayId ? { ...d, ...patch } : d)),
      },
    }));
    setTimedStatus(setDayStatuses, dayId, { state: 'saving' });
    enqueueOp({
      build: (m) => {
        if (!m.content.schedule.days.some((d) => d.id === dayId)) return null;
        return [{ op: 'update_day', day: dayId, ...patch }];
      },
      onOk: () => setTimedStatus(setDayStatuses, dayId, { state: 'saved' }),
      onFail: () => {
        setTimedStatus(setDayStatuses, dayId, { state: 'failed' });
        showNotice('저장 실패. 항목을 눌러 다시 시도');
      },
    });
  };

  const handleUpdateRow = (
    dayId: string,
    rowId: string,
    patch: Partial<Pick<ScheduleRow, 'time' | 'text'>>,
  ) => {
    mutateModelOptimistic((c) => ({
      ...c,
      schedule: {
        days: c.schedule.days.map((d) =>
          d.id === dayId
            ? { ...d, rows: d.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) }
            : d,
        ),
      },
    }));
    setTimedStatus(setRowStatuses, rowId, { state: 'saving' });
    enqueueOp({
      build: (m) => {
        const d = m.content.schedule.days.find((x) => x.id === dayId);
        if (!d?.rows.some((r) => r.id === rowId)) return null;
        return [{ op: 'update_row', day: dayId, row: rowId, ...patch }];
      },
      onOk: () => setTimedStatus(setRowStatuses, rowId, { state: 'saved' }),
      onFail: () => setTimedStatus(setRowStatuses, rowId, { state: 'failed' }),
    });
  };

  const handleRetryRow = (dayId: string, rowId: string) => {
    const row = modelRef.current?.content.schedule.days
      .find((d) => d.id === dayId)
      ?.rows.find((r) => r.id === rowId);
    if (!row) return;
    handleUpdateRow(dayId, rowId, { time: row.time, text: row.text });
  };

  const handleAddLocalRow = (dayId: string) => {
    const tempId = `local-r-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setLocalRows((prev) => [...prev, { tempId, dayId, time: '', text: '' }]);
  };

  const handleDiscardLocalRow = (tempId: string) => {
    setLocalRows((prev) => prev.filter((r) => r.tempId !== tempId));
  };

  const handleCommitLocalRow = (tempId: string, time: string, text: string) => {
    if (!time && !text) {
      handleDiscardLocalRow(tempId);
      return;
    }
    if (!time || !text) {
      setLocalRows((prev) =>
        prev.map((r) =>
          r.tempId === tempId
            ? { ...r, time, text, status: { state: 'invalid', message: '시간·내용 입력 필요' } }
            : r,
        ),
      );
      return;
    }
    const target = localRows.find((r) => r.tempId === tempId);
    if (!target) return;
    const dayId = target.dayId;

    setLocalRows((prev) =>
      prev.map((r) =>
        r.tempId === tempId ? { ...r, time, text, status: { state: 'saving' } } : r,
      ),
    );
    enqueueOp({
      build: (m) => {
        const d = m.content.schedule.days.find((x) => x.id === dayId);
        if (!d) return null;
        const after = d.rows.length > 0 ? d.rows[d.rows.length - 1].id : undefined;
        return [{ op: 'add_row', day: dayId, time, text, ...(after ? { after } : {}) }];
      },
      onOk: (data) => {
        setLocalRows((prev) => prev.filter((r) => r.tempId !== tempId));
        const d = data.content.schedule.days.find((x) => x.id === dayId);
        const added = d?.rows.find((r) => r.time === time && r.text === text);
        if (added) setTimedStatus(setRowStatuses, added.id, { state: 'saved' });
      },
      onFail: () => {
        setLocalRows((prev) =>
          prev.map((r) =>
            r.tempId === tempId ? { ...r, status: { state: 'failed' } } : r,
          ),
        );
      },
    });
  };

  const handleMoveRow = (dayId: string, rowId: string, afterId: string | null) => {
    const snapshot = modelRef.current;
    mutateModelOptimistic((c) => ({
      ...c,
      schedule: {
        days: c.schedule.days.map((d) => {
          if (d.id !== dayId) return d;
          const idx = d.rows.findIndex((r) => r.id === rowId);
          if (idx < 0) return d;
          const rows = [...d.rows];
          const [moved] = rows.splice(idx, 1);
          const insertAt = afterId === null ? 0 : rows.findIndex((r) => r.id === afterId) + 1;
          rows.splice(insertAt < 0 ? rows.length : insertAt, 0, moved);
          return { ...d, rows };
        }),
      },
    }));

    enqueueOp({
      build: () => [{ op: 'move_row', day: dayId, row: rowId, after: afterId }],
      onFail: () => {
        if (snapshot) adoptModel(snapshot);
        showNotice('순서 변경 실패. 되돌림');
      },
    });
  };

  const handleDeleteRow = (dayId: string, rowId: string) => {
    const snapshot = modelRef.current;
    mutateModelOptimistic((c) => ({
      ...c,
      schedule: {
        days: c.schedule.days.map((d) =>
          d.id === dayId ? { ...d, rows: d.rows.filter((r) => r.id !== rowId) } : d,
        ),
      },
    }));
    enqueueOp({
      build: () => [{ op: 'delete_row', day: dayId, row: rowId }],
      onFail: (why) => {
        if (why !== 'conflict' && snapshot) adoptModel(snapshot);
        showNotice('행 삭제 실패. 복원');
      },
    });
  };

  const handleUpdateGroup = (
    groupId: string,
    patch: Partial<{ tag: string; sub: string }>,
  ) => {
    mutateModelOptimistic((c) => ({
      ...c,
      candidates: {
        groups: c.candidates.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)),
      },
    }));
    setTimedStatus(setGroupStatuses, groupId, { state: 'saving' });
    enqueueOp({
      build: () => [{ op: 'update_group', group: groupId, ...patch }],
      onOk: () => setTimedStatus(setGroupStatuses, groupId, { state: 'saved' }),
      onFail: () => {
        setTimedStatus(setGroupStatuses, groupId, { state: 'failed' });
        showNotice('저장 실패. 항목을 눌러 다시 시도');
      },
    });
  };

  const handleUpdateItem = (
    itemId: string,
    patch: Partial<Pick<CandidateItem, 'name' | 'note'>>,
  ) => {
    mutateModelOptimistic((c) => ({
      ...c,
      candidates: {
        groups: c.candidates.groups.map((g) => ({
          ...g,
          items: g.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
        })),
      },
    }));
    setTimedStatus(setItemStatuses, itemId, { state: 'saving' });
    enqueueOp({
      build: () => [{ op: 'update_item', item: itemId, ...patch }],
      onOk: () => setTimedStatus(setItemStatuses, itemId, { state: 'saved' }),
      onFail: () => {
        setTimedStatus(setItemStatuses, itemId, { state: 'failed' });
        showNotice('저장 실패. 항목을 눌러 다시 시도');
      },
    });
  };

  const handleAddLocalItem = (groupId: string) => {
    const tempId = `local-i-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setLocalItems((prev) => [...prev, { tempId, groupId, name: '', note: '' }]);
  };

  const handleDiscardLocalItem = (tempId: string) => {
    setLocalItems((prev) => prev.filter((it) => it.tempId !== tempId));
  };

  const handleCommitLocalItem = (tempId: string, name: string, note: string) => {
    if (!name) {
      handleDiscardLocalItem(tempId);
      return;
    }
    const target = localItems.find((it) => it.tempId === tempId);
    if (!target) return;
    const groupId = target.groupId;

    setLocalItems((prev) =>
      prev.map((it) =>
        it.tempId === tempId ? { ...it, name, note, status: { state: 'saving' } } : it,
      ),
    );
    enqueueOp({
      build: (m) => {
        const g = m.content.candidates.groups.find((x) => x.id === groupId);
        if (!g) return null;
        const after = g.items.length > 0 ? g.items[g.items.length - 1].id : undefined;
        return [{ op: 'add_item', group: groupId, name, note, ...(after ? { after } : {}) }];
      },
      onOk: (data) => {
        setLocalItems((prev) => prev.filter((it) => it.tempId !== tempId));
        const g = data.content.candidates.groups.find((x) => x.id === groupId);
        const added = g?.items.find((it) => it.name === name);
        if (added) setTimedStatus(setItemStatuses, added.id, { state: 'saved' });
      },
      onFail: () => {
        setLocalItems((prev) =>
          prev.map((it) =>
            it.tempId === tempId ? { ...it, status: { state: 'failed' } } : it,
          ),
        );
        showNotice('저장 실패. 후보 이름을 눌러 다시 시도');
      },
    });
  };

  const handleDeleteItem = (itemId: string) => {
    const snapshot = modelRef.current;
    mutateModelOptimistic((c) => ({
      ...c,
      candidates: {
        groups: c.candidates.groups.map((g) => ({
          ...g,
          items: g.items.filter((it) => it.id !== itemId),
        })),
      },
    }));
    enqueueOp({
      build: () => [{ op: 'delete_item', item: itemId }],
      onFail: (why) => {
        if (why !== 'conflict' && snapshot) adoptModel(snapshot);
        showNotice('후보 삭제 실패. 복원');
      },
    });
  };

  // ---------- Links ----------
  const openLinksFor = (kind: 'row' | 'item', id: string) => {
    const cur = modelRef.current;
    if (!cur) return;
    if (kind === 'row') {
      for (const d of cur.content.schedule.days) {
        const r = d.rows.find((x) => x.id === id);
        if (r) {
          setLinksModal({ kind: 'row', id, name: r.text, links: r.links || [] });
          return;
        }
      }
    } else {
      for (const g of cur.content.candidates.groups) {
        const it = g.items.find((x) => x.id === id);
        if (it) {
          setLinksModal({ kind: 'item', id, name: it.name, links: it.links || [] });
          return;
        }
      }
    }
    showNotice('항목을 찾지 못함. 새로고침 필요');
  };

  const saveLinks = (kind: 'row' | 'item', id: string, nextLinks: LinkItem[], prevLinks: LinkItem[]) => {
    const sig = (l: LinkItem[]) => l.map((x) => `${x.title || ''}\x01${x.url}`).join('\x02');
    if (sig(nextLinks) === sig(prevLinks)) return;

    const sendLinks = (linksToSave: LinkItem[], onSuccess?: () => void) => {
      mutateModelOptimistic((c) => {
        if (kind === 'row') {
          return {
            ...c,
            schedule: {
              days: c.schedule.days.map((d) => ({
                ...d,
                rows: d.rows.map((r) => (r.id === id ? { ...r, links: linksToSave } : r)),
              })),
            },
          };
        }
        return {
          ...c,
          candidates: {
            groups: c.candidates.groups.map((g) => ({
              ...g,
              items: g.items.map((it) => (it.id === id ? { ...it, links: linksToSave } : it)),
            })),
          },
        };
      });

      enqueueOp({
        build: (m) => {
          if (kind === 'row') {
            const d = m.content.schedule.days.find((x) => x.rows.some((r) => r.id === id));
            if (!d) return null;
            return [{ op: 'update_row', day: d.id, row: id, links: linksToSave }];
          }
          return [{ op: 'update_item', item: id, links: linksToSave }];
        },
        onOk: () => onSuccess?.(),
        onFail: () => loadContent(),
      });
    };

    sendLinks(nextLinks, () => {
      showToast(nextLinks.length ? '링크 저장됨' : '링크 삭제됨', () => {
        sendLinks(prevLinks, () => showNotice('되돌림'));
      });
    });
  };

  // ---------- Schedule <-> Candidate ----------
  const openScheduleFor = (itemId: string) => {
    const cur = modelRef.current;
    if (!cur) return;
    if (!cur.content.schedule.days.length) {
      showNotice('일정 날짜가 없음');
      return;
    }
    for (const g of cur.content.candidates.groups) {
      const it = g.items.find((x) => x.id === itemId);
      if (it) {
        setScheduleModal(it);
        return;
      }
    }
    showNotice('후보를 찾지 못함. 새로고침 필요');
  };

  const handleScheduleItem = (itemId: string, dayId: string, time: string, memo: string) => {
    let origin: { groupId: string; prevId: string | null } | null = null;
    enqueueOp({
      build: (m) => {
        for (const g of m.content.candidates.groups) {
          const i = g.items.findIndex((x) => x.id === itemId);
          if (i >= 0) {
            origin = { groupId: g.id, prevId: i > 0 ? g.items[i - 1].id : null };
            return [{ op: 'schedule_item', item: itemId, day: dayId, time, memo }];
          }
        }
        showNotice('후보가 이미 바뀜. 최신 내용으로 갱신');
        return null;
      },
      onOk: (data) => {
        const d = data.content.schedule.days.find((x) => x.id === dayId);
        const row = d?.rows.find((r) => r.from === itemId);
        showToast(
          `${d ? d.date : '일정'}에 넣음`,
          row && origin
            ? () => {
                const orig = origin!;
                enqueueOp({
                  build: () => [
                    {
                      op: 'unschedule_row',
                      day: dayId,
                      row: row.id,
                      toGroup: orig.groupId,
                      after: orig.prevId,
                    },
                  ],
                  onOk: () => showNotice('되돌림'),
                });
              }
            : undefined,
        );
      },
    });
  };

  const openUnscheduleFor = (rowId: string) => {
    const cur = modelRef.current;
    if (!cur) return;
    if (!cur.content.candidates.groups.length) {
      showNotice('후보 그룹이 없음');
      return;
    }
    for (const d of cur.content.schedule.days) {
      const r = d.rows.find((x) => x.id === rowId);
      if (r) {
        setUnscheduleModal({ dayId: d.id, row: r });
        return;
      }
    }
    showNotice('행을 찾지 못함. 새로고침 필요');
  };

  const handleUnscheduleRow = (rowId: string, dayId: string, groupId: string) => {
    let snap: { time: string; text: string; from?: string; prevId: string | null; dayId: string } | null = null;
    let beforeIds = new Set<string>();

    enqueueOp({
      build: (m) => {
        const d = m.content.schedule.days.find((x) => x.id === dayId);
        const idx = d ? d.rows.findIndex((x) => x.id === rowId) : -1;
        if (!d || idx < 0) {
          showNotice('행이 이미 바뀜. 최신 내용으로 갱신');
          return null;
        }
        const r = d.rows[idx];
        snap = {
          time: r.time,
          text: r.text,
          from: r.from,
          prevId: idx > 0 ? d.rows[idx - 1].id : null,
          dayId: d.id,
        };
        const g = m.content.candidates.groups.find((x) => x.id === groupId);
        beforeIds = new Set(g ? g.items.map((x) => x.id) : []);
        return [{ op: 'unschedule_row', day: dayId, row: rowId, toGroup: groupId }];
      },
      onOk: (data) => {
        const g = data.content.candidates.groups.find((x) => x.id === groupId);
        const fresh = g ? g.items.filter((x) => !beforeIds.has(x.id)) : [];
        const it = (snap?.from && fresh.find((x) => x.id === snap!.from)) || fresh[0];
        showToast(
          `${g ? g.title : '후보'}로 보냄`,
          it && snap
            ? () => {
                const s = snap!;
                enqueueOp({
                  build: () => [
                    {
                      op: 'schedule_item',
                      item: it.id,
                      day: s.dayId,
                      time: s.time,
                      text: s.text,
                      after: s.prevId,
                    },
                  ],
                  onOk: () => showNotice('되돌림'),
                });
              }
            : undefined,
        );
      },
    });
  };

  // ---------- History ----------
  const loadRevisionsList = async () => {
    setRevisions(null);
    setRevisionsErr(false);
    try {
      const revs = await fetchRevisions(doc);
      setRevisions(revs);
    } catch (err) {
      setRevisionsErr(true);
      handleNetError(err, '이력 불러오기');
    }
  };

  const handleOpenHistory = () => {
    setHistoryOpen(true);
    loadRevisionsList();
  };

  const handleRevert = async (rev: number) => {
    try {
      const data = await revertRevision(doc, rev);
      adoptModel(data);
      showNotice(`rev ${rev} 으로 되돌림`);
      await loadRevisionsList();
    } catch (err) {
      handleNetError(err, '되돌리기');
    }
  };

  if (notFound) {
    return (
      <main>
        <h1>문서를 찾을 수 없습니다</h1>
        <p className="lead">요청한 경로({doc})가 존재하지 않습니다.</p>
        <a
          className="living-btn"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onNavigate('/');
          }}
        >
          목록으로 돌아가기
        </a>
      </main>
    );
  }

  return (
    <main>
      {staticConfig ? (
        <>
          <HeroSection config={staticConfig} />
          <OverviewSection config={staticConfig} />
          <WeatherSection
            config={staticConfig}
            comments={commentsByTarget.weather || []}
            onAddComment={handleAddComment}
            onDeleteComment={handleDeleteComment}
          />
        </>
      ) : (
        <header className="hero">
          <h1>{doc}</h1>
        </header>
      )}

      {model ? (
        <>
          <ScheduleSection
            days={model.content.schedule.days}
            touched={model.touched || {}}
            commentsByTarget={commentsByTarget}
            rowStatuses={rowStatuses}
            dayStatuses={dayStatuses}
            localRows={localRows}
            onUpdateDay={handleUpdateDay}
            onUpdateRow={handleUpdateRow}
            onRetryRow={handleRetryRow}
            onAddLocalRow={handleAddLocalRow}
            onCommitLocalRow={handleCommitLocalRow}
            onDiscardLocalRow={handleDiscardLocalRow}
            onMoveRow={handleMoveRow}
            onDeleteRow={handleDeleteRow}
            onOpenLinks={openLinksFor}
            onOpenUnschedule={openUnscheduleFor}
            onOpenMenu={(anchor, items) => setMenuState({ anchor, items })}
            onOpenHistory={handleOpenHistory}
            onAddComment={handleAddComment}
            onDeleteComment={handleDeleteComment}
            onNotice={(m) => showNotice(m)}
            onDraggingChange={(d) => {
              draggingRef.current = d;
            }}
          />

          <CandidatesSection
            groups={model.content.candidates.groups}
            votes={votes}
            comments={commentsByTarget.candidates || []}
            itemStatuses={itemStatuses}
            groupStatuses={groupStatuses}
            localItems={localItems}
            onToggleVote={handleToggleVote}
            onUpdateGroup={handleUpdateGroup}
            onUpdateItem={handleUpdateItem}
            onAddLocalItem={handleAddLocalItem}
            onCommitLocalItem={handleCommitLocalItem}
            onDiscardLocalItem={handleDiscardLocalItem}
            onDeleteItem={handleDeleteItem}
            onOpenLinks={openLinksFor}
            onOpenSchedule={openScheduleFor}
            onOpenMenu={(anchor, items) => setMenuState({ anchor, items })}
            onAddComment={handleAddComment}
            onDeleteComment={handleDeleteComment}
            onNotice={(m) => showNotice(m)}
          />
        </>
      ) : (
        <section className="section">
          <div className="card">불러오는 중…</div>
        </section>
      )}

      {staticConfig && (
        <>
          <RefsSection
            config={staticConfig}
            comments={commentsByTarget.refs || []}
            onAddComment={handleAddComment}
            onDeleteComment={handleDeleteComment}
          />
          <ChecklistSection
            items={staticConfig.checklist}
            checks={checks}
            comments={commentsByTarget.checklist || []}
            onToggleCheck={handleToggleCheck}
            onAddComment={handleAddComment}
            onDeleteComment={handleDeleteComment}
          />
          <footer>{staticConfig.footer}</footer>
        </>
      )}

      <ActionMenu
        anchor={menuState.anchor}
        items={menuState.items}
        onClose={(refocus) => {
          const anchor = menuState.anchor;
          setMenuState({ anchor: null, items: [] });
          if (refocus && anchor?.isConnected) anchor.focus();
        }}
      />

      <ScheduleSheet
        open={Boolean(scheduleModal)}
        itemName={scheduleModal?.name || ''}
        itemNote={scheduleModal?.note || ''}
        days={model?.content.schedule.days || []}
        onClose={() => setScheduleModal(null)}
        onConfirm={(dayId, time, memo) => {
          if (scheduleModal) handleScheduleItem(scheduleModal.id, dayId, time, memo);
        }}
      />

      <UnscheduleSheet
        open={Boolean(unscheduleModal)}
        rowText={unscheduleModal?.row.text || ''}
        groups={model?.content.candidates.groups || []}
        onClose={() => setUnscheduleModal(null)}
        onConfirm={(groupId) => {
          if (unscheduleModal) {
            handleUnscheduleRow(unscheduleModal.row.id, unscheduleModal.dayId, groupId);
          }
        }}
      />

      <LinksSheet
        open={Boolean(linksModal)}
        subjectName={linksModal?.name || ''}
        initialLinks={linksModal?.links || []}
        onClose={() => setLinksModal(null)}
        onSave={(nextLinks) => {
          if (linksModal) {
            saveLinks(linksModal.kind, linksModal.id, nextLinks, linksModal.links);
          }
        }}
      />

      <RevisionDialog
        open={historyOpen}
        revisions={revisions}
        error={revisionsErr}
        onClose={() => setHistoryOpen(false)}
        onRevert={handleRevert}
      />

      <div
        className={`collab-notice${noticeState.show ? ' show' : ''}`}
        role="status"
        aria-live="polite"
      >
        {noticeState.msg}
      </div>

      <div className={`lv-toast${toastState.show ? ' show' : ''}`} role="status">
        <span className="lv-toast-msg">{toastState.msg}</span>
        {toastState.undo && (
          <button
            type="button"
            className="lv-toast-undo"
            onClick={() => {
              setToastState((prev) => ({ ...prev, show: false }));
              toastState.undo?.();
            }}
          >
            되돌리기
          </button>
        )}
      </div>
    </main>
  );
};
