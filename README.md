# beforeMeet

흩어진 작업 자료를 원문 근거와 함께 검토하고, 대화 전에 함께 볼 맥락을 만드는 작업 공간.

**실행 주소: [beforemeet-app.vercel.app](https://beforemeet-app.vercel.app)** · [GitHub 저장소](https://github.com/Jostar2/beforeMeet-app)

새 실제 개발 저장소: **Jostar2/beforeMeet-app**. 기존 `Jostar2/BeforeMeet`과 기존 Vercel 서비스는 보존합니다.

## 현재 개발 단위

**자료 2–4개를 한 결정 질문에 연결하고 공통점·이견·미결정 사항을 원문과 비교하는 화면**을 제공합니다. 직접 작성과 비교팩 답변 가져오기, 별도 확인·확정·Markdown 내보내기를 구현했습니다. [PR #5](https://github.com/Jostar2/beforeMeet-app/pull/5)는 `02a28d5`로 `main`에 병합됐고 production 배포가 성공했습니다. [사용법](docs/COMPARISON.md)과 [실제 모델 결과·사람의 수정 기록](docs/experiments/comparison-qa/README.md)을 확인하세요. 배포·공개 화면 검증의 정확한 범위는 [STATUS](docs/STATUS.md)에 기록합니다.

실제 UTF-8 MD/TXT·폴더 가져오기, 읽힌 범위와 원문 버전 확인, 줄 인용, 맥락 검토, 사람의 확인과 Markdown 내보내기가 동작합니다. 원문·검토 기록은 **이 브라우저의 IndexedDB**에 저장합니다. 다른 기기로 동기화되지 않으며 사이트 데이터 삭제 시 지워집니다.

다음 작은 개발 단위는 **정상 작업 전체의 JSON 백업·복원**입니다. 아직 구현하지 않았으며, 현재 Markdown 다운로드와 손상 기록의 복구 JSON은 전체 작업을 다시 여는 기능이 아닙니다. 이후 의미 품질 평가와 변경된 비교를 다시 작성하는 동선을 다듬을 계획입니다. [후속 개발 순서](docs/ROADMAP.md)를 참조하세요.

M2에서는 **이 Mac에 설치된 Qwen 모델로 실제 AI 초안**을 생성합니다. 선택한 구간과 저장된 질문을 먼저 확인하고 실행하면, 초안을 미리 본 뒤 명시적으로 검토에 담을 수 있습니다. 새 초안은 항상 확인 전 상태입니다. AI가 고른 줄 번호에 따라 앱이 원문 인용을 붙이며, 해석의 정확성은 사람이 확인합니다.

공개 앱에서는 **검토팩 복사 → 사용하는 AI에 직접 붙여넣기 → JSON 답변 가져오기 → 근거 검토 → 사람 확인**이 동작합니다. API 키·서버 AI 호출 없이 자료 범위와 요청 ID를 확인하며, 가져온 답변의 외부 실행 출처는 확인되지 않았음을 표시합니다. [검토팩 사용법과 보관 범위](docs/REVIEW_PACK.md)를 확인하세요.

공개 Vercel 앱은 로컬 모델에 연결하지 않습니다. GitHub 자료 연결, 다른 문서 형식, 계정·팀 공유와 브라우저 자체 추론은 아직 구현하지 않았습니다.

앞서 로컬 AI를 구현한 커밋 `e10af97`은 [GitHub CI](https://github.com/Jostar2/beforeMeet-app/actions/runs/34305329400)를 통과하고 공개 배포됐습니다. 로컬 실측은 17.29초에 초안 3개, 조립 인용 3/3 일치였으며 의미 정확성 전반의 보증은 아닙니다. [로컬 직접 생성 기록](docs/experiments/local-app-qa/README.md)과 [새 검토팩 교환의 실제 시험·실패·한계](docs/experiments/review-pack-qa/README.md)를 구분해 확인하세요.

검토팩 구현 `fdd102a`의 [GitHub CI](https://github.com/Jostar2/beforeMeet-app/actions/runs/34308367480)가 통과했고 공개 앱에서 답변 검증·미확인 저장·복원을 확인했습니다. 단위 68개와 E2E 22개를 검사했습니다. [상태와 배포 근거](docs/STATUS.md).

## 실행

Node.js 22 또는 24, npm을 사용합니다. API 키나 Supabase 로그인이 필요하지 않습니다.

```sh
npm ci
npm run dev
```

일반 앱: http://localhost:3010. 검토팩 교환을 사용할 수 있으며 직접 로컬 모델 실행은 기본적으로 꺼져 있습니다.

이미 설치된 Ollama와 정확한 `qwen3.5:9b` 로컬 모델을 사용하려면:

```sh
npm run dev:local
```

로컬 AI 앱: http://127.0.0.1:3010. 이 컴퓨터에서만 접속하도록 실행합니다. 외부 AI API·키·자동 모델 다운로드·클라우드 전환이 없습니다. 모델 조건·입력 제한·재시도·보관 범위는 [로컬 AI 안내](docs/LOCAL_AI.md)를 확인하세요.

```sh
npm run check
npm run build
npx playwright install chromium
CI=1 npm run test:e2e
```

E2E는 포트 3010에 일반 production 서버를 실행합니다. AI 화면 테스트에는 명시적 테스트 응답을 사용하며 실제 모델 시험과 구분합니다. production 빌드로 실제 로컬 모델을 사용하려면 `npm run start:local`을 실행합니다.

## 문서

- [Claude 독립 검토 결과와 추가 확인](docs/reviews/README.md)
- [Claude 독립 검토 시작점](docs/REVIEW_GUIDE.md)
- [여러 자료 비교 사용법·근거·저장](docs/COMPARISON.md)
- [공개 앱 검토팩 교환·출처·보관](docs/REVIEW_PACK.md)
- [로컬 AI 실행·제한·검증](docs/LOCAL_AI.md)
- [현재 인프라와 비용 제약](docs/INFRASTRUCTURE.md)
- [추가 비용 없는 AI 대안](docs/decisions/2026-09-09-no-cost-ai.md)
- [실제 로컬 AI 실행 결과와 재현 방법](docs/experiments/2026-09-09-local-ai.md)
- [제품 정의와 완료 기준](docs/PRODUCT.md)
- [모듈 구조와 불변 조건](docs/ARCHITECTURE.md)
- [단계별 로드맵](docs/ROADMAP.md)
- [현재 진행 상태](docs/STATUS.md)
- [기존 프로젝트와 분리한 이유](docs/decisions/0001-separate-repository.md)
- [첫 개발 단위의 저장 선택](docs/decisions/0002-local-first-milestone.md)
- [승인 브랜드](docs/BRAND.md)

애플리케이션 및 브랜드 자산의 권리는 프로젝트 소유자에게 있습니다. 포함한 SUIT 폰트의 별도 라이선스는 public/fonts/SUIT-LICENSE.txt를 확인하세요.
