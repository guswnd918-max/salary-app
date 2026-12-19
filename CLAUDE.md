# salary-app 작업 규칙

- 사용자와는 한국어로 대화한다.
- 계산 로직은 `site/js/logic.js`에만 두고, 바꾸면 `test/logic.test.mjs`에 테스트를 추가한 뒤 `npm test`를 통과시킨다. 테스트가 실패하면 GitHub Actions가 배포를 막는다.
- 빌드 단계 없음. `site/` 폴더가 그대로 GitHub Pages에 배포된다.
- 돈 데이터는 이 저장소(공개)에 절대 넣지 않는다. 데이터는 비공개 저장소 `guswnd918-max/salary-data`에 있다.
- 화면 컨셉: 흰 바탕 + 코발트(#1240e0) 단색, 숫자는 IBM Plex Mono, 모눈 배경, 수식 표기. 다크 모드 유지.
- 세제 규칙(`RULES_2026`)을 바꿀 때는 웹에서 해당 연도 귀속 기준을 확인하고 출처를 커밋 메시지에 남긴다.
