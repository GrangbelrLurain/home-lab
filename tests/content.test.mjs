import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ContentError, LIMITS, applyOps, normalizeContent, touchedIds } from '../src/features/sokcho/server/content.mjs';

const seed = normalizeContent(JSON.parse(readFileSync(new URL('../seeds/sample-trip.json', import.meta.url), 'utf8')));
const clone = (x) => JSON.parse(JSON.stringify(x));
const row0 = seed.schedule.days[0].rows[0].id;

test('검증: 알 수 없는 필드·길이·id 거부', () => {
  const c = clone(seed); c.extra = 1;
  assert.throws(() => normalizeContent(c), ContentError);
  const d = clone(seed); d.schedule.days[0].rows[0].text = 'a'.repeat(LIMITS.rowText + 1);
  assert.throws(() => normalizeContent(d), /500자/);
  const e = clone(seed); e.schedule.days[0].rows[0].id = 'Bad_ID';
  assert.throws(() => normalizeContent(e), /id 형식/);
  const f = clone(seed); f.schedule.days[0].rows[0].time = 'x'.repeat(21);
  assert.throws(() => normalizeContent(f), /20자/);
  const g = clone(seed); g.schedule.days[1].rows[0].id = row0;
  assert.throws(() => normalizeContent(g), /중복/);
});

test('검증: 행 40개·후보 60개 제한', () => {
  const c = clone(seed);
  c.schedule.days[0].rows = Array.from({ length: 41 }, (_, i) => ({ id: 'x' + i, time: 't', text: 'x' }));
  assert.throws(() => normalizeContent(c), /최대 40/);
  const d = clone(seed);
  d.candidates.groups[0].items = Array.from({ length: 61 }, (_, i) => ({ id: 'y' + i, name: 'n', note: '' }));
  assert.throws(() => normalizeContent(d), /60개/);
});

test('ops: 수정·추가·이동·삭제', () => {
  let c = applyOps(seed, [{ op: 'update_row', day: 'day-1', row: row0, text: '새 텍스트' }]);
  assert.equal(c.schedule.days[0].rows[0].text, '새 텍스트');
  assert.equal(c.schedule.days[0].rows[0].time, seed.schedule.days[0].rows[0].time);
  c = applyOps(c, [{ op: 'add_row', day: 'day-3', time: '오후', text: '추가' }]);
  const added = c.schedule.days[2].rows.at(-1);
  assert.match(added.id, /^r-[a-z0-9]{6}$/);
  c = applyOps(c, [{ op: 'move_row', day: 'day-3', row: added.id, after: null }]);
  assert.equal(c.schedule.days[2].rows[0].id, added.id);
  c = applyOps(c, [{ op: 'move_row', day: 'day-3', row: added.id, toDay: 'day-1', after: row0 }]);
  assert.equal(c.schedule.days[0].rows[1].id, added.id);
  c = applyOps(c, [{ op: 'delete_row', day: 'day-1', row: added.id }]);
  assert.equal(c.schedule.days[0].rows.length, 4);
  c = applyOps(c, [{ op: 'update_day', day: 'day-2', note: '' }, { op: 'update_group', group: 'cand-stay', sub: '새 소제목' }]);
  assert.equal(c.schedule.days[1].note, '');
  assert.equal(c.candidates.groups[0].sub, '새 소제목');
  c = applyOps(c, [{ op: 'add_item', group: 'cand-cafe', name: '새 카페', after: 'cafe-1' }]);
  assert.equal(c.candidates.groups[1].items[1].name, '새 카페');
  assert.match(c.candidates.groups[1].items[1].id, /^cafe-[a-z0-9]{6}$/);
  c = applyOps(c, [{ op: 'move_item', item: 'food-1', toGroup: 'cand-cafe', after: null }, { op: 'update_item', item: 'stay-4', name: '마리나' }, { op: 'delete_item', item: 'stay-1' }]);
  assert.equal(c.candidates.groups[1].items[0].id, 'food-1');
  assert.equal(c.candidates.groups[0].items.length, 3);
});

test('ops: 서로 다른 행 편집은 충돌 없음, 없는 대상은 conflict', () => {
  const other = seed.schedule.days[0].rows[1].id;
  const a = applyOps(seed, [{ op: 'update_row', day: 'day-1', row: row0, text: 'A' }]);
  const b = applyOps(a, [{ op: 'update_row', day: 'day-1', row: other, text: 'B' }]);
  assert.equal(b.schedule.days[0].rows[0].text, 'A');
  assert.equal(b.schedule.days[0].rows[1].text, 'B');
  const gone = applyOps(seed, [{ op: 'delete_row', day: 'day-1', row: row0 }]);
  assert.throws(() => applyOps(gone, [{ op: 'update_row', day: 'day-1', row: row0, text: 'x' }]), (e) => e.code === 'conflict');
  assert.throws(() => applyOps(seed, [{ op: 'update_item', item: 'nope', name: 'x' }]), (e) => e.code === 'conflict');
});

test('ops: 잘못된 연산은 bad', () => {
  for (const ops of [[{ op: 'zzz' }], [{ op: 'update_row', day: 'day-1', row: row0, hack: 1 }], [], [{ op: 'move_row', day: 'day-1', row: row0 }], [{ op: 'update_row', day: 'day-1', row: row0, text: '' }]]) {
    assert.throws(() => applyOps(seed, ops), (e) => e.code === 'bad');
  }
});

test('touchedIds', () => {
  const c = applyOps(seed, [{ op: 'update_row', day: 'day-1', row: row0, text: 'z' }, { op: 'update_item', item: 'cafe-2', name: '우디' }]);
  assert.deepEqual(touchedIds(seed, c).sort(), ['cand-cafe', 'day-1']);
});

test('schedule_item / unschedule_row: 후보↔일정 이동, id 복원', () => {
  const g = seed.candidates.groups.find((x) => x.items.length);
  const it = g.items[0];
  const day = seed.schedule.days[0];
  const a = applyOps(seed, [{ op: 'schedule_item', item: it.id, day: day.id, time: '14:00', memo: '메모' }]);
  assert.ok(!a.candidates.groups.flatMap((x) => x.items).some((x) => x.id === it.id));
  const row = a.schedule.days[0].rows.at(-1);
  assert.equal(row.from, it.id);
  assert.equal(row.time, '14:00');
  assert.equal(row.text, `${it.name} · 메모`);
  const b = applyOps(a, [{ op: 'unschedule_row', day: day.id, row: row.id, toGroup: g.id }]);
  const back = b.candidates.groups.flatMap((x) => x.items).find((x) => x.id === it.id);
  assert.ok(back);
  assert.equal(back.name, it.name);
  assert.equal(back.note, '메모');
  assert.equal(b.schedule.days[0].rows.length, day.rows.length);
  assert.throws(() => applyOps(a, [{ op: 'schedule_item', item: it.id, day: day.id, time: '1' }]), /없음/);
  // 후보에서 온 적 없는 긴 행은 후보로 보내지 않음
  const long = applyOps(seed, [{ op: 'add_row', day: day.id, time: 't', text: 'x'.repeat(80) }]);
  const lr = long.schedule.days[0].rows.at(-1);
  assert.throws(() => applyOps(long, [{ op: 'unschedule_row', day: day.id, row: lr.id, toGroup: g.id }]), /길어/);
});

test('링크: 검증·거부 규칙', () => {
  const withLinks = (links) => { const c = clone(seed); c.schedule.days[0].rows[0].links = links; return c; };
  const ok = normalizeContent(withLinks([{ title: ' 지도 ', url: 'https://map.naver.com/p/search/%EC%86%8D%EC%B4%88' }, { url: 'https://example.com/a?b=1#c' }]));
  assert.deepEqual(ok.schedule.days[0].rows[0].links, [{ url: 'https://map.naver.com/p/search/%EC%86%8D%EC%B4%88', title: '지도' }, { url: 'https://example.com/a?b=1#c' }]);
  assert.equal('links' in normalizeContent(withLinks([])).schedule.days[0].rows[0], false);
  const badUrls = ['http://example.com', 'javascript:alert(1)', 'data:text/html,x', 'https://user:pw@example.com', 'https://localhost/x', 'https://127.0.0.1/x', 'https://a b.com', 'https://example.com/"x', 'ftp://example.com', '//example.com', 'https://example.com/' + 'a'.repeat(300)];
  for (const url of badUrls) assert.throws(() => normalizeContent(withLinks([{ url }])), ContentError, url);
  assert.throws(() => normalizeContent(withLinks([{ url: 'https://a.com/1' }, { url: 'https://a.com/2' }, { url: 'https://a.com/3' }, { url: 'https://a.com/4' }])), /최대 3/);
  assert.throws(() => normalizeContent(withLinks([{ url: 'https://a.com', title: 'x'.repeat(21) }])), /20자/);
  assert.throws(() => normalizeContent(withLinks([{ url: 'https://a.com', extra: 1 }])), /알 수 없는/);
  assert.throws(() => normalizeContent(withLinks([{ url: 'https://a.com/1' }, { url: 'https://a.com/1' }])), /중복/);
});

test('링크: ops 수정·삭제, 후보↔일정 이동 시 보존', () => {
  const g = seed.candidates.groups[0], it = g.items[0];
  const links = [{ title: '블로그', url: 'https://example.com/p/1' }];
  let c = applyOps(seed, [{ op: 'update_item', item: it.id, links }]);
  assert.deepEqual(c.candidates.groups[0].items[0].links, links);
  c = applyOps(c, [{ op: 'schedule_item', item: it.id, day: 'day-1', time: '14:00' }]);
  const row = c.schedule.days[0].rows.find((r) => r.from === it.id);
  assert.deepEqual(row.links, links);
  c = applyOps(c, [{ op: 'update_row', day: 'day-1', row: row.id, links: [...links, { url: 'https://example.com/2' }] }]);
  c = applyOps(c, [{ op: 'unschedule_row', day: 'day-1', row: row.id, toGroup: g.id }]);
  const back = c.candidates.groups[0].items.find((x) => x.id === it.id);
  assert.equal(back.links.length, 2);
  c = applyOps(c, [{ op: 'update_item', item: it.id, links: [] }]);
  assert.equal('links' in c.candidates.groups[0].items.find((x) => x.id === it.id), false);
  assert.throws(() => applyOps(seed, [{ op: 'update_item', item: it.id, links: [{ url: 'http://x.com' }] }]), ContentError);
  assert.throws(() => applyOps(seed, [{ op: 'update_item', item: it.id, links: 'x' }]), ContentError);
});

