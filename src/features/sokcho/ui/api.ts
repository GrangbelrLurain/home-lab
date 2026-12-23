import { hc } from 'hono/client';
import type { AppType } from '../server/api';
import type {
  CommentItem,
  ContentOp,
  ContentResponse,
  RevisionSummary,
  StateResponse,
} from './types';

export const rpc = hc<AppType>('/', {
  init: { credentials: 'same-origin' },
});

export class ApiError extends Error {
  auth: boolean;
  status: number;
  detail?: string;
  latest?: ContentResponse;

  constructor(
    message: string,
    opts: { auth?: boolean; status?: number; detail?: string; latest?: ContentResponse } = {},
  ) {
    super(message);
    this.auth = Boolean(opts.auth);
    this.status = opts.status ?? 0;
    this.detail = opts.detail;
    this.latest = opts.latest;
  }
}

async function parseJsonSafe(res: Pick<Response, 'json'>): Promise<any> {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

async function ensureOk<T>(res: Pick<Response, 'ok' | 'status' | 'type' | 'json'>): Promise<T> {
  if (res.type === 'opaqueredirect' || res.status === 401) {
    throw new ApiError('auth', { auth: true, status: 401 });
  }
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new ApiError(`http ${res.status}`, {
      status: res.status,
      detail: data?.detail,
      latest: data?.latest,
    });
  }
  return data as T;
}

function jsonInit(body: unknown, keepalive = false): RequestInit {
  return {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    ...(keepalive ? { keepalive: true } : {}),
  };
}

export async function fetchState(doc: string): Promise<StateResponse> {
  const res = await rpc.api[':doc'].state.$get({ param: { doc } });
  return ensureOk<StateResponse>(res);
}

export async function fetchContent(doc: string): Promise<ContentResponse> {
  const res = await rpc.api[':doc'].content.$get({ param: { doc } });
  return ensureOk<ContentResponse>(res);
}

export async function postOps(
  doc: string,
  baseRev: number,
  ops: ContentOp[],
): Promise<ContentResponse> {
  const res = await rpc.api[':doc'].ops.$post(
    { param: { doc } },
    { init: jsonInit({ base_rev: baseRev, ops }, true) },
  );
  return ensureOk<ContentResponse>(res);
}

export async function fetchRevisions(doc: string): Promise<RevisionSummary[]> {
  const res = await rpc.api[':doc'].revisions.$get({ param: { doc } });
  const data = await ensureOk<{ revisions: RevisionSummary[] }>(res);
  return data.revisions || [];
}

export async function revertRevision(doc: string, rev: number): Promise<ContentResponse> {
  const res = await rpc.api[':doc'].revert.$post(
    { param: { doc } },
    { init: jsonInit({ rev }) },
  );
  return ensureOk<ContentResponse>(res);
}

export async function putCheck(doc: string, item: string, checked: boolean): Promise<void> {
  const res = await rpc.api[':doc'].checks[':item'].$put(
    { param: { doc, item } },
    { init: jsonInit({ checked }) },
  );
  await ensureOk<{ ok: boolean }>(res);
}

export async function putVote(doc: string, target: string, value: 0 | 1): Promise<void> {
  const res = await rpc.api[':doc'].votes[':target'].$put(
    { param: { doc, target } },
    { init: jsonInit({ value }) },
  );
  await ensureOk<{ ok: boolean }>(res);
}

export async function postComment(
  doc: string,
  target: string,
  body: string,
): Promise<CommentItem> {
  const res = await rpc.api[':doc'].comments.$post(
    { param: { doc } },
    { init: jsonInit({ target, body }) },
  );
  const data = await ensureOk<{ comment: CommentItem }>(res);
  return data.comment;
}

export async function deleteComment(doc: string, id: number): Promise<void> {
  const res = await rpc.api[':doc'].comments[':id'].$delete({
    param: { doc, id: String(id) },
  });
  await ensureOk<{ ok: boolean }>(res);
}
