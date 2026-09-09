# 연결 현황과 비용 제약

2026-09-09 · 사용자 최신 지시: **외부 AI API 연결 없음, 추가 비용 없음.** OpenAI 로그인 대기는 취소됐다. [비용 없는 AI 대안](decisions/2026-09-09-no-cost-ai.md)을 기준으로 다음 개발을 진행한다.

## 실제 상태

| 대상 | 상태 | 근거·역할 |
| --- | --- | --- |
| GitHub | 연결됨 | `Jostar2/beforeMeet-app`, private, main |
| Vercel | 연결됨 | `beforemeet-app`; GitHub main 자동 배포, https://beforemeet-app.vercel.app |
| 브라우저 저장 | 구현됨 | IndexedDB `beforemeet-projects`, 단일 활성 프로젝트 |
| Supabase 프로젝트 | 새 Free 프로젝트 생성 완료 | `Jostar2's Org` → `beforeMeet-app`, Seoul, `nzvksgyfqhonbxgkpysu`. 생성 직후 Healthy 확인 |
| 앱과 Supabase | 미연동 | SDK·Auth·DB migration·Storage 코드 없음. API 키 로컬 설정도 없음 |
| 외부 AI API | 미연동, 현재 도입 중단 | 키·provider SDK·유료 호출 없음. 로그인/키 발급을 더 이상 요청하지 않음 |
| 로컬 AI | 로컬 앱 연결 구현 | Mac M1 Pro·16 GiB, Ollama 0.30.11, 고정 `qwen3.5:9b`. `dev:local`/`start:local`에서 실행. 공개 Vercel AI 경로는 비활성 |
| 검토팩 교환 | 공개/로컬 앱 구현 | 클립보드·TXT와 JSON 답변 가져오기. 앱의 외부 AI 연결 없이 브라우저에서 검증·보관하며 출처는 사용자 입력으로 구분 |
| 클라우드 자료 저장·공유 | 미구현 | 사용자 원문과 검토 기록은 여전히 브라우저에 있음 |

새 Supabase 프로젝트: https://supabase.com/dashboard/project/nzvksgyfqhonbxgkpysu

프로젝트 생성 시 Data API는 켜고 새 테이블 자동 권한 부여는 끄며 자동 RLS는 켰다. 이 설정은 이후 개별 테이블·함수의 권한 검증을 대체하지 않는다. 테이블·migration은 아직 없다. 기존 두 Supabase 프로젝트, 기존 `Jostar2/BeforeMeet`, 기존 Vercel `beforemeet-ai`는 변경하지 않았다.

새 DB 암호만 Git에서 제외된 로컬 파일에 보관돼 있다. `.env.local`에는 기존 Vercel 변수만 있고 Supabase/API 키가 추가되지 않았음을 이름 수준에서 재확인했다. 비밀정보 값은 문서에 기록하지 않는다. Vercel에도 새 Supabase/AI 환경변수를 설정하지 않았다.

## 현재 개발에 Supabase가 필요한가

M1과 현재 로컬 AI 생성에는 서버 DB가 필요하지 않다. 자료·검토본은 IndexedDB에 남고, 선택한 로컬 모델은 이 Mac에서 실행한다. 프로젝트가 생성돼 있다는 이유로 인증·과금 DB·파일 업로드를 먼저 도입하지 않는다.

계정별 소유권·다른 기기 복원·특정 검토본 공유가 필요한 M3에서 Auth·Postgres·private Storage를 검토한다. 무료 범위를 넘는 자원·유료 플랜·사용량 과금은 현재 승인 범위가 아니다. 공급자의 무료 제공 범위를 제품의 영구 무제한 운영으로 설명하지 않는다.

Vercel은 웹 앱을 제공한다. 이 Mac의 Ollama가 Vercel 서버 안에 있는 것은 아니다. 공개 웹에서 로컬 AI를 쓰게 하려면 각 방문자의 설치·실행·접근 허용이 필요하다. 브라우저 자체 추론은 WebGPU·모델 다운로드·기기 메모리를 별도로 검증해야 한다.

이전 서버 AI 연결과 인증·과금 ledger 제안은 [과거 경계 문서](decisions/2026-09-09-m2-ai-boundary.md)에 보존하며 현재 구현 조건으로 사용하지 않는다. 원문 근거와 출처·사람 확인을 분리하는 제품 원칙은 유지한다.
