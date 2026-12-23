// 문서 내용(일정·후보) 스키마 검증, 정규화, 편집 연산. 순수 함수만 둔다 (Workers 와 Node 양쪽에서 import).
// 이 파일은 순수 함수만 두므로 Worker와 Node 테스트 양쪽에서 그대로 import합니다.

export const LIMITS = {
  contentBytes: 64 * 1024,
  rowText: 500,
  timeLabel: 20,
  rowsPerDay: 40,
  items: 60,
  days: 10,
  groups: 10,
  dayDate: 30,
  dayTitle: 60,
  tag: 40,
  note: 500,
  groupTitle: 40,
  sub: 80,
  itemName: 60,
  itemNote: 100,
  message: 200,
  opsPerCall: 20,
  links: 3,
  linkTitle: 20,
  linkUrl: 300,
};

export const CONTENT_ID_RE = /^[a-z0-9-]{1,48}$/;

export class ContentError extends Error {
  // code: 'bad' (잘못된 요청, 400) | 'conflict' (대상 없음, 409)
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const bad = (m) => new ContentError('bad', m);
const gone = (m) => new ContentError('conflict', m);

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function exactKeys(obj, allowed, required, where) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) throw bad(`${where}: 알 수 없는 필드 ${k}`);
  }
  for (const k of required) {
    if (!(k in obj)) throw bad(`${where}: 필드 ${k} 필요`);
  }
}

// 제어 문자 금지 (multiline 허용 시 \n 만 허용)
const CTRL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const CTRL_NO_NL = /[\u0000-\u001f\u007f]/;

function str(v, max, where, { min = 0, multiline = false } = {}) {
  if (typeof v !== 'string') throw bad(`${where}: 문자열 필요`);
  const s = v.trim();
  if (s.length < min) throw bad(`${where}: 비어 있음`);
  if (s.length > max) throw bad(`${where}: ${max}자 초과`);
  if ((multiline ? CTRL : CTRL_NO_NL).test(s)) throw bad(`${where}: 허용되지 않는 문자`);
  return s;
}

function id(v, where) {
  if (typeof v !== 'string' || !CONTENT_ID_RE.test(v)) throw bad(`${where}: id 형식 오류`);
  return v;
}

// 참고 링크: 항목·행당 최대 3개 [{title?, url}]. 거부 규칙:
// https 만 허용(http·javascript·data 등 거부), 300자 초과, 공백·제어문자·< > " \ ` 포함, 사용자정보(user:pass@),
// 점 없는 호스트(localhost 등)·IP 주소, 항목 안 중복 URL, 제목 20자 초과, 알 수 없는 필드.
const URL_BAD = /[\s\u0000-\u001f\u007f<>"\\`]/;
function normalizeLinks(v, where) {
  if (!Array.isArray(v)) throw bad(`${where}: 배열 필요`);
  if (v.length > LIMITS.links) throw bad(`${where}: 링크 최대 ${LIMITS.links}개`);
  const seenUrl = new Set();
  return v.map((l, i) => {
    const w = `${where}[${i}]`;
    if (!isObj(l)) throw bad(`${w}: 객체 필요`);
    exactKeys(l, ['title', 'url'], ['url'], w);
    const url = str(l.url, LIMITS.linkUrl, w + '.url', { min: 1 });
    if (URL_BAD.test(url) || !/^https:\/\//i.test(url)) throw bad(`${w}.url: https 주소만 허용`);
    let u;
    try { u = new URL(url); } catch (e) { throw bad(`${w}.url: 주소 형식 오류`); }
    if (u.protocol !== 'https:' || u.username || u.password) throw bad(`${w}.url: https 주소만 허용`);
    const host = u.hostname;
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) throw bad(`${w}.url: 도메인 주소만 허용`);
    if (seenUrl.has(url)) throw bad(`${w}.url: 중복`);
    seenUrl.add(url);
    const out = { url };
    const title = l.title == null ? '' : str(l.title, LIMITS.linkTitle, w + '.title');
    if (title) out.title = title;
    return out;
  });
}

// 전체 구조 검증 + 정규화. 실패 시 ContentError('bad') 를 던진다.
export function normalizeContent(c) {
  if (!isObj(c)) throw bad('content: 객체 필요');
  exactKeys(c, ['schedule', 'candidates'], ['schedule', 'candidates'], 'content');
  if (!isObj(c.schedule)) throw bad('schedule: 객체 필요');
  exactKeys(c.schedule, ['days'], ['days'], 'schedule');
  if (!Array.isArray(c.schedule.days) || c.schedule.days.length > LIMITS.days) throw bad('schedule.days: 배열(최대 ' + LIMITS.days + ')');
  if (!isObj(c.candidates)) throw bad('candidates: 객체 필요');
  exactKeys(c.candidates, ['groups'], ['groups'], 'candidates');
  if (!Array.isArray(c.candidates.groups) || c.candidates.groups.length > LIMITS.groups) throw bad('candidates.groups: 배열(최대 ' + LIMITS.groups + ')');

  const seen = new Set();
  const uniq = (v, where) => {
    if (seen.has(v)) throw bad(`${where}: id 중복 ${v}`);
    seen.add(v);
  };

  const days = c.schedule.days.map((d, i) => {
    const w = `days[${i}]`;
    if (!isObj(d)) throw bad(`${w}: 객체 필요`);
    exactKeys(d, ['id', 'date', 'title', 'tag', 'rows', 'note'], ['id', 'date', 'title', 'rows'], w);
    const out = {
      id: id(d.id, w + '.id'),
      date: str(d.date, LIMITS.dayDate, w + '.date', { min: 1 }),
      title: str(d.title, LIMITS.dayTitle, w + '.title', { min: 1 }),
      tag: d.tag == null ? '' : str(d.tag, LIMITS.tag, w + '.tag'),
      rows: [],
      note: d.note == null ? '' : str(d.note, LIMITS.note, w + '.note', { multiline: true }),
    };
    uniq(out.id, w);
    if (!Array.isArray(d.rows) || d.rows.length > LIMITS.rowsPerDay) throw bad(`${w}.rows: 배열(최대 ${LIMITS.rowsPerDay})`);
    out.rows = d.rows.map((r, j) => {
      const rw = `${w}.rows[${j}]`;
      if (!isObj(r)) throw bad(`${rw}: 객체 필요`);
      exactKeys(r, ['id', 'time', 'text', 'from', 'links'], ['id', 'time', 'text'], rw);
      const row = {
        id: id(r.id, rw + '.id'),
        time: str(r.time, LIMITS.timeLabel, rw + '.time', { min: 1 }),
        text: str(r.text, LIMITS.rowText, rw + '.text', { min: 1, multiline: true }),
      };
      // from: 후보에서 일정으로 옮겨진 행의 원래 후보 id (후보로 되돌릴 때 같은 id 를 써서 추천·댓글을 잇는다)
      if (r.from != null) row.from = id(r.from, rw + '.from');
      if (r.links != null) { const lk = normalizeLinks(r.links, rw + '.links'); if (lk.length) row.links = lk; }
      uniq(row.id, rw);
      return row;
    });
    return out;
  });

  let itemCount = 0;
  const groups = c.candidates.groups.map((g, i) => {
    const w = `groups[${i}]`;
    if (!isObj(g)) throw bad(`${w}: 객체 필요`);
    exactKeys(g, ['id', 'title', 'tag', 'sub', 'items'], ['id', 'title', 'items'], w);
    const out = {
      id: id(g.id, w + '.id'),
      title: str(g.title, LIMITS.groupTitle, w + '.title', { min: 1 }),
      tag: g.tag == null ? '' : str(g.tag, LIMITS.tag, w + '.tag'),
      sub: g.sub == null ? '' : str(g.sub, LIMITS.sub, w + '.sub'),
      items: [],
    };
    uniq(out.id, w);
    if (!Array.isArray(g.items)) throw bad(`${w}.items: 배열 필요`);
    out.items = g.items.map((it, j) => {
      const iw = `${w}.items[${j}]`;
      if (!isObj(it)) throw bad(`${iw}: 객체 필요`);
      exactKeys(it, ['id', 'name', 'note', 'links'], ['id', 'name'], iw);
      const item = {
        id: id(it.id, iw + '.id'),
        name: str(it.name, LIMITS.itemName, iw + '.name', { min: 1 }),
        note: it.note == null ? '' : str(it.note, LIMITS.itemNote, iw + '.note'),
      };
      if (it.links != null) { const lk = normalizeLinks(it.links, iw + '.links'); if (lk.length) item.links = lk; }
      uniq(item.id, iw);
      itemCount++;
      return item;
    });
    return out;
  });
  if (itemCount > LIMITS.items) throw bad(`후보 항목 최대 ${LIMITS.items}개`);

  const content = { schedule: { days }, candidates: { groups } };
  if (byteLength(JSON.stringify(content)) > LIMITS.contentBytes) throw bad('content: 64KB 초과');
  return content;
}

export function byteLength(s) {
  return new TextEncoder().encode(s).length;
}

// 저장·비교에 쓰는 정규 직렬화 (키 순서 고정)
export function serialize(content) {
  return JSON.stringify(content);
}

// 안전한 파싱 + 검증. 실패 시 { ok:false, error }.
export function checkContent(c) {
  try {
    return { ok: true, content: normalizeContent(c) };
  } catch (e) {
    if (e instanceof ContentError) return { ok: false, error: e.message };
    throw e;
  }
}

// ---------- 편집 연산 ----------
const OP_SPECS = {
  update_row: { allowed: ['op', 'day', 'row', 'time', 'text', 'links'], required: ['day', 'row'] },
  add_row: { allowed: ['op', 'day', 'after', 'time', 'text'], required: ['day', 'time', 'text'] },
  delete_row: { allowed: ['op', 'day', 'row'], required: ['day', 'row'] },
  move_row: { allowed: ['op', 'day', 'row', 'after', 'toDay'], required: ['day', 'row', 'after'] },
  update_day: { allowed: ['op', 'day', 'date', 'title', 'tag', 'note'], required: ['day'] },
  add_item: { allowed: ['op', 'group', 'after', 'name', 'note'], required: ['group', 'name'] },
  update_item: { allowed: ['op', 'item', 'name', 'note', 'links'], required: ['item'] },
  delete_item: { allowed: ['op', 'item'], required: ['item'] },
  move_item: { allowed: ['op', 'item', 'after', 'toGroup'], required: ['item', 'after'] },
  schedule_item: { allowed: ['op', 'item', 'day', 'after', 'time', 'memo', 'text'], required: ['item', 'day', 'time'] },
  unschedule_row: { allowed: ['op', 'day', 'row', 'toGroup', 'after'], required: ['day', 'row', 'toGroup'] },
  update_group: { allowed: ['op', 'group', 'sub', 'tag'], required: ['group'] },
};

const ALNUM = 'abcdefghijklmnopqrstuvwxyz0123456789';
export function randomId(prefix, taken) {
  for (let n = 0; n < 50; n++) {
    const bytes = new Uint8Array(6);
    crypto.getRandomValues(bytes);
    let s = '';
    for (const b of bytes) s += ALNUM[b % ALNUM.length];
    const v = `${prefix}-${s}`;
    if (!taken.has(v)) return v;
  }
  throw bad('id 생성 실패');
}

function allIds(content) {
  const s = new Set();
  for (const d of content.schedule.days) {
    s.add(d.id);
    for (const r of d.rows) s.add(r.id);
  }
  for (const g of content.candidates.groups) {
    s.add(g.id);
    for (const it of g.items) s.add(it.id);
  }
  return s;
}

function findDay(content, dayId) {
  const d = content.schedule.days.find((x) => x.id === dayId);
  if (!d) throw gone(`일정 ${dayId} 없음`);
  return d;
}
function findRow(day, rowId) {
  const i = day.rows.findIndex((x) => x.id === rowId);
  if (i < 0) throw gone(`행 ${rowId} 없음`);
  return i;
}
function findGroup(content, gid) {
  const g = content.candidates.groups.find((x) => x.id === gid);
  if (!g) throw gone(`후보 그룹 ${gid} 없음`);
  return g;
}
function findItem(content, itemId) {
  for (const g of content.candidates.groups) {
    const i = g.items.findIndex((x) => x.id === itemId);
    if (i >= 0) return { group: g, index: i };
  }
  throw gone(`후보 ${itemId} 없음`);
}

// links: null/[] 이면 제거, 아니면 교체(검증은 normalizeContent 가 한다)
function setLinks(target, links) {
  if (links == null || (Array.isArray(links) && links.length === 0)) delete target.links;
  else target.links = links;
}

// after: undefined/생략 = 맨 뒤, null = 맨 앞, 문자열 = 해당 id 뒤
function insertIndex(list, after) {
  if (after === undefined) return list.length;
  if (after === null) return 0;
  const i = list.findIndex((x) => x.id === after);
  if (i < 0) throw gone(`기준 ${after} 없음`);
  return i + 1;
}

function checkOpShape(op, n) {
  if (!isObj(op)) throw bad(`ops[${n}]: 객체 필요`);
  const spec = OP_SPECS[op.op];
  if (!spec) throw bad(`ops[${n}]: 알 수 없는 연산`);
  exactKeys(op, spec.allowed, spec.required, `ops[${n}](${op.op})`);
  for (const k of ['day', 'row', 'toDay', 'group', 'item', 'toGroup']) {
    if (k in op) id(op[k], `ops[${n}].${k}`);
  }
  if ('after' in op && op.after !== null) id(op.after, `ops[${n}].after`);
}

// content 를 복사해 연산을 순서대로 적용. 대상이 없으면 ContentError('conflict').
export function applyOps(content, ops) {
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > LIMITS.opsPerCall) throw bad('ops: 1~' + LIMITS.opsPerCall + '개');
  const c = JSON.parse(JSON.stringify(content));
  ops.forEach((op, n) => {
    checkOpShape(op, n);
    switch (op.op) {
      case 'update_row': {
        const day = findDay(c, op.day);
        const row = day.rows[findRow(day, op.row)];
        if ('time' in op) row.time = op.time;
        if ('text' in op) row.text = op.text;
        if ('links' in op) setLinks(row, op.links);
        break;
      }
      case 'add_row': {
        const day = findDay(c, op.day);
        const at = insertIndex(day.rows, op.after);
        day.rows.splice(at, 0, { id: randomId('r', allIds(c)), time: op.time, text: op.text });
        break;
      }
      case 'delete_row': {
        const day = findDay(c, op.day);
        day.rows.splice(findRow(day, op.row), 1);
        break;
      }
      case 'move_row': {
        const from = findDay(c, op.day);
        const to = 'toDay' in op ? findDay(c, op.toDay) : from;
        const [row] = from.rows.splice(findRow(from, op.row), 1);
        to.rows.splice(insertIndex(to.rows, op.after), 0, row);
        break;
      }
      case 'update_day': {
        const day = findDay(c, op.day);
        for (const k of ['date', 'title', 'tag', 'note']) if (k in op) day[k] = op[k];
        break;
      }
      case 'add_item': {
        const g = findGroup(c, op.group);
        const at = insertIndex(g.items, op.after);
        const prefix = g.id.replace(/^cand-/, '').slice(0, 20) || 'item';
        g.items.splice(at, 0, { id: randomId(prefix, allIds(c)), name: op.name, note: op.note == null ? '' : op.note });
        break;
      }
      case 'update_item': {
        const { group, index } = findItem(c, op.item);
        const it = group.items[index];
        if ('name' in op) it.name = op.name;
        if ('note' in op) it.note = op.note;
        if ('links' in op) setLinks(it, op.links);
        break;
      }
      case 'delete_item': {
        const { group, index } = findItem(c, op.item);
        group.items.splice(index, 1);
        break;
      }
      case 'move_item': {
        const { group, index } = findItem(c, op.item);
        const to = 'toGroup' in op ? findGroup(c, op.toGroup) : group;
        const [it] = group.items.splice(index, 1);
        to.items.splice(insertIndex(to.items, op.after), 0, it);
        break;
      }
      case 'schedule_item': {
        // 후보 -> 일정: 한 번에 후보를 빼고 행을 추가. 행은 from 으로 후보 id 를 기억한다.
        const { group, index } = findItem(c, op.item);
        const it = group.items[index];
        const day = findDay(c, op.day);
        const at = insertIndex(day.rows, op.after);
        group.items.splice(index, 1);
        const memo = 'memo' in op ? str(op.memo == null ? '' : op.memo, LIMITS.itemNote, `ops[${n}].memo`) : it.note;
        const text = 'text' in op ? op.text : memo ? `${it.name} · ${memo}` : it.name;
        const nr = { id: randomId('r', allIds(c)), time: op.time, text, from: it.id };
        if (it.links) nr.links = it.links;   // 참고 링크는 이동해도 유지
        day.rows.splice(at, 0, nr);
        break;
      }
      case 'unschedule_row': {
        // 일정 -> 후보: 행을 빼고 후보를 추가. from 이 있고 비어 있으면 같은 id 로 복원한다.
        const day = findDay(c, op.day);
        const [row] = day.rows.splice(findRow(day, op.row), 1);
        const g = findGroup(c, op.toGroup);
        const at = insertIndex(g.items, op.after);
        const flat = row.text.replace(/\s*\n\s*/g, ' ');
        const k = flat.indexOf(' · ');
        const name = k >= 0 ? flat.slice(0, k) : flat;
        const note = k >= 0 ? flat.slice(k + 3) : '';
        if (name.length > LIMITS.itemName || note.length > LIMITS.itemNote) throw bad('행이 길어 후보로 보낼 수 없음');
        const taken = allIds(c);
        const prefix = g.id.replace(/^cand-/, '').slice(0, 20) || 'item';
        const nid = row.from && !taken.has(row.from) ? row.from : randomId(prefix, taken);
        const ni = { id: nid, name, note };
        if (row.links) ni.links = row.links;
        g.items.splice(at, 0, ni);
        break;
      }
      case 'update_group': {
        const g = findGroup(c, op.group);
        if ('sub' in op) g.sub = op.sub;
        if ('tag' in op) g.tag = op.tag;
        break;
      }
    }
  });
  return normalizeContent(c);
}

// 두 content 사이에서 달라진 일정(day)·후보 그룹(group) id 목록
export function touchedIds(a, b) {
  const out = [];
  const sig = (x) => JSON.stringify(x);
  const index = (arr) => new Map(arr.map((x) => [x.id, sig(x)]));
  const da = index(a.schedule.days), db = index(b.schedule.days);
  for (const [k, v] of db) if (da.get(k) !== v) out.push(k);
  for (const k of da.keys()) if (!db.has(k)) out.push(k);
  const ga = index(a.candidates.groups), gb = index(b.candidates.groups);
  for (const [k, v] of gb) if (ga.get(k) !== v) out.push(k);
  for (const k of ga.keys()) if (!gb.has(k)) out.push(k);
  return out;
}
