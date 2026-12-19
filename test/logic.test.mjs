import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../site/js/logic.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

test('월급일이 그 달에 없으면 말일로 당김', () => {
  assert.equal(L.paydayDate(2027, 2, 31), '2027-02-28');
  assert.equal(L.paydayDate(2028, 2, 31), '2028-02-29');
  assert.equal(L.paydayDate(2026, 4, 31), '2026-04-30');
  assert.equal(L.paydayDate(2026, 12, 25), '2026-12-25');
});

test('조기 지급된 월급도 올바른 달로 귀속', () => {
  assert.equal(L.nominalKeyFor('2026-12-23', 25), '2026-12'); // 주말이라 이틀 당겨짐
  assert.equal(L.nominalKeyFor('2026-12-25', 25), '2026-12');
  assert.equal(L.nominalKeyFor('2026-12-30', 1), '2027-01');  // 1일 월급이 전달 말에 들어옴
  assert.equal(L.nominalKeyFor('2027-02-26', 31), '2027-02'); // 2월 말일(28) 이틀 전
  assert.equal(L.nominalKeyFor('2026-01-09', 10), '2026-01');
});

test('오늘이 속한 기간 / 조기 입력 시 다음 기간으로 전환', () => {
  assert.equal(L.keyContaining('2026-12-19', 25), '2026-11');
  assert.equal(L.keyContaining('2026-12-25', 25), '2026-12');
  assert.equal(L.keyContaining('2026-12-01', 1), '2026-12');
  assert.equal(L.keyContaining('2027-01-03', 25), '2026-12');
  const months = { '2026-12': { salary: { paidOn: '2026-12-23', net: 1 } } };
  assert.equal(L.currentKey('2026-12-23', 25, months), '2026-12');
  assert.equal(L.currentKey('2026-12-22', 25, months), '2026-11');
  assert.equal(L.currentKey('2026-12-23', 25, {}), '2026-11');
});

test('기간 경계와 일수', () => {
  const b = L.periodBounds('2026-12', 25, { salary: { paidOn: '2026-12-23' } });
  assert.equal(b.start, '2026-12-23');
  assert.equal(b.end, '2027-01-24');
  assert.equal(b.days, 33);
  const b2 = L.periodBounds('2027-01', 31, null);
  assert.equal(b2.start, '2027-01-31');
  assert.equal(b2.end, '2027-02-27');
  assert.equal(b2.days, 28);
});

const config = {
  payday: 25,
  items: [
    { id: 's1', kind: 'save', name: '연금저축', amount: 500000, tag: 'pension', on: true },
    { id: 's2', kind: 'save', name: '청약', amount: 20000, tag: 'housing', on: true },
    { id: 's3', kind: 'save', name: '적금', amount: 1100000, on: true },
    { id: 'f1', kind: 'fixed', name: '보험', amount: 160000, on: true },
    { id: 'f2', kind: 'fixed', name: '관리비', amount: 830000, on: true },
    { id: 'f3', kind: 'fixed', name: '꺼둔 항목', amount: 999999, on: false },
  ],
};

test('현금 수지: ΔB = Q_in − (저축 + 고정 + 변동)', () => {
  const rec = { salary: { paidOn: '2026-12-25', net: 3500000 }, spend: { credit: 300000, debit: 200000, cash: 20000 } };
  const s = L.periodSummary('2026-12', rec, config, '2026-12-28');
  assert.equal(s.save, 1620000);
  assert.equal(s.fixed, 990000);
  assert.equal(s.budget, 890000);
  assert.equal(s.spent, 520000);
  assert.equal(s.remain, 370000);
  assert.equal(s.net - s.save - s.fixed - s.spent, s.remain); // 보존식
  assert.equal(s.days, 31);              // 12/25 ~ 1/24
  assert.equal(s.daysLeft, 28);          // 12/28 ~ 1/24 (오늘 포함)
  assert.equal(s.daily, Math.floor(370000 / 28));
  near(s.elapsed, 4 / 31);
  near(s.burn, 520000 / 890000);
  near(s.saveRateActual, (1620000 + 370000) / 3500000);
  near(s.fixedRatio, 990000 / 3500000);
});

test('기간 밖의 날짜: 시작 전/종료 후', () => {
  const rec = { salary: { paidOn: '2026-12-25', net: 3500000 } };
  const after = L.periodSummary('2026-12', rec, config, '2027-02-01');
  assert.equal(after.daysLeft, 0);
  assert.equal(after.daily, 0);
  assert.equal(after.elapsed, 1);
  const before = L.periodSummary('2026-12', rec, config, '2026-12-20');
  assert.equal(before.daysLeft, 31);
  assert.equal(before.elapsed, 0);
});

test('항목 스냅샷: 설정이 바뀌어도 과거 기간은 그대로', () => {
  const snap = [{ kind: 'save', amount: 100, on: true }];
  const rec = { salary: { paidOn: '2026-11-25', net: 1000 }, items: snap };
  const s = L.periodSummary('2026-11', rec, config, '2026-11-30');
  assert.equal(s.save, 100);
  assert.equal(s.fixed, 0);
});

test('월급에서 미리 빠진 항목·회사 부담: 실수령액 그대로 입력해도 수지가 맞음', () => {
  const cfg = {
    payday: 21,
    items: [
      { id: 'p1', kind: 'save', name: '연금저축 본인분', amount: 500000, tag: 'pension', source: 'payroll', on: true },
      { id: 'p2', kind: 'save', name: '연금저축 회사지원', amount: 200000, tag: 'pension', source: 'company', on: true },
      { id: 's', kind: 'save', name: '적금', amount: 300000, on: true },
      { id: 'f', kind: 'fixed', name: '통신비', amount: 100000, on: true },
      { id: 'c', kind: 'fixed', name: '대출이자 회사지원', amount: 200000, source: 'company', on: true },
    ],
  };
  const rec = { salary: { paidOn: '2026-12-21', net: 3000000 }, spend: { credit: 600000, debit: 0, cash: 0 } };
  const s = L.periodSummary('2026-12', rec, cfg, '2026-12-25');
  assert.equal(s.pre, 900000);                       // 500,000 + 200,000 + 200,000
  assert.equal(s.inTotal, 3900000);
  assert.equal(s.save, 1000000);
  assert.equal(s.fixed, 300000);
  assert.equal(s.budget, 3000000 - 300000 - 100000);  // 통장에서 나가는 것만 뺌
  assert.equal(s.remain, 2000000);
  // 보존식은 전체 기준으로도 성립
  assert.equal(s.inTotal - (s.save + s.fixed + s.spent), s.remain);
  near(s.saveRateActual, (1000000 + 2000000) / 3900000);
  near(s.fixedRatio, 300000 / 3900000);
  // 연금 공제 누적에는 본인분 + 회사지원 모두 포함
  assert.equal(L.yearToDate(2026, { '2026-12': rec }, cfg).tags.pension, 700000);
  assert.equal(L.sourceOf({}), 'account');
});

test('매달 금액이 다른 고정비: 예상 → 실제 기록', () => {
  const cfg = {
    payday: 21,
    items: [
      { id: 'm', kind: 'fixed', name: '관리비', amount: 150000, variable: true, on: true },
      { id: 't', kind: 'fixed', name: '통신비', amount: 100000, on: true },
    ],
  };
  const months = {
    '2026-10': { salary: { paidOn: '2026-10-21', net: 3000000 }, paid: { m: 132000 } },
    '2026-11': { salary: { paidOn: '2026-11-21', net: 3000000 } },
  };
  // 11월: 기록 전 → 지난달 실제값 132,000을 예상으로 사용
  let s = L.periodSummary('2026-11', months['2026-11'], cfg, '2026-12-01', months);
  assert.equal(s.fixed, 132000 + 100000);
  assert.equal(s.pending.length, 1);
  assert.equal(s.pending[0].state, 'estimate');
  // 지난 기록이 없으면 설정한 예상 금액
  s = L.periodSummary('2026-11', months['2026-11'], cfg, '2026-12-01', {});
  assert.equal(s.fixed, 150000 + 100000);
  // 실제 기록 후
  const rec = { ...months['2026-11'], paid: { m: 171500 } };
  s = L.periodSummary('2026-11', rec, cfg, '2026-12-01', months);
  assert.equal(s.fixed, 171500 + 100000);
  assert.equal(s.pending.length, 0);
  assert.equal(s.variable[0].state, 'paid');
  assert.equal(s.remain, 3000000 - 271500);
});

test('스냅샷 이후에 켠 변동 표시도 반영, 연간 태그 합계는 실제값', () => {
  const cfg = { payday: 21, items: [{ id: 'p', kind: 'save', name: '연금저축', amount: 500000, tag: 'pension', variable: true, on: true }] };
  const snap = [{ id: 'p', kind: 'save', name: '연금저축', amount: 500000, tag: 'pension', on: true }];
  const months = { '2026-12': { salary: { paidOn: '2026-12-21', net: 1 }, items: snap, paid: { p: 1500000 } } };
  assert.equal(L.itemsOf(months['2026-12'], cfg)[0].variable, true);
  assert.equal(L.yearToDate(2026, months, cfg).tags.pension, 1500000);
});

test('연도 경계 일수 비례 배분', () => {
  near(L.yearShare('2026-12-25', '2027-01-24', 2026), 7 / 31);
  near(L.yearShare('2026-12-25', '2027-01-24', 2027), 24 / 31);
  assert.equal(L.yearShare('2026-03-25', '2026-04-24', 2027), 0);
  assert.equal(L.yearShare('2026-03-25', '2026-04-24', 2026), 1);
});

test('연간 누적: 태그 합계는 입금일 연도, 카드는 일수 비례', () => {
  const months = {
    '2026-11': { salary: { paidOn: '2026-11-25', net: 3500000, gross: 4200000 }, spend: { credit: 310000, debit: 0, cash: 0 } },
    '2026-12': { salary: { paidOn: '2026-12-24', net: 3500000, gross: 4200000 }, spend: { credit: 0, debit: 310000, cash: 0 } },
  };
  const y = L.yearToDate(2026, months, config);
  assert.equal(y.tags.pension, 1000000);
  assert.equal(y.tags.housing, 40000);
  assert.equal(y.credit, 310000);                       // 11/25~12/24 전부 2026
  assert.equal(y.debit, Math.round(310000 * 8 / 32));   // 12/24~1/24 (32일) 중 8일
  assert.equal(y.grossMonths, 2);
  const g = L.annualGrossEstimate({ profile: {} }, y);
  assert.equal(g.value, 4200000 * 12);
  assert.equal(g.estimated, true);
  assert.equal(L.annualGrossEstimate({ profile: { annualGross: 50000000 } }, y).value, 50000000);
});

test('연금저축·IRP 세액공제 (2026 귀속)', () => {
  const a = L.pensionCredit(5_000_000, 0, 50_000_000);
  assert.equal(a.eligible, 5_000_000);
  assert.equal(a.rate, 0.165);
  assert.equal(a.credit, 825_000);
  assert.equal(a.roomSolo, 1_000_000);
  assert.equal(a.roomTotal, 4_000_000);
  const b = L.pensionCredit(7_000_000, 3_000_000, 60_000_000);
  assert.equal(b.eligible, 9_000_000);   // 연금저축 600 + IRP 300
  assert.equal(b.rate, 0.132);
  assert.equal(b.credit, 1_188_000);
  assert.equal(L.pensionCredit(6_000_000, 3_000_000, 55_000_000).credit, 1_485_000); // 최대 148.5만
});

test('주택청약 소득공제', () => {
  assert.equal(L.housingDeduction(240_000, 50_000_000, true).deduction, 96_000);
  assert.equal(L.housingDeduction(3_600_000, 50_000_000, true).deduction, 1_200_000);
  assert.equal(L.housingDeduction(3_000_000, 80_000_000, true).deduction, 0);
  assert.equal(L.housingDeduction(3_000_000, 50_000_000, false).deduction, 0);
});

test('카드 소득공제: 25% 문턱, 신용 먼저 차감, 한도', () => {
  const a = L.cardDeduction(20_000_000, 0, 40_000_000);   // 연봉 4천, 신용 2천 → (2천−1천)×15%
  assert.equal(a.threshold, 10_000_000);
  assert.equal(a.deduction, 1_500_000);
  const b = L.cardDeduction(5_000_000, 8_000_000, 40_000_000); // 문턱 1천 중 신용 500 → 체크 500이 문턱, 나머지 300×30%
  assert.equal(b.deduction, 900_000);
  const c = L.cardDeduction(40_000_000, 0, 40_000_000);
  assert.equal(c.deduction, 3_000_000);
  assert.equal(c.capped, true);
  const d = L.cardDeduction(3_000_000, 2_000_000, 40_000_000);
  assert.equal(d.deduction, 0);
  assert.equal(d.toThreshold, 5_000_000);
  assert.equal(L.cardDeduction(40_000_000, 0, 80_000_000).limit, 2_500_000);
  assert.equal(L.cardDeduction(40_000_000, 0, 60_000_000, 2).limit, 4_000_000);
});

test('세후 실질 수익률: 피셔식', () => {
  const r = L.realAnnual(3.5, 15.4, 2.7);
  near(r, (1 + 0.035 * 0.846) / 1.027 - 1, 1e-12);
  near(L.realAnnual(0, 15.4, 0), 0);
  assert.ok(L.realAnnual(2, 15.4, 3) < 0); // 세후 금리 < 물가 → 실질 마이너스
  near(Math.pow(1 + L.monthlyRate(0.05), 12) - 1, 0.05, 1e-12);
});

function brute(A0, P, G, r) {
  let A = A0, n = 0;
  while (A < G && n < L.HORIZON) { A = A * (1 + r) + P; n++; }
  return A >= G ? n : Infinity;
}

test('목표 도달 개월수: 닫힌식 = 반복 계산', () => {
  const cases = [
    [20_000_000, 1_620_000, 100_000_000, L.monthlyRate(L.realAnnual(3.5, 15.4, 2.7))],
    [0, 1_000_000, 50_000_000, 0.004],
    [5_000_000, 500_000, 30_000_000, 0],
    [10_000_000, 300_000, 40_000_000, -0.002],   // 실질 마이너스지만 도달 가능
    [10_000_000, 100_000, 100_000_000, -0.002],  // 점근값 P/|r| = 5천만 < 목표 → 도달 불가
    [120_000_000, 0, 100_000_000, 0.003],        // 이미 달성
  ];
  for (const [A0, P, G, r] of cases) {
    assert.equal(L.monthsToGoal(A0, P, G, r), brute(A0, P, G, r), JSON.stringify([A0, P, G, r]));
  }
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) {
    const A0 = Math.round(rnd() * 5e7), P = Math.round(rnd() * 3e6), G = Math.round(rnd() * 3e8);
    const r = (rnd() - 0.4) * 0.01;
    assert.equal(L.monthsToGoal(A0, P, G, r), brute(A0, P, G, r), JSON.stringify([A0, P, G, r]));
  }
});

test('잔액식 일관성', () => {
  const r = 0.003, A0 = 1e7, P = 1e6, G = 5e7;
  const n = L.monthsToGoal(A0, P, G, r);
  assert.ok(L.balanceAt(A0, P, r, n) >= G);
  assert.ok(L.balanceAt(A0, P, r, n - 1) < G);
  near(L.balanceAt(A0, P, 0, 10), A0 + 10 * P);
});

test('한글 UTF-8 base64 왕복 (GitHub 저장용)', () => {
  const s = JSON.stringify({ name: '연금저축 (S&P500)', memo: '경조사비 💸' });
  assert.equal(L.b64decodeUtf8(L.b64encodeUtf8(s)), s);
  assert.equal(L.b64decodeUtf8(Buffer.from(s, 'utf8').toString('base64').replace(/(.{60})/g, '$1\n')), s);
});

test('리포트 마크다운은 HTML을 실행하지 않음', () => {
  const h = L.miniMarkdown('## 제목\n- **굵게** 항목\n<script>alert(1)</script>');
  assert.ok(h.includes('<h3>제목</h3>'));
  assert.ok(h.includes('<li><strong>굵게</strong> 항목</li>'));
  assert.ok(!h.includes('<script>'));
  assert.ok(h.includes('&lt;script&gt;'));
});

test('앱 사용 전 누적액 보정', () => {
  const y = { tags: { pension: 1_000_000 }, credit: 100, debit: 50, gross: 0, grossMonths: 0, net: 0 };
  const w = L.withCarry(y, { pension: 4_500_000, irp: 0, housing: 220_000, credit: 9_000_000, debit: 2_000_000 });
  assert.equal(w.tags.pension, 5_500_000);
  assert.equal(w.tags.housing, 220_000);
  assert.equal(w.credit, 9_000_100);
  assert.equal(w.debit, 2_000_050);
  assert.equal(y.tags.pension, 1_000_000); // 원본 불변
  assert.deepEqual(L.withCarry(y, undefined).tags, y.tags);
});

test('키 이동', () => {
  assert.equal(L.shiftKey('2026-12', 1), '2027-01');
  assert.equal(L.shiftKey('2027-01', -1), '2026-12');
  assert.equal(L.shiftKey('2026-01', -13), '2024-12');
});
