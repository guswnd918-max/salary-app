import * as L from './logic.js';
import { Store, GitHub, loadSettings, saveSettings, clearAll } from './store.js';

const esc = L.escapeHtml;
const $ = (sel, root = document) => root.querySelector(sel);
const app = document.getElementById('app');

const TAGS = {
  '': '없음', pension: '연금저축', irp: 'IRP', housing: '주택청약', isa: 'ISA',
  youth: '청년도약계좌', insurance: '보장성보험', jeonse: '전세대출 원리금', rent: '월세',
};
const LOCKED = new Set(['pension', 'irp', 'youth', 'isa']);   // 중도 인출이 어려운 계좌
const METHOD = { credit: '신용', debit: '체크', cash: '현금' };
const SOURCE = { account: '통장에서', payroll: '월급에서 공제', company: '회사가 냄' };
const SOURCE_TAG = { account: '', payroll: '<span class="tag">급여공제</span>', company: '<span class="tag">회사 부담</span>' };

const ICON = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/><path d="M3 19.5h18"/></svg>',
  items: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" stroke-width="2.6" stroke-linecap="round"/></svg>',
  analysis: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M4 3.5v17h16.5"/><path d="M8.5 16.5v-5M13 16.5V8M17.5 16.5v-3"/></svg>',
  goal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r="1" fill="currentColor"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
};

let settings = loadSettings();
let store = null;
let view = ['home', 'items', 'analysis', 'goal', 'settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
let sheet = null;          // 열린 입력 시트
let anKey = null;          // 분석 탭에서 보는 기간
let anYearOffset = 0;      // 0 = 올해, -1 = 작년
let openReport = null;
let today = L.todayLocal();
let toastTimer = null;

// ---------- 유틸 ----------
const parseMoney = (v) => Number(String(v || '').replace(/[^\d]/g, '')) || 0;
const fmtInput = (n) => (n ? Number(n).toLocaleString('ko-KR') : '');
const mmdd = (s) => s.slice(5).replace('-', '.');
const clone = (o) => JSON.parse(JSON.stringify(o));
const uid = () => Math.random().toString(36).slice(2, 9);
const sumTag = (items, tag) => L.sum(items.filter((i) => i.on !== false && i.tag === tag).map((i) => i.amount));

function latestSalaryRec(months) {
  const keys = Object.keys(months).filter((k) => months[k] && months[k].salary).sort();
  return keys.length ? { key: keys[keys.length - 1], rec: months[keys[keys.length - 1]] } : null;
}

// ---------- 시작 ----------
function start() {
  if (!settings) { renderSetup(); return; }
  store = new Store(settings, (what) => { if (what === 'status') renderStrip(); else scheduleRender(); });
  app.innerHTML = '<div id="strip"></div><main id="main"></main><nav class="tabs" id="tabs" aria-label="화면"></nav><div id="sheetRoot"></div><div id="toastRoot" aria-live="polite"></div>';
  renderAll();
  store.pull();
  addEventListener('online', () => store.flush());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { today = L.todayLocal(); store.pull(); renderMain(); }
  });
  addEventListener('hashchange', () => {
    const h = location.hash.slice(1);
    if (['home', 'items', 'analysis', 'goal', 'settings'].includes(h) && h !== view) { view = h; renderAll(); }
  });
}

function go(v) { view = v; history.replaceState(null, '', '#' + v); renderAll(); scrollTo(0, 0); }

function renderAll() { renderStrip(); renderMain(); renderTabs(); }

function renderStrip() {
  const el = $('#strip'); if (!el) return;
  const cfg = store.config;
  const key = L.currentKey(today, cfg.payday, store.months);
  const b = L.periodBounds(key, cfg.payday, store.months[key]);
  const dday = L.dayNum(b.nextPay) - L.dayNum(today);
  const st = store.status;
  const stLabel = { ok: '동기화됨', syncing: '동기화 중', pending: '저장 대기', error: '연결 오류', local: '이 기기에만 저장', idle: '대기' }[st] || st;
  const left = view === 'settings'
    ? `<button class="iconbtn" data-act="go" data-v="home" aria-label="뒤로" style="margin:-10px 0 -10px -12px">${ICON.back}</button><h1>설정</h1>`
    : `<h1>월급 관리</h1><span class="code">P-${key.replace('-', '.')} · ${mmdd(b.start)}→${mmdd(b.end)} · D-${dday}</span>`;
  el.innerHTML = `<div class="strip">${left}<span class="dot ${st}" title="${esc(stLabel)}" role="img" aria-label="${esc(stLabel)}"></span>${view === 'settings' ? '' : `<button class="iconbtn" data-act="go" data-v="settings" aria-label="설정">${ICON.gear}</button>`}</div>`;
}

function renderTabs() {
  const el = $('#tabs'); if (!el) return;
  const t = [['home', '현황'], ['items', '고정비'], ['analysis', '분석'], ['goal', '목표']];
  el.innerHTML = `<div class="in">${t.map(([v, label]) => `<button data-act="go" data-v="${v}" ${view === v ? 'aria-current="page"' : ''}>${ICON[v]}<span>${label}</span></button>`).join('')}</div>`;
}

// 입력 중인 칸이 있으면 화면을 다시 그리지 않고, 포커스가 빠진 뒤에 그림
let pendingRender = false;
function scheduleRender() {
  const a = document.activeElement, m = $('#main');
  if (m && a && m.contains(a) && a.matches('input,select,textarea')) { pendingRender = true; return; }
  renderMain();
}
document.addEventListener('focusout', () => {
  if (!pendingRender) return;
  setTimeout(() => {
    const a = document.activeElement, m = $('#main');
    if (m && a && m.contains(a) && a.matches('input,select,textarea')) return;
    pendingRender = false; renderMain();
  }, 0);
});

function renderMain() {
  const el = $('#main'); if (!el) return;
  if (!store.hasConfig && store.status === 'syncing') { el.innerHTML = '<p class="empty muted">저장소에서 불러오는 중…</p>'; return; }
  const fn = { home: homeView, items: itemsView, analysis: analysisView, goal: goalView, settings: settingsView }[view];
  el.innerHTML = fn();
  renderStrip();
  drawCharts();
}

// ---------- 현황 ----------
function homeView() {
  const cfg = store.config, months = store.months;
  const key = L.currentKey(today, cfg.payday, months);
  const rec = months[key];
  const s = L.periodSummary(key, rec, cfg, today, months);

  if (!s.hasSalary) {
    const last = latestSalaryRec(months);
    const expNet = last ? last.rec.salary.net : 0;
    const items = (cfg.items || []).filter((i) => L.sourceOf(i) === 'account');
    const save = L.sum(L.activeItems(items, 'save').map((i) => i.amount));
    const fixed = L.sum(L.activeItems(items, 'fixed').map((i) => i.amount));
    return `
    <section class="blk grid-bg">
      <h2>이번 기간 월급 <span>${L.paydayOfKey(key, cfg.payday)} 예정</span></h2>
      <p style="margin:0 0 12px">아직 입력되지 않았습니다. 월급이 들어오면 아래 버튼을 눌러 주세요.</p>
      ${expNet ? `<div class="eq">지난달 기준 예상: 실수령 <b>${L.won(expNet)}</b> − 통장 저축 <b>${L.won(save)}</b> − 통장 고정 <b>${L.won(fixed)}</b></div>
      <div class="big"><span class="v num">${L.won(expNet - save - fixed)}</span><span class="u">원 생활비 예상</span></div>` : ''}
    </section>
    <section class="blk"><div class="row"><button class="btn pri" data-act="sheet-salary">월급 들어옴</button><button class="btn" data-act="sheet-spend">지출 기록</button></div></section>
    ${variableBlock(s)}
    ${recentEntries(rec)}`;
  }

  const over = s.remain < 0;
  const elapsedPct = Math.min(s.elapsed, 1), burnPct = Math.min(s.burn, 1);
  const projSpent = s.elapsed > 0 ? s.spent / s.elapsed : s.spent;
  const projRemain = s.budget - projSpent;
  let note;
  if (s.budget <= 0) note = `<div class="note warn">저축 + 고정비가 실수령액 이상입니다. 생활비 예산이 ${L.won(s.budget)}원입니다.</div>`;
  else if (s.elapsed > 0.05 && s.pace > 0.05) note = `<div class="note warn">시간 경과보다 ${Math.round(s.pace * 100)}%p 빠르게 쓰는 중. 지금 속도 유지 시 기간 말 ${projRemain < 0 ? `<b class="num">${L.won(-projRemain)}</b>원 초과` : `<b class="num">${L.won(projRemain)}</b>원 남음`}.</div>`;
  else if (s.elapsed > 0.05) note = `<div class="note">예산 소진이 시간 경과 이내입니다. 지금 속도면 기간 말 <b class="num">${L.won(Math.max(projRemain, 0))}</b>원 남음.</div>`;
  else note = '';

  const total = Math.max(s.inTotal, s.save + s.fixed + s.spent, 1);
  const w = (v) => `${Math.max(v, 0) / total * 100}%`;
  const segs = [
    ['s1', s.save, '저축'], ['s2', s.fixed, '고정'], ['s3', Math.min(s.spent, Math.max(s.budget, 0)), '변동'],
    over ? ['s5', s.spent - Math.max(s.budget, 0), '초과'] : ['s4', s.remain, '남음'],
  ];
  return `
  <section class="blk grid-bg">
    <div class="eq">현금 수지 &nbsp;ΔB = Q<sub>in</sub> − (Q<sub>저축</sub> + Q<sub>고정</sub> + Q<sub>변동</sub>)</div>
    ${s.pre > 0 ? `<div class="eq" style="margin-top:2px">Q<sub>in</sub> = 실수령 <b>${L.won(s.net)}</b> + 미리 빠진 <b>${L.won(s.pre)}</b></div>` : ''}
    <div class="eq" style="margin-top:2px"><b>${L.won(s.inTotal)}</b> − (<b>${L.won(s.save)}</b> + <b>${L.won(s.fixed)}</b> + <b>${L.won(s.spent)}</b>)</div>
    <div class="big"><span class="v num ${over ? 'neg' : ''}">${over ? '−' : ''}${L.won(Math.abs(s.remain))}</span><span class="u">원 ${over ? '초과' : '남음'}</span></div>
    <div class="sub">${s.daysLeft > 0 ? `하루 가용 ${L.won(s.daily)}원 × ${s.daysLeft}일` : '기간 종료'}</div>
  </section>
  <section class="blk">
    <h2>진행률 <span class="num">${mmdd(s.start)} → ${mmdd(s.end)}</span></h2>
    <div class="gauge">
      <span>시간 경과</span><span class="bar"><i class="t" style="width:${elapsedPct * 100}%"></i></span><span class="pv">${L.pct(s.elapsed)}</span>
      <span>예산 소진</span><span class="bar"><i class="${s.burn > s.elapsed + 0.05 ? 'over' : ''}" style="width:${burnPct * 100}%"></i></span><span class="pv">${isFinite(s.burn) ? L.pct(s.burn) : '—'}</span>
    </div>
    ${note}
  </section>
  <section class="blk">
    <h2>월급 분배 <span class="num">${L.won(s.inTotal)}원</span></h2>
    <div class="stack" role="img" aria-label="저축 ${L.pct(s.save / total)}, 고정 ${L.pct(s.fixed / total)}, 변동 ${L.pct(s.spent / total)}">
      ${segs.map(([c, v, lb]) => v > 0 ? `<span class="${c}" style="width:${w(v)}">${v / total > 0.12 ? lb : ''}</span>` : '').join('')}
    </div>
    <div class="legend">
      ${segs.filter(([, v]) => v > 0).map(([c, v, lb]) => `<span><i class="sw ${c}"></i>${lb}</span><span class="num">${L.won(v)}</span><span class="num muted">${L.pct(v / total)}</span>`).join('')}
    </div>
  </section>
  <section class="blk">
    <h2>지표</h2>
    <div class="kv">
      <span>계획 저축률 <span class="sym">Q저축/Q_in</span></span><span class="num">${s.saveRatePlan.toFixed(2)}</span>
      <span>실제 저축률 <span class="sym">(Q저축+ΔB)/Q_in</span></span><span class="num">${s.saveRateActual.toFixed(2)}</span>
      <span>고정비율 <span class="sym">f = Q고정/Q_in</span></span><span class="num">${s.fixedRatio.toFixed(2)}</span>
      <span>생활비 예산 <span class="sym">실수령 − 통장 저축·고정</span></span><span class="num">${L.won(s.budget)}</span>
    </div>
  </section>
  <section class="blk"><div class="row"><button class="btn pri" data-act="sheet-spend">지출 기록</button><button class="btn" data-act="sheet-salary">월급 수정</button></div></section>
  ${variableBlock(s)}
  ${recentEntries(rec)}`;
}

// 매달 금액이 다른 항목 (관리비 등): 예상 금액으로 계산하다가 나가면 실제 금액 기록
function variableBlock(s) {
  if (!s.variable.length) return '';
  return `<section class="blk"><h2>매달 금액이 다른 항목 <span>${s.pending.length ? `${s.pending.length}개 기록 전` : '모두 기록됨'}</span></h2>
    ${s.variable.map((v) => `<button class="item ${v.state === 'paid' ? '' : 'pend'}" data-act="sheet-paid" data-id="${esc(v.id)}">
      <span class="nm">${esc(v.name)}</span><span class="am">${v.state === 'paid' ? '' : '예상 '}${L.won(v.amount)}</span>
      <span class="meta">${v.state === 'paid' ? '실제 금액 기록됨 · 누르면 수정' : '나가면 눌러서 실제 금액 기록'}</span></button>`).join('')}
  </section>`;
}

function recentEntries(rec) {
  const es = (rec && rec.entries) ? rec.entries.slice(-5).reverse() : [];
  if (!es.length) return '';
  return `<section class="blk"><h2>최근 기록</h2>${es.map((e) => `
    <div class="item" style="cursor:default"><span class="nm">${esc(e.memo || METHOD[e.method] + ' 결제')}</span><span class="am">${L.won(e.amount)}</span>
    <span class="meta">${mmdd(e.date)} · ${METHOD[e.method]}</span></div>`).join('')}</section>`;
}

// ---------- 고정비 ----------
function itemsView() {
  const cfg = store.config;
  const items = cfg.items || [];
  const save = items.filter((i) => i.kind === 'save'), fixed = items.filter((i) => i.kind === 'fixed');
  const last = latestSalaryRec(store.months);
  const net = last ? last.rec.salary.net : 0;
  const sSum = L.sum(L.activeItems(items, 'save').map((i) => i.amount));
  const fSum = L.sum(L.activeItems(items, 'fixed').map((i) => i.amount));
  const accSum = L.sum(items.filter((i) => i.on !== false && L.sourceOf(i) === 'account').map((i) => i.amount));
  const preSum = sSum + fSum - accSum;
  const row = (it) => `<button class="item ${it.on === false ? 'off' : ''}" data-act="sheet-item" data-id="${esc(it.id)}">
    <span class="nm">${esc(it.name)}${it.tag && !String(it.name).startsWith(TAGS[it.tag] || '\u0000') ? `<span class="tag">${esc(TAGS[it.tag] || it.tag)}</span>` : ''}${it.variable ? '<span class="tag">변동</span>' : ''}${SOURCE_TAG[L.sourceOf(it)]}</span>
    <span class="am">${it.variable ? '예상 ' : ''}${L.won(it.amount)}</span>
    ${it.day || it.variable ? `<span class="meta">${[it.day ? `매월 ${Number(it.day)}일` : '', it.variable ? '매달 실제 금액은 현황 탭에서 기록' : ''].filter(Boolean).join(' · ')}</span>` : ''}</button>`;
  return `
  <section class="blk grid-bg">
    <div class="kv">
      <span>저축·투자 합계</span><span class="num">${L.won(sSum)}</span>
      <span>고정지출 합계</span><span class="num">${L.won(fSum)}</span>
      ${preSum ? `<span>그중 월급에서 미리 빠짐·회사 부담</span><span class="num">${L.won(preSum)}</span>` : ''}
      ${net ? `<span>예상 생활비 <span class="sym">최근 실수령 ${L.man(net)} − 통장에서 나가는 ${L.man(accSum)}</span></span><span class="num" style="color:var(--cobalt)">${L.won(net - accSum)}</span>` : ''}
    </div>
  </section>
  <section class="blk"><h2>저축·투자 <span class="num">${L.won(sSum)}</span></h2>${save.map(row).join('') || '<p class="muted" style="margin:0">항목 없음</p>'}
    <button class="link" data-act="sheet-item" data-kind="save">+ 저축 항목 추가</button></section>
  <section class="blk"><h2>고정지출 <span class="num">${L.won(fSum)}</span></h2>${fixed.map(row).join('') || '<p class="muted" style="margin:0">항목 없음</p>'}
    <button class="link" data-act="sheet-item" data-kind="fixed">+ 고정지출 추가</button></section>
  <section class="blk"><p class="muted" style="font-size:13px;margin:0">월급을 입력하는 순간 이 목록이 그 달 기록에 복사됩니다. 여기서 바꾼 금액은 그 뒤에 입력하는 달부터 반영되고, 이미 입력한 달에 반영하려면 그 달 월급을 다시 저장하면 됩니다. 태그는 연말정산 계산에 쓰입니다.</p></section>`;
}

// ---------- 분석 ----------
function analysisView() {
  const cfg = store.config, months = store.months;
  const keys = Object.keys(months).filter((k) => months[k] && months[k].salary).sort();
  if (!keys.length) return '<p class="empty muted">월급을 한 번 이상 입력하면 분석이 표시됩니다.</p>' + taxBlock(cfg, months) + reportsBlock();
  const cur = L.currentKey(today, cfg.payday, months);
  if (!anKey || !keys.includes(anKey)) {
    const done = keys.filter((k) => k < cur || L.periodSummary(k, months[k], cfg, today, months).daysLeft === 0);
    anKey = done.length ? done[done.length - 1] : keys[keys.length - 1];
  }
  const i = keys.indexOf(anKey);
  const s = L.periodSummary(anKey, months[anKey], cfg, today, months);
  const prevKey = keys[i - 1];
  const p = prevKey ? L.periodSummary(prevKey, months[prevKey], cfg, today, months) : null;
  const d = (a, b, inv = false) => {
    if (!p) return '';
    const x = a - b; if (Math.abs(x) < 0.005) return '<span class="delta muted">±0</span>';
    const good = inv ? x < 0 : x > 0;
    return `<span class="delta ${good ? 'up' : 'down'}">${x > 0 ? '+' : ''}${x.toFixed(2)}</span>`;
  };
  const sp = months[anKey].spend || {};
  return `
  <section class="blk">
    <div class="row" style="align-items:center;gap:0">
      <button class="iconbtn" data-act="an-prev" ${i > 0 ? '' : 'disabled'} aria-label="이전 기간" style="margin:0;transform:none">${ICON.back}</button>
      <div style="flex:1;text-align:center"><div style="font-weight:600">${anKey.replace('-', '년 ')}월 월급 기간</div><div class="num muted" style="font-size:12px">${s.start} → ${s.end}${s.daysLeft > 0 ? ' · 진행 중' : ''}</div></div>
      <button class="iconbtn" data-act="an-next" ${i < keys.length - 1 ? '' : 'disabled'} aria-label="다음 기간" style="margin:0;transform:scaleX(-1)">${ICON.back}</button>
    </div>
  </section>
  <section class="blk grid-bg">
    <h2>현금 수지 결과</h2>
    <div class="kv">
      <span>실수령 (통장 입금)</span><span class="num">${L.won(s.net)}</span>
      ${s.pre > 0 ? `<span>월급에서 미리 빠짐·회사 부담</span><span class="num">${L.won(s.pre)}</span><span>Q_in 합계</span><span class="num">${L.won(s.inTotal)}</span>` : ''}
      <span>저축·투자</span><span class="num">${L.won(s.save)}</span>
      <span>고정지출</span><span class="num">${L.won(s.fixed)}</span>
      <span>변동지출 <span class="sym">신용 ${L.man(sp.credit || 0)} · 체크 ${L.man(sp.debit || 0)} · 현금 ${L.man(sp.cash || 0)}</span></span><span class="num">${L.won(s.spent)}</span>
      <span style="font-weight:600">남은 돈 ΔB</span><span class="num" style="font-weight:600;color:${s.remain < 0 ? 'var(--warn)' : 'var(--cobalt)'}">${L.won(s.remain)}</span>
    </div>
  </section>
  <section class="blk">
    <h2>지표 ${p ? `<span>지난 기간 대비</span>` : ''}</h2>
    <div class="kv">
      <span>실제 저축률</span><span class="num">${s.saveRateActual.toFixed(2)}${d(s.saveRateActual, p && p.saveRateActual)}</span>
      <span>고정비율</span><span class="num">${s.fixedRatio.toFixed(2)}${d(s.fixedRatio, p && p.fixedRatio, true)}</span>
      <span>생활비 예산 대비 사용</span><span class="num">${isFinite(s.burn) ? s.burn.toFixed(2) : '—'}${p && isFinite(p.burn) && isFinite(s.burn) ? d(s.burn, p.burn, true) : ''}</span>
    </div>
  </section>
  ${taxBlock(cfg, months)}
  ${reportsBlock()}`;
}

function remainingPaydays(cfg, months, year) {
  const cur = L.currentKey(today, cfg.payday, months);
  let n = 0;
  let k = months[cur] && months[cur].salary ? L.shiftKey(cur, 1) : cur;
  for (let guard = 0; guard < 14; guard++, k = L.shiftKey(k, 1)) {
    const pd = L.paydayOfKey(k, cfg.payday);
    if (L.parseYmd(pd).y !== year) break;
    n++;
  }
  return n;
}

function taxBlock(cfg, months) {
  const R = L.RULES_2026;
  const year = L.parseYmd(today).y + anYearOffset;
  const ytd = L.withCarry(L.yearToDate(year, months, cfg), (cfg.carry || {})[year]);
  const g = L.annualGrossEstimate(cfg, ytd);
  const gross = g.value;
  const items = cfg.items || [];
  const rem = anYearOffset === 0 ? remainingPaydays(cfg, months, year) : 0;
  const pen = ytd.tags.pension || 0, irp = ytd.tags.irp || 0, house = ytd.tags.housing || 0;
  const penM = sumTag(items, 'pension'), irpM = sumTag(items, 'irp'), houseM = sumTag(items, 'housing');
  const pc = L.pensionCredit(pen, irp, gross);
  const pcProj = L.pensionCredit(pen + penM * rem, irp + irpM * rem, gross);
  const hd = L.housingDeduction(house, gross, cfg.profile && cfg.profile.housingEligible);
  const cd = L.cardDeduction(ytd.credit, ytd.debit, gross, (cfg.profile && cfg.profile.children) || 0);
  const isDec = L.parseYmd(today).m === 12 && anYearOffset === 0;

  const adv = [];
  // 연금
  if (!penM && !irpM && !pen && !irp) adv.push('연금저축·IRP 태그 항목이 없습니다. 납입 중이면 고정비 탭에서 태그를 지정하세요.');
  else if (pcProj.roomSolo > 0) adv.push(`연말까지 지금 속도면 연금저축 인정액 ${L.man(Math.min(pen + penM * rem, R.pension.solo))}. 연금저축 한도까지 <b class="num">${L.won(pcProj.roomSolo)}</b>원 더 넣으면 세액공제 약 <b class="num">+${L.won(pcProj.roomSolo * pcProj.rate)}</b>원.`);
  else if (pcProj.roomTotal > 0) adv.push(`연금저축 한도는 채움. IRP로 <b class="num">${L.won(pcProj.roomTotal)}</b>원 더 넣으면 세액공제 약 <b class="num">+${L.won(pcProj.roomTotal * pcProj.rate)}</b>원.`);
  else adv.push('연금저축·IRP 세액공제 한도(900만)를 채우는 속도입니다.');
  if (isDec && (pcProj.roomTotal > 0)) adv.push('연금저축·IRP는 12월 31일까지 입금이 완료된 금액만 올해 공제에 들어갑니다.');
  // 청약
  const he = cfg.profile && cfg.profile.housingEligible;
  if (he === null || he === undefined) adv.push('청약 소득공제는 무주택 세대주(또는 배우자)·총급여 7천만 이하일 때만 됩니다. 설정에서 해당 여부를 지정하세요.');
  else if (hd.ok) {
    const proj = Math.min(house + houseM * rem, R.housing.cap);
    if (proj < R.housing.cap) adv.push(`청약 연 인정 한도 300만 중 연말 예상 ${L.man(proj)}. 월 25만원이면 한도를 채워 소득공제 최대 120만.`);
    adv.push('청약 소득공제는 다음 해 2월 말까지 가입 은행에 무주택확인서를 내야 반영됩니다.');
  }
  // 카드
  if (!gross) adv.push('총급여를 알 수 없어 카드 공제를 계산하지 못했습니다. 설정에 연 총급여를 넣거나 월급 입력 때 세전 금액을 넣으세요.');
  else if (!cd.passed) adv.push(`카드 사용이 총급여 25%(${L.man(cd.threshold)})까지 <b class="num">${L.won(cd.toThreshold)}</b>원 남았습니다. 이 구간은 공제가 0이라 혜택 좋은 신용카드가 유리합니다.`);
  else if (cd.capped) adv.push('카드 소득공제 기본 한도에 도달했습니다. 이후 결제수단은 공제와 무관하니 카드 혜택 기준으로 고르세요.');
  else adv.push('25% 문턱을 넘었습니다. 남은 기간은 체크카드·현금영수증(30%)이 신용카드(15%)보다 공제가 2배입니다.');

  const prog = (label, val, max, marker, right) => `
    <div class="prog"><div class="top"><span>${label}</span><span class="num">${right}</span></div>
    <div class="bar"><i style="width:${Math.min(val / max, 1) * 100}%"></i>${marker ? `<b style="left:${marker / max * 100}%"></b>` : ''}</div></div>`;
  return `
  <section class="blk">
    <h2>${year}년 연말정산 진행 <span class="num">${R.year}년 귀속 규칙</span></h2>
    <div class="seg two-way" role="group" aria-label="연도"><button data-act="an-year" data-o="0" aria-pressed="${anYearOffset === 0}">올해</button><button data-act="an-year" data-o="-1" aria-pressed="${anYearOffset === -1}">작년</button></div>
    <div class="kv" style="margin-bottom:6px"><span>총급여 ${g.estimated ? '<span class="sym">추정</span>' : ''}</span><span class="num">${gross ? L.won(gross) : '미입력'}</span></div>
    ${prog('연금저축+IRP 인정액', pc.eligible, R.pension.total, R.pension.solo, `${L.man(pc.eligible)} / 900만 · 공제 ${L.won(pc.credit)}`)}
    ${prog('주택청약 인정액', hd.eligible, R.housing.cap, 0, hd.ok ? `${L.man(hd.eligible)} / 300만 · 소득공제 ${L.won(hd.deduction)}` : '요건 미해당')}
    ${gross ? prog('카드 사용액 (25% 문턱)', ytd.credit + ytd.debit, Math.max(cd.threshold * 2, ytd.credit + ytd.debit, 1), cd.threshold, `${L.man(ytd.credit + ytd.debit)} · 소득공제 ${L.won(cd.deduction)}`) : ''}
    <ul class="advice">${adv.map((a) => `<li>${a}</li>`).join('')}</ul>
    <p class="muted" style="font-size:12px;margin:10px 0 0">카드 사용액은 월급 기간을 일수 비례로 달력 연도에 배분한 추정치입니다. 확정값은 홈택스 연말정산 간소화 자료로 확인하세요.</p>
  </section>`;
}

function reportsBlock() {
  const reps = store.cache.reports || [];
  if (!reps.length) return `<section class="blk"><h2>Claude 월간 리포트</h2><p class="muted" style="margin:0;font-size:14px">${store.gh ? '아직 리포트가 없습니다. 월급일 다음 날 자동으로 작성됩니다.' : '동기화를 켜면 매달 Claude가 작성한 리포트가 여기에 표시됩니다.'}</p></section>`;
  const sel = openReport && reps.find((r) => r.name === openReport) ? openReport : reps[0].name;
  const r = reps.find((x) => x.name === sel);
  return `<section class="blk"><h2>Claude 월간 리포트 <span class="num">${esc(sel.slice(0, 7))}</span></h2>
    <div class="report">${L.miniMarkdown(r.text)}</div>
    ${reps.length > 1 ? `<div class="row" style="margin-top:8px">${reps.map((x) => `<button class="link" data-act="report" data-n="${esc(x.name)}" ${x.name === sel ? 'aria-current="true" style="font-weight:600"' : ''}>${esc(x.name.slice(0, 7))}</button>`).join('')}</div>` : ''}
  </section>`;
}

// ---------- 목표 ----------
function goalParams(cfg) {
  const g = Object.assign({ current: 0, target: 100000000, rate: 3.5, tax: 15.4, inflation: 2.7, excludeLocked: true, monthly: null }, cfg.goal || {});
  const items = L.activeItems(cfg.items || [], 'save');
  const auto = L.sum(items.filter((i) => !(g.excludeLocked && LOCKED.has(i.tag))).map((i) => i.amount));
  const P = g.monthly != null && g.monthly !== '' ? Number(g.monthly) : auto;
  return { g, auto, P };
}
function goalCalc(g, P) {
  const iat = (g.rate / 100) * (1 - g.tax / 100);
  const ra = L.realAnnual(g.rate, g.tax, g.inflation);
  const rm = L.monthlyRate(ra);
  const n = L.monthsToGoal(g.current, P, g.target, rm);
  const rn = L.monthlyRate(iat);
  const nNom = L.monthsToGoal(g.current, P, g.target, rn);
  return { iat, ra, rm, n, rn, nNom };
}
function goalView() {
  const cfg = store.config;
  const { g, auto, P } = goalParams(cfg);
  const field = (id, label, val, money = true, extra = '') => `<label class="field"><span>${label}</span><input id="${id}" class="${money ? 'money' : 'money'}" inputmode="${money ? 'numeric' : 'decimal'}" data-goal="${id}" value="${money ? fmtInput(val) : val}" ${extra}></label>`;
  return `
  <section class="blk">
    <div class="two">
      ${field('current', '지금 모은 돈 A₀ (원)', g.current)}
      ${field('target', '목표 금액 G (원, 현재가치)', g.target)}
    </div>
    <label class="field"><span>월 저축액 P (원) — 비우면 고정비 탭 저축 합계 ${L.won(auto)}</span><input id="monthly" class="money" inputmode="numeric" data-goal="monthly" value="${g.monthly != null && g.monthly !== '' ? fmtInput(g.monthly) : ''}" placeholder="${fmtInput(auto)}"></label>
    <label class="check"><input type="checkbox" data-goal="excludeLocked" ${g.excludeLocked ? 'checked' : ''}>자동 합계에서 연금저축·IRP·청년도약·ISA 제외 (중도 인출 어려움)</label>
    <div class="two" style="grid-template-columns:repeat(3,minmax(0,1fr))">
      ${field('rate', '예금 금리 i (%)', g.rate, false)}
      ${field('tax', '이자소득세 τ (%)', g.tax, false)}
      ${field('inflation', '물가상승률 π (%)', g.inflation, false)}
    </div>
    <p class="muted" style="font-size:12px;margin:-4px 0 0">기본값: 시중은행 1년 정기예금 평균 약 3.5%(2026년 가을), 소비자물가 2.7%(2026년 11월), 이자소득세 15.4%.</p>
  </section>
  <section class="blk grid-bg" id="goalOut">${goalOut(g, P)}</section>`;
}
function goalOut(g, P) {
  const c = goalCalc(g, P);
  const when = (n) => {
    if (!isFinite(n)) return '도달 불가 (100년 초과)';
    if (n === 0) return '이미 달성';
    const k = L.shiftKey(today.slice(0, 7), n);
    return `${n}개월 (${Math.floor(n / 12)}년 ${n % 12}개월) → ${k.replace('-', '.')}`;
  };
  return `
    <div class="formula">
      i<sub>세후</sub> = i(1−τ) = ${(g.rate / 100).toFixed(4)} × ${(1 - g.tax / 100).toFixed(3)} = ${c.iat.toFixed(5)}<br>
      r<sub>실질</sub> = (1+i<sub>세후</sub>)/(1+π) − 1 = ${(c.ra * 100).toFixed(3)}%/년<br>
      r<sub>월</sub> = (1+r<sub>실질</sub>)<sup>1/12</sup> − 1 = ${(c.rm * 100).toFixed(4)}%<br>
      n = ln[(G·r+P)/(A₀·r+P)] / ln(1+r)
    </div>
    <div class="big"><span class="v num" style="font-size:30px">${isFinite(c.n) ? c.n : '∞'}</span><span class="u">개월 (실질, 물가 반영)</span></div>
    <div class="sub">${when(c.n)}</div>
    <div class="kv" style="margin-top:10px">
      <span>물가 무시(명목) 시</span><span class="num">${isFinite(c.nNom) ? c.nNom + '개월' : '∞'}</span>
      <span>물가로 늦어지는 기간</span><span class="num">${isFinite(c.n) && isFinite(c.nNom) ? (c.n - c.nNom) + '개월' : '—'}</span>
      <span>월 저축액 P</span><span class="num">${L.won(P)}</span>
    </div>
    <svg class="chart" data-chart="goal" data-a0="${g.current}" data-p="${P}" data-g="${g.target}" data-r="${c.rm}" data-rn="${c.rn}" data-n="${isFinite(c.n) ? c.n : 0}" role="img" aria-label="목표 자산 경로 그래프"></svg>
    <p class="muted" style="font-size:12px;margin:4px 0 0">파란 선: 실질(현재가치) 잔액, 회색 선: 명목 잔액, 점선: 목표. 매월 말 P 적립, 월복리 가정.</p>`;
}

function drawCharts() {
  const svg = $('svg.chart[data-chart="goal"]');
  if (!svg) return;
  const draw = () => {
    const W = svg.clientWidth || 320, H = 200, pl = 62, pr = 8, pt = 10, pb = 22;
    const A0 = +svg.dataset.a0, P = +svg.dataset.p, G = +svg.dataset.g, r = +svg.dataset.r, rn = +svg.dataset.rn;
    let n = +svg.dataset.n; if (!n) n = 120;
    const N = Math.min(Math.max(Math.ceil(n * 1.15), 12), 1200);
    const real = [], nom = [];
    for (let k = 0; k <= N; k++) { real.push(L.balanceAt(A0, P, r, k)); nom.push(L.balanceAt(A0, P, rn, k)); }
    const ymax = Math.max(G * 1.1, ...nom.slice(0, N + 1), 1);
    const X = (k) => pl + (W - pl - pr) * k / N, Y = (v) => pt + (H - pt - pb) * (1 - v / ymax);
    const path = (arr) => arr.map((v, k) => `${k ? 'L' : 'M'}${X(k).toFixed(1)},${Y(v).toFixed(1)}`).join('');
    const ticks = [0, 0.5, 1].map((f) => ymax * f);
    const ystep = N > 60 ? 12 * Math.ceil(N / 12 / 5) : 12;
    let xt = '';
    for (let k = 0; k <= N; k += ystep) xt += `<text x="${X(k)}" y="${H - 6}" text-anchor="middle">${k / 12}년</text>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `
      ${ticks.map((v) => `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${pl - 6}" y="${Y(v) + 3}" text-anchor="end">${L.man(v)}</text>`).join('')}
      ${xt}
      <line x1="${pl}" x2="${W - pr}" y1="${Y(G)}" y2="${Y(G)}" stroke="var(--ink)" stroke-dasharray="4 4"/>
      <path d="${path(nom)}" fill="none" stroke="var(--seg2)" stroke-width="1.5"/>
      <path d="${path(real)}" fill="none" stroke="var(--cobalt)" stroke-width="2.2"/>
      ${+svg.dataset.n ? `<circle cx="${X(+svg.dataset.n)}" cy="${Y(G)}" r="4" fill="var(--cobalt)"/>` : ''}`;
  };
  draw();
  if (!svg._ro) { svg._ro = new ResizeObserver(draw); svg._ro.observe(svg); }
}

// ---------- 설정 ----------
function settingsView() {
  const cfg = store.config, pf = cfg.profile || {};
  const he = pf.housingEligible;
  const st = settings.mode === 'github' ? `${esc(settings.owner)}/${esc(settings.repo)} · ${store.status === 'ok' ? '동기화됨' : esc(store.error || store.status)}` : '이 기기에만 저장 (동기화 없음)';
  return `
  <section class="blk">
    <h2>급여</h2>
    <label class="field"><span>월급일 (1–31, 없는 날은 말일)</span><input id="payday" inputmode="numeric" class="money" data-set="payday" value="${cfg.payday}"></label>
    <label class="field"><span>연 총급여 (원, 비우면 세전 입력값으로 추정)</span><input id="annualGross" inputmode="numeric" class="money" data-set="annualGross" value="${fmtInput(pf.annualGross)}"></label>
    <label class="field"><span>기본공제 자녀 수 (카드 공제 한도)</span><select id="children" data-set="children">${[0, 1, 2].map((n) => `<option value="${n}" ${Number(pf.children || 0) === n ? 'selected' : ''}>${n === 2 ? '2명 이상' : n + '명'}</option>`).join('')}</select></label>
    <label class="field"><span>청약 소득공제 요건 (무주택 세대주 또는 배우자)</span><select id="housingEligible" data-set="housingEligible">
      <option value="" ${he == null ? 'selected' : ''}>모름</option><option value="yes" ${he === true ? 'selected' : ''}>해당</option><option value="no" ${he === false ? 'selected' : ''}>해당 안 됨</option></select></label>
  </section>
  <section class="blk">
    <h2>${L.parseYmd(today).y}년 앱 사용 전 누적 <span>연말정산 보정</span></h2>
    <p class="muted" style="font-size:13px;margin:0 0 10px">올해 앱을 쓰기 전에 이미 넣은·쓴 금액입니다. 증권사·은행 앱이나 홈택스에서 확인해 넣으면 분석 탭의 공제 계산이 정확해집니다.</p>
    <div class="two">${[['pension', '연금저축 납입'], ['irp', 'IRP 납입'], ['housing', '주택청약 납입'], ['credit', '신용카드 사용'], ['debit', '체크·현금영수증']].map(([k, lb]) =>
      `<label class="field"><span>${lb}</span><input id="carry_${k}" class="money" inputmode="numeric" data-carry="${k}" value="${fmtInput(((cfg.carry || {})[L.parseYmd(today).y] || {})[k])}"></label>`).join('')}</div>
  </section>
  <section class="blk">
    <h2>동기화</h2>
    <p style="margin:0 0 10px;font-size:14px">${st}</p>
    <div class="row">${settings.mode === 'github' ? '<button class="btn" data-act="sync">지금 동기화</button>' : ''}<button class="btn ghost" data-act="disconnect">${settings.mode === 'github' ? '연결 해제' : 'GitHub 연결'}</button></div>
  </section>
  <section class="blk">
    <h2>백업</h2>
    <div class="row"><button class="btn" data-act="export">파일로 내보내기</button><label class="btn ghost" style="display:flex;align-items:center;justify-content:center;cursor:pointer">불러오기<input type="file" accept="application/json,.json" data-act="import" class="sr"></label></div>
  </section>
  <section class="blk"><p class="muted" style="font-size:12px;margin:0">세제 계산 기준: ${L.RULES_2026.year}년 귀속 (연금저축 600만·합산 900만, 공제율 16.5%/13.2% 기준 총급여 5,500만 / 청약 300만×40%, 총급여 7천만 이하 / 카드 총급여 25% 초과분, 신용 15%·체크 30%). 매년 개정될 수 있습니다.</p></section>`;
}

// ---------- 초기 연결 화면 ----------
function storageWorks() {
  try { localStorage.setItem('sal.probe', '1'); const ok = localStorage.getItem('sal.probe') === '1'; localStorage.removeItem('sal.probe'); return ok; } catch { return false; }
}
function renderSetup(err = '') {
  const host = location.hostname;
  const owner = host.endsWith('.github.io') ? host.split('.')[0] : '';
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const warn = !storageWorks()
    ? '<div class="note warn" style="margin-top:0">이 브라우저가 저장을 막고 있어서 열 때마다 토큰을 묻게 됩니다. 사파리의 개인정보 보호 브라우징이 켜져 있으면 끄고 다시 열어 주세요.</div>'
    : ios && !standalone
      ? '<div class="note warn" style="margin-top:0">지금 <b>사파리 탭</b>에서 열려 있습니다. 사파리 탭과 홈 화면 아이콘은 저장 공간이 따로라서, 여기서 연결해도 아이콘으로 열면 또 묻습니다. <b>공유 → 홈 화면에 추가</b> 후 그 아이콘으로 열어서 한 번만 연결하세요.</div>'
      : '';
  app.innerHTML = `
  <div class="strip"><h1>월급 관리 · 연결</h1></div>
  <div class="setup">
    ${warn}
    <p style="margin-top:${warn ? '14px' : '0'}">지출 기록을 <b>비공개 저장소</b>(salary-data)에 저장합니다. 그 저장소 하나에만 쓸 수 있는 토큰을 한 번 넣어 주세요. 토큰은 이 기기에만 저장되고 다른 곳으로 보내지지 않습니다.</p>
    <ol>
      <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">토큰 만들기 페이지</a> 열기</li>
      <li>Repository access → <b>Only select repositories</b> → <code>salary-data</code></li>
      <li>Permissions → Repository permissions → <b>Contents: Read and write</b></li>
      <li>Generate token → 복사해서 아래에 붙여넣기</li>
    </ol>
    <form id="setupForm" novalidate>
      <label class="field"><span>GitHub 사용자명</span><input id="sOwner" autocomplete="username" autocapitalize="off" value="${esc(owner)}"></label>
      <label class="field"><span>데이터 저장소</span><input id="sRepo" autocapitalize="off" value="salary-data"></label>
      <label class="field"><span>토큰</span><input id="sToken" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="github_pat_…">${err ? `<span class="err">${esc(err)}</span>` : ''}</label>
      <div class="row"><button class="btn pri" type="submit" id="sGo">연결</button></div>
    </form>
    <button class="link" data-act="local-only">토큰 없이 이 기기에만 저장하기</button>
  </div>`;
  $('#setupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const owner = $('#sOwner').value.trim(), repo = $('#sRepo').value.trim(), token = $('#sToken').value.trim();
    if (!owner || !repo || !token) { renderSetup('세 칸을 모두 채워 주세요.'); return; }
    $('#sGo').textContent = '확인 중…'; $('#sGo').disabled = true;
    try {
      const r = await new GitHub({ owner, repo, token }).check();
      if (!r.ok) { renderSetup(r.reason); return; }
      if (!r.private) { renderSetup('이 저장소는 공개 상태입니다. 돈 기록이 누구에게나 보이게 되므로 비공개 저장소를 지정하세요.'); return; }
      settings = { mode: 'github', owner, repo, token };
      saveSettings(settings);
      const back = loadSettings();
      if (!back || back.token !== token) { renderSetup('연결은 됐지만 이 브라우저가 저장을 막아 다음에 또 물어보게 됩니다. 개인정보 보호 브라우징을 끄고 다시 시도하세요.'); return; }
      try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {}
      start();
    } catch { renderSetup('GitHub에 연결하지 못했습니다. 네트워크를 확인하세요.'); }
  });
}

// ---------- 시트 ----------
function openSheet(s) { sheet = s; renderSheet(); }
function closeSheet() { sheet = null; $('#sheetRoot').innerHTML = ''; }
function renderSheet() {
  const root = $('#sheetRoot'); if (!root) return;
  if (!sheet) { root.innerHTML = ''; return; }
  const body = { salary: salarySheet, spend: spendSheet, item: itemSheet, paid: paidSheet }[sheet.type]();
  root.innerHTML = `<div class="scrim" data-act="scrim"><div class="sheet" role="dialog" aria-modal="true">${body}</div></div>`;
  const first = root.querySelector('input:not([type=hidden]):not([type=checkbox])');
  if (first && !sheet.noFocus) setTimeout(() => first.focus(), 50);
}

function salarySheet() {
  const cfg = store.config;
  const cur = L.currentKey(today, cfg.payday, store.months);
  const ex = sheet.key ? store.months[sheet.key] : null;
  const last = latestSalaryRec(store.months);
  const base = (ex && ex.salary) || (last && last.rec.salary) || {};
  const paidOn = (ex && ex.salary && ex.salary.paidOn) || today;
  const dd = base.deductions || {};
  const D = [['incomeTax', '소득세'], ['localTax', '지방소득세'], ['pension', '국민연금'], ['health', '건강보험'], ['care', '장기요양'], ['employment', '고용보험']];
  const key = L.nominalKeyFor(paidOn, cfg.payday);
  return `
    <h3>월급 입력</h3>
    <p class="hint" id="salKey">→ <b>${key.replace('-', '년 ')}월</b> 월급으로 기록 · 지난달 금액이 채워져 있습니다</p>
    <form id="salForm" novalidate>
      <label class="field"><span>입금일</span><input type="date" id="paidOn" value="${paidOn}" max="${L.addDays(today, 40)}"></label>
      <label class="field"><span>실수령액 (통장에 들어온 금액 그대로)</span><input id="net" class="money" inputmode="numeric" value="${fmtInput(base.net)}" data-money><span class="err" id="netErr" hidden>실수령액을 입력하세요.</span></label>
      <label class="field"><span>세전 지급액 (선택 · 연말정산 계산용)</span><input id="gross" class="money" inputmode="numeric" value="${fmtInput(base.gross)}" data-money></label>
      <details><summary>공제 내역 (선택 · 급여명세서)</summary>
        <div class="two">${D.map(([k, lb]) => `<label class="field"><span>${lb}</span><input id="d_${k}" class="money" inputmode="numeric" value="${fmtInput(dd[k])}" data-money></label>`).join('')}</div>
      </details>
      <p class="muted" style="font-size:13px;margin:0 0 12px">연금저축처럼 월급에서 미리 빠지는 항목은 고정비 탭에서 '월급에서 미리 빠짐'으로 지정해 두면 앱이 알아서 더해 계산합니다. 저장하면 현재 고정비 목록이 이 달 기록에 함께 저장됩니다.</p>
      <div class="row"><button type="button" class="btn ghost" data-act="close">취소</button><button class="btn pri" type="submit">저장</button></div>
      ${ex && ex.salary ? '<button type="button" class="link" data-act="salary-delete" style="color:var(--warn)">이 달 월급 기록 삭제</button>' : ''}
    </form>`;
}

function spendSheet() {
  const cfg = store.config;
  const key = L.currentKey(today, cfg.payday, store.months);
  const rec = store.months[key] || {};
  const sp = rec.spend || { credit: 0, debit: 0, cash: 0 };
  const mode = sheet.mode || 'quick';
  const method = sheet.method || 'credit';
  const entries = (rec.entries || []).slice().reverse();
  return `
    <h3>지출 기록</h3>
    <p class="hint">${key.replace('-', '년 ')}월 월급 기간 · 현재 합계 <span class="num">${L.won(L.spendTotal(sp))}</span>원</p>
    <div class="seg two-way" role="group" aria-label="입력 방식"><button data-act="spend-mode" data-m="quick" aria-pressed="${mode === 'quick'}">한 건 기록</button><button data-act="spend-mode" data-m="total" aria-pressed="${mode === 'total'}">카드 합계 입력</button></div>
    ${mode === 'quick' ? `
    <form id="quickForm" novalidate>
      <label class="field"><span>금액</span><input id="qAmt" class="money" inputmode="numeric" data-money><span class="err" id="qErr" hidden>금액을 입력하세요.</span></label>
      <div class="seg" role="group" aria-label="결제수단">${Object.entries(METHOD).map(([k, v]) => `<button type="button" data-act="spend-method" data-m="${k}" aria-pressed="${method === k}">${v}</button>`).join('')}</div>
      <div class="two"><label class="field"><span>메모 (선택)</span><input id="qMemo" maxlength="40"></label><label class="field"><span>날짜</span><input type="date" id="qDate" value="${today}"></label></div>
      <div class="row"><button type="button" class="btn ghost" data-act="close">닫기</button><button class="btn pri" type="submit">추가</button></div>
    </form>` : `
    <form id="totalForm" novalidate>
      <p class="muted" style="font-size:13px;margin:0 0 10px">카드사 앱에서 이번 월급 기간 사용액을 보고 그대로 넣으세요. 입력값이 합계를 덮어씁니다.</p>
      <label class="field"><span>신용카드</span><input id="tCredit" class="money" inputmode="numeric" value="${fmtInput(sp.credit)}" data-money></label>
      <label class="field"><span>체크카드</span><input id="tDebit" class="money" inputmode="numeric" value="${fmtInput(sp.debit)}" data-money></label>
      <label class="field"><span>현금·계좌이체 (현금영수증 포함)</span><input id="tCash" class="money" inputmode="numeric" value="${fmtInput(sp.cash)}" data-money></label>
      <div class="row"><button type="button" class="btn ghost" data-act="close">닫기</button><button class="btn pri" type="submit">저장</button></div>
    </form>`}
    ${entries.length ? `<h3 style="font-size:14px;margin:18px 0 4px">이번 기간 기록</h3>${entries.map((e) => `
      <div class="item" style="cursor:default;grid-template-columns:minmax(0,1fr) auto 44px"><span class="nm">${esc(e.memo || METHOD[e.method])}</span><span class="am">${L.won(e.amount)}</span>
      <button class="iconbtn" style="margin:0;width:44px;height:36px;color:var(--muted)" data-act="entry-del" data-id="${esc(e.id)}" aria-label="삭제">✕</button>
      <span class="meta">${mmdd(e.date)} · ${METHOD[e.method]}</span></div>`).join('')}` : ''}`;
}

function itemSheet() {
  const cfg = store.config;
  const it = sheet.id ? (cfg.items || []).find((x) => x.id === sheet.id) : null;
  const kind = sheet.kind || (it && it.kind) || 'fixed';
  const v = it || { name: '', amount: 0, tag: '', day: '', on: true };
  const src = sheet.source || L.sourceOf(v);
  return `
    <h3>${it ? '항목 수정' : '항목 추가'}</h3>
    <form id="itemForm" novalidate>
      <div class="seg two-way" role="group" aria-label="종류"><button type="button" data-act="item-kind" data-k="save" aria-pressed="${kind === 'save'}">저축·투자</button><button type="button" data-act="item-kind" data-k="fixed" aria-pressed="${kind === 'fixed'}">고정지출</button></div>
      <label class="field"><span>이름</span><input id="iName" maxlength="30" value="${esc(v.name)}"><span class="err" id="iErr" hidden>이름과 금액을 입력하세요.</span></label>
      <span class="field" style="margin-bottom:4px"><span>나가는 곳</span></span>
      <div class="seg" role="group" aria-label="나가는 곳">${Object.entries(SOURCE).map(([k, lb]) => `<button type="button" data-act="item-src" data-s="${k}" aria-pressed="${src === k}">${lb}</button>`).join('')}</div>
      <p class="muted" style="font-size:12.5px;margin:-6px 0 12px">'월급에서 공제'(급여명세서에서 미리 빠짐)나 '회사가 냄'으로 두면 실수령액에서 다시 빼지 않습니다. 실수령액은 통장에 들어온 금액 그대로 넣으면 돼요. 본인분과 회사 지원분이 섞여 있으면 항목을 두 개로 나눠 같은 태그를 붙이세요.</p>
      <div class="two"><label class="field"><span>월 금액 (매달 다르면 예상치)</span><input id="iAmt" class="money" inputmode="numeric" value="${fmtInput(v.amount)}" data-money></label>
      <label class="field"><span>출금일 (선택)</span><input id="iDay" class="money" inputmode="numeric" value="${v.day || ''}" maxlength="2"></label></div>
      <label class="field"><span>세제 태그 (연말정산 계산용)</span><select id="iTag">${Object.entries(TAGS).map(([k, lb]) => `<option value="${k}" ${(v.tag || '') === k ? 'selected' : ''}>${lb}</option>`).join('')}</select></label>
      <label class="check"><input type="checkbox" id="iVar" ${v.variable ? 'checked' : ''}>매달 금액이 달라요 (나갈 때 실제 금액 기록)</label>
      <label class="check"><input type="checkbox" id="iOn" ${v.on !== false ? 'checked' : ''}>계산에 포함 (끄면 목록엔 남고 계산에서 빠짐)</label>
      <div class="row" style="margin-top:8px"><button type="button" class="btn ghost" data-act="close">취소</button><button class="btn pri" type="submit">저장</button></div>
      ${it ? '<button type="button" class="link" data-act="item-delete" style="color:var(--warn)">이 항목 삭제</button>' : ''}
    </form>`;
}

function paidSheet() {
  const cfg = store.config;
  const key = L.currentKey(today, cfg.payday, store.months);
  const rec = store.months[key];
  const it = L.itemsOf(rec, cfg).find((x) => x.id === sheet.id) || (cfg.items || []).find((x) => x.id === sheet.id);
  if (!it) return '<p>항목을 찾을 수 없습니다.</p><div class="row"><button class="btn ghost" data-act="close">닫기</button></div>';
  const cur = L.itemAmount({ ...it, variable: true }, rec, key, store.months);
  return `
    <h3>${esc(it.name)} 실제 금액</h3>
    <p class="hint">${key.replace('-', '년 ')}월 월급 기간 · ${cur.state === 'paid' ? '기록된 금액을 고칩니다' : `지금은 예상 ${L.won(cur.amount)}원으로 계산 중`}</p>
    <form id="paidForm" novalidate>
      <label class="field"><span>이번에 나간 금액</span><input id="pAmt" class="money" inputmode="numeric" value="${fmtInput(cur.amount)}" data-money><span class="err" id="pErr" hidden>금액을 입력하세요.</span></label>
      <div class="row"><button type="button" class="btn ghost" data-act="close">취소</button><button class="btn pri" type="submit">저장</button></div>
      ${cur.state === 'paid' ? '<button type="button" class="link" data-act="paid-clear">기록 취소 (예상 금액으로 되돌리기)</button>' : ''}
    </form>`;
}

// ---------- 저장 동작 ----------
function saveSalary() {
  const cfg = store.config;
  const paidOn = $('#paidOn').value || today;
  const net = parseMoney($('#net').value);
  if (!net) { $('#netErr').hidden = false; $('#net').focus(); return; }
  const key = L.nominalKeyFor(paidOn, cfg.payday);
  const deductions = {};
  for (const k of ['incomeTax', 'localTax', 'pension', 'health', 'care', 'employment']) { const v = parseMoney($('#d_' + k).value); if (v) deductions[k] = v; }
  const rec = clone(store.months[key] || {});
  // 다른 달로 옮겨 저장하는 경우 원래 달의 월급 기록은 지움
  if (sheet.key && sheet.key !== key && store.months[sheet.key]) {
    const old = clone(store.months[sheet.key]); delete old.salary; store.saveMonth(sheet.key, old);
  }
  rec.salary = { paidOn, net, gross: parseMoney($('#gross').value) || null, deductions: Object.keys(deductions).length ? deductions : null };
  rec.items = clone(cfg.items || []);
  rec.spend = rec.spend || { credit: 0, debit: 0, cash: 0 };
  rec.entries = rec.entries || [];
  store.saveMonth(key, rec);
  closeSheet();
  toast(`${key.replace('-', '년 ')}월 월급 저장됨`);
}

function withUndo(key, label, mutate) {
  const before = store.months[key] ? clone(store.months[key]) : null;
  const rec = clone(store.months[key] || { spend: { credit: 0, debit: 0, cash: 0 }, entries: [] });
  rec.spend = rec.spend || { credit: 0, debit: 0, cash: 0 };
  rec.entries = rec.entries || [];
  mutate(rec);
  store.saveMonth(key, rec);
  toast(label, before ? () => store.saveMonth(key, before) : null);
}

function onSubmit(e) {
  const f = e.target;
  if (!(f instanceof HTMLFormElement) || f.id === 'setupForm') return;
  e.preventDefault();
  const cfg = store.config;
  if (f.id === 'salForm') saveSalary();
  else if (f.id === 'quickForm') {
    const amt = parseMoney($('#qAmt').value);
    if (!amt) { $('#qErr').hidden = false; $('#qAmt').focus(); return; }
    const key = L.currentKey(today, cfg.payday, store.months);
    const method = sheet.method || 'credit';
    withUndo(key, `${METHOD[method]} ${L.won(amt)}원 기록`, (rec) => {
      rec.spend[method] = (Number(rec.spend[method]) || 0) + amt;
      rec.entries.push({ id: uid(), date: $('#qDate').value || today, amount: amt, method, memo: $('#qMemo').value.trim() });
    });
    sheet.noFocus = false; renderSheet();
  } else if (f.id === 'totalForm') {
    const key = L.currentKey(today, cfg.payday, store.months);
    withUndo(key, '카드 합계 저장됨', (rec) => {
      rec.spend = { credit: parseMoney($('#tCredit').value), debit: parseMoney($('#tDebit').value), cash: parseMoney($('#tCash').value) };
    });
    closeSheet();
  } else if (f.id === 'paidForm') {
    if (!$('#pAmt').value.trim()) { $('#pErr').hidden = false; $('#pAmt').focus(); return; }
    const amt = parseMoney($('#pAmt').value);
    const key = L.currentKey(today, cfg.payday, store.months);
    const id = sheet.id;
    withUndo(key, `실제 금액 ${L.won(amt)}원 기록`, (rec) => { rec.paid = rec.paid || {}; rec.paid[id] = amt; });
    closeSheet();
  } else if (f.id === 'itemForm') {
    const name = $('#iName').value.trim(), amount = parseMoney($('#iAmt').value);
    if (!name || !amount) { $('#iErr').hidden = false; return; }
    const day = Math.min(Math.max(parseMoney($('#iDay').value), 0), 31) || null;
    const next = clone(cfg);
    next.items = next.items || [];
    const kind = sheet.kind || ((next.items.find((x) => x.id === sheet.id) || {}).kind) || 'fixed';
    const source = sheet.source || L.sourceOf(next.items.find((x) => x.id === sheet.id));
    const obj = { id: sheet.id || uid(), kind, name, amount, day, tag: $('#iTag').value || '', on: $('#iOn').checked, variable: $('#iVar').checked, source };
    const idx = next.items.findIndex((x) => x.id === obj.id);
    if (idx >= 0) next.items[idx] = obj; else next.items.push(obj);
    store.saveConfig(next);
    closeSheet();
  }
}

function onClick(e) {
  const t = e.target.closest('[data-act]');
  if (!t) return;
  const act = t.dataset.act;
  const cfg = store && store.config;
  switch (act) {
    case 'go': go(t.dataset.v); break;
    case 'scrim': if (e.target === t) closeSheet(); break;
    case 'close': closeSheet(); break;
    case 'sheet-salary': {
      const key = L.currentKey(today, cfg.payday, store.months);
      openSheet({ type: 'salary', key: store.months[key] && store.months[key].salary ? key : null });
      break;
    }
    case 'sheet-spend': openSheet({ type: 'spend', mode: 'quick', method: 'credit' }); break;
    case 'sheet-item': openSheet({ type: 'item', id: t.dataset.id || null, kind: t.dataset.kind || null }); break;
    case 'sheet-paid': openSheet({ type: 'paid', id: t.dataset.id }); break;
    case 'paid-clear': {
      const key = L.currentKey(today, cfg.payday, store.months);
      const id = sheet.id;
      withUndo(key, '기록 취소됨', (rec) => { if (rec.paid) delete rec.paid[id]; });
      closeSheet();
      break;
    }
    case 'spend-mode': sheet.mode = t.dataset.m; renderSheet(); break;
    case 'spend-method': {
      sheet.method = t.dataset.m;
      t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
      break;
    }
    case 'item-src': {
      sheet.source = t.dataset.s;
      t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
      break;
    }
    case 'item-kind': {
      sheet.kind = t.dataset.k;
      t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
      break;
    }
    case 'item-delete': {
      const next = clone(cfg); const removed = next.items.find((x) => x.id === sheet.id);
      next.items = next.items.filter((x) => x.id !== sheet.id);
      const before = clone(cfg);
      store.saveConfig(next); closeSheet();
      toast(`${removed ? removed.name : '항목'} 삭제됨`, () => store.saveConfig(before));
      break;
    }
    case 'salary-delete': {
      const key = sheet.key;
      withUndo(key, '월급 기록 삭제됨', (rec) => { delete rec.salary; delete rec.items; });
      closeSheet();
      break;
    }
    case 'entry-del': {
      const key = L.currentKey(today, cfg.payday, store.months);
      withUndo(key, '기록 삭제됨', (rec) => {
        const en = rec.entries.find((x) => x.id === t.dataset.id);
        if (!en) return;
        rec.spend[en.method] = Math.max((Number(rec.spend[en.method]) || 0) - en.amount, 0);
        rec.entries = rec.entries.filter((x) => x.id !== en.id);
      });
      sheet.noFocus = true; renderSheet();
      break;
    }
    case 'an-prev': case 'an-next': {
      const keys = Object.keys(store.months).filter((k) => store.months[k] && store.months[k].salary).sort();
      const i = keys.indexOf(anKey) + (act === 'an-prev' ? -1 : 1);
      if (keys[i]) { anKey = keys[i]; renderMain(); }
      break;
    }
    case 'an-year': anYearOffset = Number(t.dataset.o); renderMain(); break;
    case 'report': openReport = t.dataset.n; renderMain(); break;
    case 'sync': store.pull(); break;
    case 'disconnect': {
      if (settings.mode === 'github' && !t.dataset.confirm) { t.dataset.confirm = '1'; t.textContent = '한 번 더 누르면 해제 (토큰·캐시 삭제)'; return; }
      clearAll(); settings = null; store = null; renderSetup();
      break;
    }
    case 'local-only': settings = { mode: 'local' }; saveSettings(settings); try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch {} start(); break;
    case 'export': {
      const blob = new Blob([store.exportJSON()], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `salary-backup-${today}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      break;
    }
  }
}

function onInput(e) {
  const t = e.target;
  if (t.matches('[data-money],[data-carry]') || t.matches('[data-goal]:not([type=checkbox])') && ['current', 'target', 'monthly'].includes(t.dataset.goal) || t.id === 'annualGross') {
    const raw = parseMoney(t.value);
    t.value = raw ? raw.toLocaleString('ko-KR') : '';
  }
  if (t.id === 'paidOn' && store) {
    const key = L.nominalKeyFor(t.value || today, store.config.payday);
    const el = $('#salKey'); if (el) el.innerHTML = `→ <b>${key.replace('-', '년 ')}월</b> 월급으로 기록`;
  }
  if (t.id === 'net') { const er = $('#netErr'); if (er) er.hidden = true; }
  if (t.id === 'qAmt') { const er = $('#qErr'); if (er) er.hidden = true; }
  if (t.id === 'pAmt') { const er = $('#pErr'); if (er) er.hidden = true; }
  if (t.dataset.goal) {
    const g = readGoalForm();
    const { P } = goalParams({ ...store.config, goal: g });
    const out = $('#goalOut'); if (out) { out.innerHTML = goalOut(g, P); drawCharts(); }
  }
}

function readGoalForm() {
  const g = Object.assign({}, store.config.goal || {});
  const num = (id) => { const el = $('#' + id); return el ? Number(String(el.value).replace(/[^\d.\-]/g, '')) || 0 : 0; };
  g.current = parseMoney($('#current').value);
  g.target = parseMoney($('#target').value);
  const m = $('#monthly').value.trim();
  g.monthly = m ? parseMoney(m) : null;
  g.rate = num('rate'); g.tax = num('tax'); g.inflation = num('inflation');
  g.excludeLocked = $('[data-goal="excludeLocked"]').checked;
  return g;
}

function onChange(e) {
  const t = e.target;
  if (t.dataset.goal) {
    const next = clone(store.config); next.goal = readGoalForm(); store.saveConfig(next);
  } else if (t.dataset.set) {
    const next = clone(store.config); next.profile = next.profile || {};
    const k = t.dataset.set;
    if (k === 'payday') { const v = Math.min(Math.max(parseMoney(t.value), 1), 31); next.payday = v; t.value = v; }
    else if (k === 'annualGross') next.profile.annualGross = parseMoney(t.value);
    else if (k === 'children') next.profile.children = Number(t.value);
    else if (k === 'housingEligible') next.profile.housingEligible = t.value === 'yes' ? true : t.value === 'no' ? false : null;
    store.saveConfig(next);
  } else if (t.dataset.carry) {
    const next = clone(store.config);
    const y = String(L.parseYmd(today).y);
    next.carry = next.carry || {};
    next.carry[y] = next.carry[y] || {};
    next.carry[y][t.dataset.carry] = parseMoney(t.value);
    store.saveConfig(next);
  } else if (t.dataset.act === 'import' && t.files && t.files[0]) {
    t.files[0].text().then((txt) => { try { store.importJSON(txt); toast('불러오기 완료'); } catch (err) { toast(err.message); } });
  }
}

function toast(msg, undo) {
  const root = $('#toastRoot'); if (!root) return;
  clearTimeout(toastTimer);
  root.innerHTML = `<div class="toast"><span>${esc(msg)}</span>${undo ? '<button id="undoBtn">되돌리기</button>' : ''}</div>`;
  if (undo) $('#undoBtn').onclick = () => { undo(); root.innerHTML = ''; };
  toastTimer = setTimeout(() => { root.innerHTML = ''; }, undo ? 6000 : 2500);
}

document.addEventListener('click', onClick);
document.addEventListener('submit', onSubmit);
document.addEventListener('input', onInput);
document.addEventListener('change', onChange);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet) closeSheet(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
start();
