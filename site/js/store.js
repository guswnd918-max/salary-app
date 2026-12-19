// 데이터 저장: 폰 안 캐시(localStorage) + GitHub 비공개 저장소 동기화
import { b64encodeUtf8, b64decodeUtf8 } from './logic.js';

const SKEY = 'sal.settings.v1';
const CKEY = 'sal.cache.v1';

function readJSON(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch { return fallback; }
}
function writeJSON(key, v) {
  try { localStorage.setItem(key, JSON.stringify(v)); return true; } catch { return false; }
}

export function loadSettings() { return readJSON(SKEY, null); }
export function saveSettings(s) { writeJSON(SKEY, s); }
export function clearAll() { try { localStorage.removeItem(SKEY); localStorage.removeItem(CKEY); } catch {} }

export const CONFIG_PATH = 'data/config.json';
export const monthPath = (key) => `data/months/${key}.json`;

export function defaultConfig() {
  return {
    version: 1,
    payday: 25,
    profile: { annualGross: 0, children: 0, housingEligible: null },
    items: [],
    goal: { current: 0, target: 100000000, rate: 3.5, tax: 15.4, inflation: 2.7, excludeLocked: true },
  };
}

// ---------- GitHub Contents API ----------
export class GitHub {
  constructor({ owner, repo, token }) { this.owner = owner; this.repo = repo; this.token = token; }
  url(path = '') {
    const p = path ? '/contents/' + path.split('/').map(encodeURIComponent).join('/') : '';
    return `https://api.github.com/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}${p}`;
  }
  async req(method, path, body, isRepo = false) {
    const res = await fetch(isRepo ? this.url('') : this.url(path), {
      method,
      cache: 'no-store',
      headers: {
        Authorization: `Bearer ${this.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return res;
  }
  async check() {
    const res = await this.req('GET', '', null, true);
    if (res.status === 401) return { ok: false, reason: '토큰이 올바르지 않거나 만료됐습니다.' };
    if (res.status === 404) return { ok: false, reason: '저장소를 찾을 수 없습니다. 사용자명·저장소명과 토큰 권한(Contents)을 확인하세요.' };
    if (!res.ok) return { ok: false, reason: `GitHub 응답 오류 (${res.status})` };
    const j = await res.json();
    return { ok: true, private: !!j.private };
  }
  async getFile(path) {
    const res = await this.req('GET', path);
    if (res.status === 404) return { exists: false };
    if (!res.ok) throw httpError(res);
    const j = await res.json();
    return { exists: true, sha: j.sha, text: b64decodeUtf8(j.content || '') };
  }
  async listDir(path) {
    const res = await this.req('GET', path);
    if (res.status === 404) return [];
    if (!res.ok) throw httpError(res);
    const j = await res.json();
    return Array.isArray(j) ? j.filter((f) => f.type === 'file') : [];
  }
  async putFile(path, text, sha, message) {
    const body = { message, content: b64encodeUtf8(text) };
    if (sha) body.sha = sha;
    let res = await this.req('PUT', path, body);
    if (res.status === 409 || res.status === 422) {
      // 다른 기기에서 먼저 저장됨 → 최신 sha로 다시 저장 (이 기기 내용 우선)
      const cur = await this.getFile(path);
      if (cur.exists) body.sha = cur.sha; else delete body.sha;
      res = await this.req('PUT', path, body);
    }
    if (!res.ok) throw httpError(res);
    const j = await res.json();
    return j.content.sha;
  }
}
function httpError(res) {
  const e = new Error(`HTTP ${res.status}`);
  e.status = res.status;
  return e;
}

// ---------- 저장소 ----------
export class Store {
  constructor(settings, onChange) {
    this.settings = settings;
    this.onChange = onChange || (() => {});
    this.gh = settings && settings.mode === 'github' ? new GitHub(settings) : null;
    this.cache = readJSON(CKEY, null) || { config: null, months: {}, shas: {}, reports: [], dirty: {} };
    this.cache.dirty = this.cache.dirty || {};
    this.cache.reports = this.cache.reports || [];
    this.status = this.gh ? 'idle' : 'local';   // idle | syncing | ok | pending | error | local
    this.error = '';
    this.queue = Promise.resolve();
  }
  get config() { return this.cache.config || defaultConfig(); }
  get months() { return this.cache.months; }
  get hasConfig() { return !!this.cache.config; }
  persist() { writeJSON(CKEY, this.cache); }
  setStatus(s, err = '') { this.status = s; this.error = err; this.onChange('status'); }

  async pull() {
    if (!this.gh) return;
    this.setStatus('syncing');
    try {
      const c = this.cache;
      // 설정
      if (!c.dirty[CONFIG_PATH]) {
        const f = await this.gh.getFile(CONFIG_PATH);
        if (f.exists) { c.config = JSON.parse(f.text); c.shas[CONFIG_PATH] = f.sha; }
      }
      // 월별 기록: 목록의 sha가 바뀐 파일만 다시 받음
      const list = await this.gh.listDir('data/months');
      for (const f of list) {
        if (!/^\d{4}-\d{2}\.json$/.test(f.name)) continue;
        if (c.dirty[f.path] || c.shas[f.path] === f.sha) continue;
        const g = await this.gh.getFile(f.path);
        if (g.exists) { c.months[f.name.slice(0, 7)] = JSON.parse(g.text); c.shas[f.path] = g.sha; }
      }
      // Claude 월간 리포트: 최근 12개
      const reps = (await this.gh.listDir('reports')).filter((f) => /^\d{4}-\d{2}\.md$/.test(f.name))
        .sort((a, b) => b.name.localeCompare(a.name)).slice(0, 12);
      const known = Object.fromEntries(c.reports.map((r) => [r.name, r]));
      const next = [];
      for (const f of reps) {
        if (known[f.name] && known[f.name].sha === f.sha) { next.push(known[f.name]); continue; }
        const g = await this.gh.getFile(f.path);
        if (g.exists) next.push({ name: f.name, sha: g.sha, text: g.text });
      }
      c.reports = next;
      this.persist();
      this.onChange('data');
      await this.flush();
      if (this.status === 'syncing') this.setStatus('ok');
    } catch (e) {
      this.setStatus(e.status === 401 ? 'error' : 'pending', e.status === 401 ? '토큰 만료 또는 권한 없음' : '오프라인 — 연결되면 자동 저장');
    }
  }

  saveConfig(cfg) {
    this.cache.config = cfg;
    this.markDirty(CONFIG_PATH);
  }
  saveMonth(key, rec) {
    this.cache.months[key] = rec;
    this.markDirty(monthPath(key));
  }
  markDirty(path) {
    this.cache.dirty[path] = true;
    this.persist();
    this.onChange('data');
    if (this.gh) this.flush();
  }

  flush() {
    if (!this.gh) return Promise.resolve();
    // 저장은 한 번에 하나씩 순서대로
    this.queue = this.queue.then(() => this._flush()).catch(() => {});
    return this.queue;
  }
  async _flush() {
    const c = this.cache;
    const paths = Object.keys(c.dirty);
    if (!paths.length) return;
    this.setStatus('syncing');
    try {
      for (const path of paths) {
        let obj;
        if (path === CONFIG_PATH) obj = c.config;
        else { const key = path.slice(12, 19); obj = c.months[key]; }
        if (!obj) { delete c.dirty[path]; continue; }
        const text = JSON.stringify(obj, null, 2) + '\n';
        const name = path === CONFIG_PATH ? '설정' : path.slice(12, 19);
        c.shas[path] = await this.gh.putFile(path, text, c.shas[path], `update ${name}`);
        delete c.dirty[path];
        this.persist();
      }
      this.setStatus('ok');
    } catch (e) {
      this.setStatus(e.status === 401 ? 'error' : 'pending', e.status === 401 ? '토큰 만료 또는 권한 없음' : '오프라인 — 연결되면 자동 저장');
    }
  }

  exportJSON() {
    return JSON.stringify({ exportedAt: new Date().toISOString(), config: this.cache.config, months: this.cache.months }, null, 2);
  }
  importJSON(text) {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object' || !j.months) throw new Error('형식이 맞지 않는 파일입니다.');
    if (j.config) this.saveConfig(j.config);
    for (const [k, v] of Object.entries(j.months)) if (/^\d{4}-\d{2}$/.test(k)) this.saveMonth(k, v);
  }
}
