# 현재 개발 상태

2026-09-09 · M1 실제 자료와 검토 기록 구현 완료, 원격 자동 검사·배포 검증 중.

## 구현
실제 MD/TXT·폴더·대화 붙여넣기, 읽기 상태와 범위, SHA-256 원문 버전, 실제 줄 인용, 사람의 메모·확인·제외, 변경 후 재검토, 결정 질문과 현재 검토본 확정, Markdown 내보내기, IndexedDB 저장/복원과 다른 탭 충돌 방지.

## 검증
- `npm run check`: ESLint·Next 타입 생성·TypeScript·단위 테스트 22개 통과.
- `npm run build`: Next 16.3.4 production build 통과.
- `npm run test:e2e`: production 서버 Chromium 4개 통과. 실제 파일→근거→확정→다운로드→새로고침→변경 원문, 폴더/제외/중복, 동시 탭 충돌, 모바일 입력/삭제 포함.
- 모바일 390×844 빈 상태·자료 상태의 Axe WCAG A/AA 검사 위반 없음, 수평 넘침 없음.
- 설치된 전체 의존성 audit 0, production 의존성 audit 0.
- UI를 에고 브라우저에서 실제 파일로 확인함. 아래 이미지는 QA를 위해 직접 작성한 MD 파일을 가져온 결과이며 기본 탑재 샘플이 아니다.

![실제 자료와 줄 근거 검토](screenshots/source-review.png)

## 인프라
GitHub `Jostar2/beforeMeet-app`, private, branch main. Vercel `whtjrgh2-4591s-projects/beforemeet-app`, Next.js·Node24. GitHub Vercel 앱은 이 새 저장소 하나에만 연결했다. 기존 `Jostar2/BeforeMeet`과 `beforemeet-ai` 배포는 보존했다.

## 현재 한계
한 브라우저의 단일 작업 공간이다. 원문과 검토 기록은 서버에 전송되지 않고 IndexedDB에 저장된다. 다른 기기로 동기화하지 않는다. 새 검토본 확정은 마지막 확정본을 교체하며 전체 확정 이력 탐색은 아직 없다. Markdown은 현재 유효한 확정본만 내보낸다. 실제 AI 생성·GitHub 수집·계정·팀 공유·MD/TXT 외 문서 처리는 다음 단계다.

## 다음 작업
[M2 · 원문에 연결되는 실제 AI 초안](https://github.com/Jostar2/beforeMeet-app/issues/2). 서버 키/계정 연결, 입력 범위와 생성 근거 검증, 사용자의 명시적 확인을 한 흐름으로 구현한다. 다른 provider나 가상 결과로 준비되지 않은 연동을 우회하지 않는다.
