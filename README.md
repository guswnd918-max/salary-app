# 월급 관리

폰 홈 화면에 설치해서 쓰는 개인용 월급·고정비·생활비 관리 웹앱입니다.

- 앱 주소: https://guswnd918-max.github.io/salary-app/
- 데이터: 비공개 저장소 `salary-data`에 저장 (이 저장소에는 코드만 있음)

## 구조

| 경로 | 역할 |
|---|---|
| `site/js/logic.js` | 계산(기간, 현금 수지, 연말정산 공제, 목표 시뮬레이터). DOM·네트워크 없음 |
| `site/js/store.js` | 폰 캐시 + GitHub 비공개 저장소 동기화 |
| `site/js/app.js` | 화면 |
| `test/logic.test.mjs` | 계산 검증 (`npm test`) |
| `.github/workflows/pages.yml` | push → 테스트 통과 시에만 GitHub Pages 배포 |

## 계산식

- 현금 수지: ΔB = Q_in − (Q_저축 + Q_고정 + Q_변동)
- 세후 실질 수익률: r = (1 + i(1−τ)) / (1 + π) − 1
- 목표 도달 개월수: n = ln((G·r + P) / (A₀·r + P)) / ln(1 + r)
- 세제 규칙은 `RULES_2026` (2026년 귀속). 매년 개정 여부 확인 후 갱신.
