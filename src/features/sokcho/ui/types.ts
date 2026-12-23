export interface LinkItem {
  title?: string;
  url: string;
}

export interface ScheduleRow {
  id: string;
  time: string;
  text: string;
  from?: string;
  links?: LinkItem[];
}

export interface ScheduleDay {
  id: string;
  date: string;
  title: string;
  tag: string;
  rows: ScheduleRow[];
  note: string;
}

export interface CandidateItem {
  id: string;
  name: string;
  note: string;
  links?: LinkItem[];
}

export interface CandidateGroup {
  id: string;
  title: string;
  tag: string;
  sub: string;
  items: CandidateItem[];
}

export interface DocContent {
  schedule: { days: ScheduleDay[] };
  candidates: { groups: CandidateGroup[] };
}

export interface TouchedInfo {
  by: string;
  at: string;
  rev: number;
}

export interface ContentResponse {
  rev: number;
  content: DocContent;
  updated_by: string;
  updated_at: string;
  touched: Record<string, TouchedInfo>;
  unchanged?: boolean;
}

export interface CommentItem {
  id: number;
  target: string;
  author: string;
  mine: boolean;
  body: string;
  created_at: string;
}

export interface CheckState {
  checked: boolean;
  by: string;
  at: string;
}

export interface VoteState {
  up: number;
  mine: boolean;
  voters: string[];
}

export interface StateResponse {
  me: { email: string; name: string };
  content_rev: number;
  comments: CommentItem[];
  checks: Record<string, CheckState>;
  votes: Record<string, VoteState>;
}

export interface RevisionSummary {
  rev: number;
  author: string;
  source: string;
  message: string;
  created_at: string;
}

export type ContentOp =
  | { op: 'update_row'; day: string; row: string; time?: string; text?: string; links?: LinkItem[] }
  | { op: 'add_row'; day: string; after?: string | null; time: string; text: string }
  | { op: 'delete_row'; day: string; row: string }
  | { op: 'move_row'; day: string; row: string; after: string | null; toDay?: string }
  | { op: 'update_day'; day: string; date?: string; title?: string; tag?: string; note?: string }
  | { op: 'add_item'; group: string; after?: string | null; name: string; note?: string }
  | { op: 'update_item'; item: string; name?: string; note?: string; links?: LinkItem[] }
  | { op: 'delete_item'; item: string }
  | { op: 'move_item'; item: string; after: string | null; toGroup?: string }
  | { op: 'schedule_item'; item: string; day: string; after?: string | null; time: string; memo?: string; text?: string }
  | { op: 'unschedule_row'; day: string; row: string; toGroup: string; after?: string | null }
  | { op: 'update_group'; group: string; sub?: string; tag?: string };

export interface DocMetaEntry {
  slug: string;
  title: string;
  date: string;
  description: string;
}
