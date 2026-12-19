// 순수 계산 모듈: DOM·네트워크 없음. 브라우저와 Node 테스트가 같은 파일을 씀.
// 금액 단위는 모두 원(정수), 날짜는 'YYYY-MM-DD' 문자열(로컬 날짜, 시간대 없음).

// ---------- 날짜 ----------
export function pad2(n) { return String(n).padStart(2, '0'); }
export function ymd(y, m, d) { return `${y}-${pad2(m)}-${pad2(d)}`; }
export function parseYmd(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
// 날짜 문자열 → 1970-01-01 기준 일수 (UTC로 계산하므로 시간대 영향 없음)
export function dayNum(s) {
  const { y, m, d } = parseYmd(s);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}
export function fromDayNum(n) {
  const dt = new Date(n * 86400000);
  return ymd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}
export function addDays(s, k) { return fromDayNum(dayNum(s) + k); }
export function todayLocal(now = new Date()) {
  return ymd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}
export function keyOf(y, m) { return `${y}-${pad2(m)}`; }
export function parseKey(k) { const [y, m] = k.split('-').map(Number); return { y, m }; }
export function shiftKey(k, delta) {
  const { y, m } = parseKey(k);
  const idx = y * 12 + (m - 1) + delta;
  return keyOf(Math.floor(idx / 12), (idx % 12) + 1);
}

// 월급일 P가 그 달에 없으면(예: 31일, 2월) 말일로 당김
export function paydayDate(y, m, payday) {
  return ymd(y, m, Math.min(payday, daysInMonth(y, m)));
}
export function paydayOfKey(key, payday) {
  const { y, m } = parseKey(key);
  return paydayDate(y, m, payday);
}

// 실제 입금일 → 어느 달 월급인지: 명목 월급일이 가장 가까운 달 (주말·공휴일 조기 지급 대응)
export function nominalKeyFor(paidOn, payday) {
  const { y, m } = parseYmd(paidOn);
  const base = keyOf(y, m);
  let best = null;
  for (const delta of [-1, 0, 1]) {
    const k = shiftKey(base, delta);
    const diff = Math.abs(dayNum(paydayOfKey(k, payday)) - dayNum(paidOn));
    if (best === null || diff < best.diff) best = { k, diff };
  }
  return best.k;
}

// 오늘이 속한 명목 기간의 키
export function keyContaining(today, payday) {
  const { y, m } = parseYmd(today);
  const k = keyOf(y, m);
  return dayNum(today) >= dayNum(paydayOfKey(k, payday)) ? k : shiftKey(k, -1);
}

// 현재 기간: 다음 달 월급이 이미 (일찍) 입력됐으면 그 기간으로 넘어감
export function currentKey(today, payday, months) {
  const a = keyContaining(today, payday);
  const b = shiftKey(a, 1);
  const rb = months[b];
  if (rb && rb.salary && rb.salary.paidOn && dayNum(rb.salary.paidOn) <= dayNum(today)) return b;
  return a;
}

// 기간 경계: 시작 = 실제 입금일(있으면) 아니면 명목 월급일, 끝 = 다음 명목 월급일 전날
export function periodBounds(key, payday, rec) {
  const nominalStart = paydayOfKey(key, payday);
  const start = rec && rec.salary && rec.salary.paidOn ? rec.salary.paidOn : nominalStart;
  const nextPay = paydayOfKey(shiftKey(key, 1), payday);
  const end = addDays(nextPay, -1);
  return { start, end, nextPay, days: dayNum(end) - dayNum(start) + 1 };
}

// ---------- 금액 ----------
export const sum = (arr) => arr.reduce((s, v) => s + (Number(v) || 0), 0);
export function itemsOf(rec, config) {
  // 월급 입력 시점의 항목 스냅샷이 있으면 그걸 씀 (나중에 설정을 바꿔도 과거 기록은 그대로)
  const cfgItems = (config && config.items) || [];
  if (!(rec && Array.isArray(rec.items))) return cfgItems;
  // 단, '매달 금액이 다름' 표시는 나중에 켜도 그 달에 바로 적용
  const varIds = new Set(cfgItems.filter((i) => i.variable).map((i) => i.id));
  return rec.items.map((i) => (varIds.has(i.id) && !i.variable ? { ...i, variable: true } : i));
}
export function activeItems(items, kind) {
  return items.filter((it) => it.kind === kind && it.on !== false);
}

// 매달 금액이 다른 항목: 직전 기간들 중 가장 최근 실제 기록값
export function lastActual(itemId, months, beforeKey) {
  const keys = Object.keys(months || {}).filter((k) => k < beforeKey).sort().reverse();
  for (const k of keys) {
    const p = months[k] && months[k].paid;
    if (p && p[itemId] != null) return Number(p[itemId]) || 0;
  }
  return null;
}
// 항목의 이번 기간 금액: 실제 기록 > (변동 항목) 지난 실제값 > 설정한 예상 금액
export function itemAmount(it, rec, key, months) {
  const p = rec && rec.paid && rec.paid[it.id];
  if (p != null) return { amount: Number(p) || 0, state: 'paid' };
  if (it.variable) {
    const la = months ? lastActual(it.id, months, key) : null;
    return { amount: la != null ? la : Number(it.amount) || 0, state: 'estimate' };
  }
  return { amount: Number(it.amount) || 0, state: 'fixed' };
}
export function spendTotal(spend) {
  if (!spend) return 0;
  return (Number(spend.credit) || 0) + (Number(spend.debit) || 0) + (Number(spend.cash) || 0);
}

// 한 기간의 현금 수지. ΔB = Q_in − (Q_save + Q_fixed + Q_var)
// 항목이 나가는 곳: account = 통장에서 나감(기본), payroll = 월급에서 미리 빠짐(급여공제), company = 회사가 냄
export const sourceOf = (it) => (it && (it.source === 'payroll' || it.source === 'company') ? it.source : 'account');

export function periodSummary(key, rec, config, today, months = null) {
  const items = itemsOf(rec, config);
  const net = rec && rec.salary ? Number(rec.salary.net) || 0 : 0;   // 통장에 실제 들어온 금액
  const amt = (it) => itemAmount(it, rec, key, months).amount;
  const saves = activeItems(items, 'save'), fixeds = activeItems(items, 'fixed');
  const fromAcc = (it) => sourceOf(it) === 'account';
  const save = sum(saves.map(amt));                                 // 저축 전체 (급여공제·회사지원 포함)
  const fixed = sum(fixeds.map(amt));
  const saveAcc = sum(saves.filter(fromAcc).map(amt));              // 통장에서 나가는 저축
  const fixedAcc = sum(fixeds.filter(fromAcc).map(amt));
  const pre = (save - saveAcc) + (fixed - fixedAcc);                // 통장에 들어오기 전에 이미 빠진 금액
  const inTotal = net + pre;                                        // Q_in = 실수령 + 미리 빠진 금액
  // 매달 금액이 다른 항목의 기록 상태
  const variable = items.filter((it) => it.on !== false && it.variable).map((it) => ({ ...it, ...itemAmount(it, rec, key, months) }));
  const budget = net - saveAcc - fixedAcc;         // 생활비 예산 (통장 기준)
  const spent = spendTotal(rec && rec.spend);      // 변동지출
  const remain = budget - spent;                   // 남은 돈 ΔB = Q_in − (저축 + 고정 + 변동)
  const b = periodBounds(key, config.payday, rec);
  const t = dayNum(today);
  const s = dayNum(b.start), e = dayNum(b.end);
  let daysLeft, elapsed;
  if (t < s) { daysLeft = b.days; elapsed = 0; }
  else if (t > e) { daysLeft = 0; elapsed = 1; }
  else { daysLeft = e - t + 1; elapsed = (t - s + 1) / b.days; }
  const daily = daysLeft > 0 ? Math.floor(Math.max(remain, 0) / daysLeft) : 0;
  const burn = budget > 0 ? spent / budget : (spent > 0 ? Infinity : 0);
  return {
    key, net, pre, inTotal, save, fixed, saveAcc, fixedAcc, budget, spent, remain, daily, daysLeft, elapsed, burn,
    pace: burn - elapsed,                                              // +면 시간보다 돈이 빨리 줄어드는 중
    saveRatePlan: inTotal > 0 ? save / inTotal : 0,                    // 계획 저축률
    saveRateActual: inTotal > 0 ? (save + remain) / inTotal : 0,       // 실제 저축률 (남은 돈 포함)
    fixedRatio: inTotal > 0 ? fixed / inTotal : 0,
    hasSalary: !!(rec && rec.salary),
    variable,
    pending: variable.filter((v) => v.state !== 'paid'),
    ...b,
  };
}

// ---------- 연간 누적 (세제용) ----------
// 기간 지출을 달력 연도별로 일수 비례 배분 (기간 내 균등 지출 가정)
export function yearShare(start, end, year) {
  const s = dayNum(start), e = dayNum(end);
  const ys = dayNum(ymd(year, 1, 1)), ye = dayNum(ymd(year, 12, 31));
  const lo = Math.max(s, ys), hi = Math.min(e, ye);
  if (hi < lo) return 0;
  return (hi - lo + 1) / (e - s + 1);
}

export function yearToDate(year, months, config) {
  const tags = {};
  let credit = 0, debit = 0, gross = 0, grossMonths = 0, net = 0;
  for (const [key, rec] of Object.entries(months)) {
    if (!rec || !rec.salary || !rec.salary.paidOn) continue;
    const paidYear = parseYmd(rec.salary.paidOn).y;
    // 저축·급여는 입금일 기준 연도로 귀속
    if (paidYear === year) {
      for (const it of activeItems(itemsOf(rec, config), 'save').concat(activeItems(itemsOf(rec, config), 'fixed'))) {
        if (it.tag) tags[it.tag] = (tags[it.tag] || 0) + itemAmount(it, rec, key, months).amount;
      }
      if (rec.salary.gross) { gross += Number(rec.salary.gross) || 0; grossMonths++; }
      net += Number(rec.salary.net) || 0;
    }
    // 카드 사용은 기간 일수 비례로 연도 배분
    const b = periodBounds(key, config.payday, rec);
    const share = yearShare(b.start, b.end, year);
    if (share > 0 && rec.spend) {
      credit += (Number(rec.spend.credit) || 0) * share;
      debit += ((Number(rec.spend.debit) || 0) + (Number(rec.spend.cash) || 0)) * share;
    }
  }
  return { tags, credit: Math.round(credit), debit: Math.round(debit), gross, grossMonths, net };
}

// 앱을 쓰기 전 같은 해에 이미 납입·사용한 금액을 더함 (연중에 시작한 경우 보정)
export const CARRY_KEYS = ['pension', 'irp', 'housing', 'credit', 'debit'];
export function withCarry(ytd, carry) {
  const c = carry || {};
  const tags = { ...ytd.tags };
  for (const k of ['pension', 'irp', 'housing']) if (Number(c[k])) tags[k] = (tags[k] || 0) + Number(c[k]);
  return { ...ytd, tags, credit: ytd.credit + (Number(c.credit) || 0), debit: ytd.debit + (Number(c.debit) || 0) };
}

// 총급여 추정: 설정값 우선, 없으면 입력된 세전 급여의 월평균 × 12
export function annualGrossEstimate(config, ytd) {
  const set = Number(config.profile && config.profile.annualGross) || 0;
  if (set > 0) return { value: set, estimated: false };
  if (ytd.grossMonths > 0) return { value: Math.round(ytd.gross / ytd.grossMonths * 12), estimated: true };
  return { value: 0, estimated: true };
}

// ---------- 세제 규칙 (2026년 귀속, 국세청·언론 자료로 확인) ----------
export const RULES_2026 = {
  year: 2026,
  pension: { solo: 6_000_000, total: 9_000_000, grossCut: 55_000_000, rateLow: 0.165, rateHigh: 0.132 },
  housing: { cap: 3_000_000, rate: 0.40, grossMax: 70_000_000 },
  card: {
    threshold: 0.25, credit: 0.15, debit: 0.30, grossCut: 70_000_000,
    limitLow: [3_000_000, 3_500_000, 4_000_000],   // 총급여 7천만 이하: 자녀 0/1/2명+
    limitHigh: [2_500_000, 2_750_000, 3_000_000],  // 7천만 초과
  },
};

// 연금저축·IRP 세액공제
export function pensionCredit(pen, irp, gross, R = RULES_2026) {
  const p = R.pension;
  const penElig = Math.min(pen, p.solo);
  const elig = Math.min(penElig + irp, p.total);
  const rate = gross > 0 && gross <= p.grossCut ? p.rateLow : p.rateHigh;
  return {
    eligible: elig,
    rate,
    credit: Math.round(elig * rate),
    roomSolo: Math.max(p.solo - penElig, 0),   // 연금저축으로 더 넣어도 인정되는 금액
    roomTotal: Math.max(p.total - elig, 0),    // IRP 포함 남은 한도
    fill: elig / p.total,
  };
}

// 주택청약종합저축 소득공제 (무주택 세대주·총급여 요건은 사용자 확인값)
export function housingDeduction(paid, gross, eligibleFlag, R = RULES_2026) {
  const h = R.housing;
  const ok = eligibleFlag !== false && (gross === 0 || gross <= h.grossMax);
  const elig = ok ? Math.min(paid, h.cap) : 0;
  return { ok, eligible: elig, deduction: Math.round(elig * h.rate), room: ok ? Math.max(h.cap - paid, 0) : 0, fill: elig / h.cap };
}

// 신용카드 등 소득공제 (기본 한도까지, 전통시장·대중교통 추가공제 제외)
// 25% 문턱은 신용카드 사용액부터 먼저 채운 것으로 계산됨
export function cardDeduction(credit, debit, gross, children = 0, R = RULES_2026) {
  const c = R.card;
  const T = gross * c.threshold;
  let raw;
  if (credit >= T) raw = (credit - T) * c.credit + debit * c.debit;
  else raw = Math.max(debit - (T - credit), 0) * c.debit;
  const idx = Math.min(Math.max(children, 0), 2);
  const limit = gross <= c.grossCut ? c.limitLow[idx] : c.limitHigh[idx];
  const used = credit + debit;
  return {
    threshold: Math.round(T),
    toThreshold: Math.max(Math.round(T - used), 0),   // 문턱까지 남은 사용액
    passed: used >= T,
    deduction: Math.round(Math.min(raw, limit)),
    limit,
    capped: raw >= limit,
  };
}

// ---------- 목표 시뮬레이터 ----------
// 세후 실질 연수익률 (정확한 피셔식): (1 + i(1−τ)) / (1 + π) − 1
export function realAnnual(ratePct, taxPct, inflPct) {
  const i = ratePct / 100, tau = taxPct / 100, pi = inflPct / 100;
  return (1 + i * (1 - tau)) / (1 + pi) - 1;
}
export function monthlyRate(annual) { return Math.pow(1 + annual, 1 / 12) - 1; }

// A_n = A0(1+r)^n + P[((1+r)^n − 1)/r]  → n = ln((G·r + P)/(A0·r + P)) / ln(1+r)
// 100년(1200개월)을 넘으면 사실상 도달 불가로 봄
export const HORIZON = 1200;
export function monthsToGoal(A0, P, G, r) {
  if (A0 >= G) return 0;
  let n;
  if (Math.abs(r) < 1e-12) n = P > 0 ? Math.ceil((G - A0) / P - 1e-9) : Infinity;
  else {
    const num = G * r + P, den = A0 * r + P;
    if (den <= 0 || num / den <= 0) return Infinity;
    n = Math.ceil(Math.log(num / den) / Math.log(1 + r) - 1e-9);
  }
  return isFinite(n) && n >= 0 && n <= HORIZON ? n : Infinity;
}
export function balanceAt(A0, P, r, n) {
  if (Math.abs(r) < 1e-12) return A0 + P * n;
  const g = Math.pow(1 + r, n);
  return A0 * g + P * (g - 1) / r;
}

// ---------- 표시 ----------
export function won(n) {
  if (!isFinite(n)) return '—';
  return Math.round(n).toLocaleString('ko-KR');
}
export function man(n) {
  if (!isFinite(n)) return '—';
  const v = n / 10000;
  return (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString('ko-KR') + '만';
}
export function pct(x, digits = 0) {
  if (!isFinite(x)) return '—';
  return (x * 100).toFixed(digits) + '%';
}

// ---------- GitHub 저장용 UTF-8 base64 ----------
export function b64encodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
export function b64decodeUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

// ---------- 간단한 마크다운 → 안전한 HTML (리포트 표시용) ----------
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function miniMarkdown(md) {
  const lines = String(md).split(/\r?\n/);
  const out = [];
  let inList = false;
  const inline = (t) => escapeHtml(t)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  for (const raw of lines) {
    const line = raw.trimEnd();
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) { if (!inList) { out.push('<ul>'); inList = true; } out.push(`<li>${inline(li[1])}</li>`); continue; }
    if (inList) { out.push('</ul>'); inList = false; }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { const lv = h[1].length + 1; out.push(`<h${lv}>${inline(h[2])}</h${lv}>`); continue; }
    if (line.trim() === '') continue;
    out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}
