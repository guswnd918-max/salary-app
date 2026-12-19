import { test } from 'node:test';
import assert from 'node:assert/strict';

// 브라우저 localStorage 대체
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};

// 가짜 GitHub Contents API
const files = new Map();
let shaN = 0, calls = [];
const PREFIX = 'https://api.github.com/repos/me/salary-data';
globalThis.fetch = async (url, opts = {}) => {
  const method = opts.method || 'GET';
  calls.push(`${method} ${url.replace(PREFIX, '')}`);
  const json = (status, body) => ({ status, ok: status < 300, json: async () => body });
  if (opts.headers.Authorization !== 'Bearer tok') return json(401, {});
  if (url === PREFIX) return json(200, { private: true });
  const path = decodeURIComponent(url.replace(PREFIX + '/contents/', ''));
  if (method === 'GET') {
    if (files.has(path)) return json(200, { sha: files.get(path).sha, content: files.get(path).content.replace(/(.{60})/g, '$1\n') });
    const kids = [...files.keys()].filter((p) => p.startsWith(path + '/'));
    if (kids.length) return json(200, kids.map((p) => ({ type: 'file', name: p.split('/').pop(), path: p, sha: files.get(p).sha })));
    return json(404, {});
  }
  if (method === 'PUT') {
    const body = JSON.parse(opts.body);
    const cur = files.get(path);
    if (cur && body.sha !== cur.sha) return json(409, {});
    if (!cur && body.sha) return json(422, {});
    const sha = 'sha' + (++shaN);
    files.set(path, { sha, content: body.content });
    return json(cur ? 200 : 201, { content: { sha } });
  }
  return json(405, {});
};

const { Store, GitHub } = await import('../site/js/store.js');
const { b64encodeUtf8, b64decodeUtf8 } = await import('../site/js/logic.js');
const put = (p, obj) => files.set(p, { sha: 'sha' + (++shaN), content: b64encodeUtf8(JSON.stringify(obj)) });
const read = (p) => JSON.parse(b64decodeUtf8(files.get(p).content));
const S = { mode: 'github', owner: 'me', repo: 'salary-data', token: 'tok' };

test('연결 확인: 토큰 오류와 비공개 여부', async () => {
  assert.deepEqual(await new GitHub(S).check(), { ok: true, private: true });
  assert.equal((await new GitHub({ ...S, token: 'bad' }).check()).ok, false);
});

test('불러오기 → 수정 → 저장 (한글 포함), 변경된 파일만 다시 받음', async () => {
  put('data/config.json', { payday: 21, items: [{ id: 'a', name: '연금저축', kind: 'save', amount: 500000 }] });
  put('data/months/2026-11.json', { salary: { paidOn: '2026-11-21', net: 3500000 } });
  put('reports/2026-10.md', '## 요약');
  files.set('reports/2026-10.md', { sha: 'r1', content: b64encodeUtf8('## 요약\n- 좋음') });
  const st = new Store(S);
  await st.pull();
  assert.equal(st.status, 'ok');
  assert.equal(st.config.payday, 21);
  assert.equal(st.months['2026-11'].salary.net, 3500000);
  assert.equal(st.cache.reports[0].text, '## 요약\n- 좋음');

  st.saveMonth('2026-12', { salary: { paidOn: '2026-12-21', net: 3600000 }, entries: [{ memo: '점심 🍜' }] });
  await st.flush();
  assert.equal(read('data/months/2026-12.json').entries[0].memo, '점심 🍜');
  assert.deepEqual(st.cache.dirty, {});

  calls = [];
  await new Store(S).pull();            // 새 인스턴스지만 캐시(localStorage)를 공유
  assert.ok(!calls.some((c) => c.includes('2026-11.json')), '바뀌지 않은 달은 다시 받지 않음');
});

test('다른 기기가 먼저 저장해 sha가 어긋나도 이 기기 내용으로 저장', async () => {
  const st = new Store(S);
  await st.pull();
  put('data/config.json', { payday: 25, items: [] });   // 다른 기기에서 변경
  st.saveConfig({ ...st.config, payday: 10 });
  await st.flush();
  assert.equal(read('data/config.json').payday, 10);
  assert.equal(st.status, 'ok');
});

test('오프라인이면 대기 상태로 남았다가 다시 저장', async () => {
  const st = new Store(S);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  st.saveMonth('2027-01', { salary: { paidOn: '2027-01-21', net: 1 } });
  await st.flush();
  assert.equal(st.status, 'pending');
  assert.ok(st.cache.dirty['data/months/2027-01.json']);
  globalThis.fetch = realFetch;
  await st.flush();
  assert.equal(st.status, 'ok');
  assert.equal(read('data/months/2027-01.json').salary.net, 1);
});

test('저장 대기 중인 달은 불러오기가 덮어쓰지 않음', async () => {
  const st = new Store(S);
  st.cache.months['2027-02'] = { local: true };
  st.cache.dirty['data/months/2027-02.json'] = true;
  put('data/months/2027-02.json', { remote: true });
  const realFetch = globalThis.fetch;
  let block = true;
  globalThis.fetch = async (u, o) => (block && o.method === 'PUT' ? (() => { throw new TypeError('x'); })() : realFetch(u, o));
  await st.pull();
  assert.equal(st.months['2027-02'].local, true);
  block = false;
  globalThis.fetch = realFetch;
});

test('백업 내보내기 → 불러오기 왕복', async () => {
  const st = new Store(S);
  await st.pull();
  const dump = st.exportJSON();
  mem.clear();
  const st2 = new Store({ mode: 'local' });
  st2.importJSON(dump);
  assert.equal(st2.months['2026-12'].salary.net, 3600000);
  assert.throws(() => st2.importJSON('{"x":1}'));
});
