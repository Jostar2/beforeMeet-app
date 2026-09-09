# ADR 0001 · 기존 서비스 보존과 새 저장소

상태: 채택, 2026-09-09

사용자는 기존 beforemeet를 보존하고 실제 제품을 beforeMeet으로 새로 개발하도록 요청했다. GitHub 소유자는 Jostar2로 명시됐다. 기존 원격은 `Jostar2/BeforeMeet`이며 GitHub 저장소 이름은 대소문자로 구분되지 않는다. 따라서 새 원격은 `Jostar2/beforeMeet-app`, 표시 브랜드는 beforeMeet으로 한다. 새 저장소는 비공개다.

기존 `../repo`, `../beforemeet-release-20260909`, `beforemeet-ai.vercel.app`을 수정/재배포하지 않는다. 승인된 브랜드의 SVG·컴포넌트·폰트와 시각 원칙만 선별 복사한다. 시나리오, legacy API, 운영 DB/키, 지원서 개인정보 및 영상은 복사하지 않는다.
