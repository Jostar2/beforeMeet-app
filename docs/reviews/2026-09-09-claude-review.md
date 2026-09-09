# beforeMeet 독립 검토 보고서

기준 스냅샷: `ba28607f16e1c96416b250416c2a1e09d3455f6c` (추적 파일 사본, `.git` 없음)
검토일: 2026-09-09 · 검토자: Claude (Opus 5) · 도구: 읽기 전용

---

## 1. 판정과 검토 범위

### 판정

**M1 "완료" 판단은 유지한다.** `docs/PRODUCT.md:21`이 정의한 완료 기준(실제 MD/TXT 가져오기 → 읽기 결과 확인 → 원문 연결 메모 작성·확인·확정 → 새로고침 복원 → 같은 경로 재가져오기 시 새 버전과 재검토 표시 → 저장 실패·탭 충돌을 성공으로 오안내하지 않음)은 내가 읽은 코드 경로에서 모두 충족된다. 도메인 불변 조건(인용↔원문 일치, 버전 고정, 확정 무효화)은 `src/core/review.ts`에 실제로 강제되어 있고 UI를 우회해도 깨지지 않는다. `src/core/storage.ts:112-131`의 단일 readwrite 트랜잭션 내 revision 비교는 `docs/ARCHITECTURE.md:8`의 주장과 코드가 정확히 일치한다.

다만 **M1 자체 범위 안에서 후속 처리가 필요한 결함 6건**을 찾았다. 이 중 1건(손상 데이터 복구 불가)은 M2의 스키마 변경을 시작하기 전에 반드시 선행되어야 하는 항목이다. 나머지는 배포를 막을 수준은 아니다.

**Supabase 도입 시점**: 문서의 "최소 인증을 M2 앞으로" 방향은 타당하다. 다만 한 단계 더 조여서, **Auth를 M2의 선행 단계가 아니라 M2의 첫 PR 안에 AI 라우트와 함께** 넣기를 권한다(4장). 전체 자료 저장·공유는 M3 유지에 동의한다.

**M1 완료를 제품 완성으로 보지 않는다.** 현재 앱은 "사람이 원문을 읽고 직접 메모하는 도구"이며, `docs/PRODUCT.md:4`가 내건 핵심 가치(맥락 자동 수집·관점 정렬)는 아직 하나도 구현되어 있지 않다. 현 상태로는 "줄 번호가 붙은 메모장 + 해시 기록"이고, 사용자가 수동으로 하는 일 대비 얻는 것이 인용 무결성 보증뿐이다. 이 격차는 결함이 아니라 개발 순서의 문제이며, M2의 최소 단위 설계가 제품 성패를 좌우한다(4장).

### 검토 범위

읽은 파일 전체:

| 구분 | 파일 |
| --- | --- |
| 진입 문서 | `REVIEW_CONTEXT.md`, `CLAUDE.md`, `AGENTS.md`, `docs/REVIEW_GUIDE.md` |
| 제품·설계 | `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, `docs/STATUS.md`, `docs/INFRASTRUCTURE.md`, `docs/decisions/0002-local-first-milestone.md`, `README.md` |
| 구현 | `src/core/model.ts`, `src/core/import.ts`, `src/core/review.ts`, `src/core/storage.ts`, `src/components/Workspace.tsx`, `src/app/page.tsx`, `src/app/layout.tsx`, `next.config.ts` |
| 검증 | `tests/core.test.ts`, `tests/storage.test.ts`, `e2e/workspace.spec.ts`, `playwright.config.ts`, `.github/workflows/ci.yml` |
| 설정 | `package.json`, `vercel.json`, 저장소 전체 파일 목록 |

**검토하지 않은 것**: `src/components/workspace.module.css`, `src/app/globals.css`(레이아웃·시각 스타일), `docs/BRAND.md`와 브랜드 SVG, `docs/screenshots/*.png`, `package-lock.json` 상세, `eslint.config.mjs`, `tsconfig.json`.

**실행하지 않은 것**: 모든 테스트·빌드·브라우저 확인 (5장 참조).

---

## 2. 실제 결함 (심각도 순)

아래 모든 항목은 **코드 경로 추적으로 도출**했고 실행으로 확인하지 않았다. 재현 절차는 "실행하면 이렇게 된다"는 예측이며, 근거가 되는 파일:행을 함께 제시한다.

---

### [높음] F-1. 손상·비호환 저장 데이터가 앱을 영구 차단하며, 유일한 탈출구가 전체 삭제다

**파일:행**
- `src/core/storage.ts:54` — `assertProject` 실패 시 throw
- `src/core/storage.ts:99,103` — `loadProject`가 트랜잭션을 abort하고 reject
- `src/components/Workspace.tsx:107` — `catch` → `setError`, `setReady(false)`, `project`는 `null` 유지
- `src/components/Workspace.tsx:206` — 복구 버튼은 `reload()` 하나뿐
- `src/components/Workspace.tsx:111-120` — `reload()`는 같은 `loadProject()`를 다시 호출
- `src/components/Workspace.tsx:200-202, 273` — 삭제 UI는 `project &&` 조건 안에 있음
- `src/core/storage.ts:121` — `expectedRevision === null`인데 `previous !== undefined`면 `StorageConflictError`

**코드 경로 증명**

`assertProject`가 거부하는 값이 `projects` 스토어의 `active` 키에 들어 있으면:

1. `loadProject()` → `assertProject` throw → `failure`에 담기고 `transaction.abort()` → `onabort`에서 `reject(storageError(failure))` (`storage.ts:98-104`).
2. `Workspace.tsx:102-107`의 `.catch`가 잡아 `setError(...)`, `setReady(false)`. `setProject`는 호출되지 않으므로 `project === null`이 유지된다.
3. 화면에는 `Workspace.tsx:206`의 오류 배너와 "저장된 내용 불러오기" 버튼만 남는다. `project`가 null이므로 `Workspace.tsx:199-204`의 제목·네비게이션 블록과 **휴지통 버튼(`:201`)이 렌더되지 않는다**. 삭제 모달도 `dialog === "delete" && project` (`:273`)이라 열 수 없다.
4. 버튼을 누르면 `reload()` → 같은 `loadProject()` → 같은 실패. **무한 반복이다.**
5. 설령 새 프로젝트를 만들 수단이 있더라도, `savedRevision.current === null`인 상태의 저장은 `storage.ts:121`에서 `previous !== undefined`이므로 `StorageConflictError`가 된다. 즉 **쓰기도 영구히 불가능**하다.

유일한 탈출구는 브라우저 설정에서 사이트 데이터를 지우는 것이고, 그러면 저장된 작업이 전부 사라진다. 이는 `storage.ts:33`의 주석 *"Reject incompatible/corrupt saved data instead of silently resetting user work"*가 막으려던 결과와 정확히 같다. 데이터를 보호하려는 설계가, 데이터를 지우는 것 말고는 방법이 없는 상태를 만든다.

**재현 절차 (미실행)**

`beforemeet-projects` DB의 `projects` 스토어, `active` 키에 `assertProject`를 통과하지 못하는 값을 넣고 앱을 연다. 예: `{ schemaVersion: 2, ... }`, 또는 `source.versions`에 `currentVersionId`와 일치하는 항목이 없는 레코드(`storage.ts:41`), 또는 `lines.length !== readLines`인 버전(`storage.ts:30`).

**영향**

현재 발생 확률은 낮다(스키마가 1뿐이고 쓰기는 원자적이다). 그러나 영향은 최대다: 앱 완전 차단 + 유일한 우회로가 전량 삭제. 그리고 **확률이 낮은 것은 지금뿐이다.** `docs/ROADMAP.md:20`이 예고한 M2의 생성 출처 필드 추가는 `model.ts:71`의 `schemaVersion` 상향을 요구하고, `storage.ts:35`는 `value.schemaVersion === 1`을 하드코딩으로 검사한다. **마이그레이션 경로 없이 M2를 배포하면 기존 사용자 전원이 이 상태에 빠진다.** 롤백 배포나 캐시된 구버전 번들로도 같은 일이 생긴다.

**최소 수정안**

1. 손상/비호환 오류를 다른 로드 실패와 구분한다. `storage.ts:54`에서 `class IncompatibleProjectError extends Error`를 던지고 `loadProject`가 그대로 전파한다.
2. `Workspace.tsx:107`에서 이 오류 타입일 때만 전용 복구 UI를 켠다. 최소 두 가지 행동:
   - **(필수) 원본 내보내기** — 저장된 값을 검증 없이 읽어 `JSON.stringify` 후 파일로 다운로드. `download()` (`Workspace.tsx:167-174`)의 Blob 패턴을 그대로 재사용한다. 이것만 있어도 "지우기 = 손실"이 아니게 된다.
   - **(권장) 명시적 덮어쓰기로 새 작업 시작** — `writeProject`에 `force` 인자를 추가해 `storage.ts:121-127`의 revision 가드를 사용자 확인 1회에 한해 우회한다.
3. `assertProject`의 스키마 검사를 `=== 1`에서 "알려진 버전 목록 + 마이그레이션 함수"로 바꾼다. **M2 착수 전에 처리한다.**

---

### [중] F-2. 이전 확정본은 화면에서 읽을 수만 있고 내보낼 수 없으며, 재확정 시 경고 없이 사라진다

**파일:행**
- `src/core/model.ts:80` — `approval: ApprovalSnapshot | null` (단일 슬롯)
- `src/core/review.ts:189-191` — `approvalState !== "current"`면 `exportBrief` throw
- `src/components/Workspace.tsx:262` — 다운로드 버튼은 `approved === "current"`일 때만 렌더
- `src/components/Workspace.tsx:264` — 그러나 검토본 본문은 `project.approval`이 있으면 상태와 무관하게 렌더
- `src/components/Workspace.tsx:259` — "현재 검토본 확정" 버튼에 덮어쓰기 확인 절차 없음
- `src/core/review.ts:150-163` — `approveProject`가 기존 `approval`을 새 객체로 교체

**코드 경로 증명**

`approveProject`는 `{...next, approval: {...}}`를 반환하므로 이전 스냅샷은 어디에도 남지 않는다. `tests/core.test.ts:221-232`("a stale finding can be replaced without losing its evidence history")는 **finding의 evidence 이력**이 보존됨을 확인하지만, **이전 approval 스냅샷 자체**는 검증하지 않는다. 오히려 `:228`에서 재확정한 뒤 `:230`에서 새 approval만 확인한다.

동시에, 자료가 바뀌어 `approvalState`가 `"stale"`이 되면(`review.ts:169` 또는 `:179`) `exportBrief`는 `review.ts:189`에서 무조건 throw한다. `Workspace.tsx:262`는 `approved === "current"`가 아니면 다운로드 버튼을 아예 렌더하지 않는다. 그런데 `Workspace.tsx:264`는 `project.approval ?`만 보고 이전 검토본 전문(질문·맥락·인용·원문 해시)을 화면에 그대로 표시한다.

결과: **사용자는 이전 확정본을 눈으로 보면서 파일로 저장할 방법이 없고, "다시 검토하기"(`:263`)를 따라가 재확정하는 순간 그 기록이 소멸한다.**

**재현 절차 (미실행)**

1. MD 파일 가져오기 → 근거 연결 → 맥락 확인 → 질문 저장 → 검토본 확정.
2. 다운로드하지 않고 자료 탭으로 이동, 같은 경로의 **수정된** 파일을 다시 가져온다 (`import.ts:115`에서 revision 증가 → `review.ts:169`에서 stale).
3. 검토본 탭: "자료가 달라져, 다시 검토가 필요합니다." + 이전 검토본 전문이 보이지만 **Markdown 다운로드 버튼이 없다**.
4. 맥락을 재확인하고 재확정한다 → 이전 검토본은 복구 불가.

**영향**

`docs/STATUS.md:31`은 이를 "새 검토본 확정은 마지막 확정본을 교체하며 전체 확정 이력 탐색은 아직 없다"고 적었다. 이 표현은 실제보다 약하다. "이력 탐색이 없다"가 아니라 **이전 확정 기록이 파괴되고, 파괴 직전에 저장할 수단도 막혀 있다.** 확정본은 이 제품이 만들어내는 유일한 산출물이므로 손실 비용이 크다.

**최소 수정안**

1. `exportBrief`가 스냅샷 상태를 인자로 받게 하고(`exportBrief(project, { allowStale: true })`), stale일 때 머리말에 *"이 기록은 확정 이후 자료·맥락이 변경되었습니다. 현재 원문과 일치하지 않습니다."*를 넣어 내보낸다. `review.ts:196-206`의 본문 생성은 `snapshot` 필드만 참조하므로 그대로 동작한다.
2. `Workspace.tsx:262`의 조건을 `approved !== "none"`으로 완화한다.
3. **선행 필수** — 1을 적용하기 전에 `review.ts:202`의 non-null 단언(F-6)을 먼저 제거한다. 현재 이 단언은 `approvalState === "current"` 가드가 프로젝트로부터 값을 재도출해 주기 때문에만 안전하다. stale 내보내기를 허용하면 그 보증이 사라진다.
4. `Workspace.tsx:259`에서 `project.approval !== null && approved === "stale"`이면 확정 전에 "이전 검토본을 먼저 내려받으시겠습니까?" 확인을 넣는다.

---

### [중] F-3. 입력 검증 오류가 "저장하지 못했습니다"로 표시되어, 저장 실패와 구분되지 않는다

**파일:행**
- `src/components/Workspace.tsx:180` — `rangeValid`가 숫자 범위만 검사
- `src/components/Workspace.tsx:244` — 제출 버튼은 `!rangeValid || !noteText.trim()`으로만 비활성
- `src/core/review.ts:41` — 빈 인용은 `quoteAt`에서 throw
- `src/components/Workspace.tsx:129` — `change()`의 catch가 모든 오류를 동일하게 `setError`
- `src/components/Workspace.tsx:206` — 배너 제목이 무조건 `"저장하지 못했습니다."`
- `src/components/Workspace.tsx:201` — 헤더 저장 상태가 `"변경 내용을 저장하지 못함"`으로 전환

**코드 경로 증명**

`import.ts:73`은 `text.split("\n")`이므로 개행으로 끝나는 파일은 **마지막에 빈 문자열 원소**를 갖는다. `tests/core.test.ts:39`가 이를 명시적으로 확인한다: `["# 목표", "첫 소개를 준비합니다.", ""]`.

`Workspace.tsx:236`은 `version.lines`를 전부 버튼으로 렌더하며(`{line || " "}`), 빈 줄도 `disabled={busy}`뿐이라 선택 가능하다. `pickLine`(`:163-166`)으로 그 줄만 선택하면 `startLine === endLine === lines.length`가 된다. `rangeValid`(`:180`)는 `Number(endLine) <= version.lines.length`만 보므로 **true**다. 따라서 `:244`의 "맥락 남기기" 버튼이 **활성화된다**.

제출하면 `addNote`(`:158-162`) → `createEvidence` → `quoteAt` → `review.ts:41`의 `if (!quote.trim()) throw new Error("내용이 있는 원문 구간을 선택해 주세요.")`. 이 오류는 `change()`의 catch(`:129`)로 가서 `setError`되고, `:206`은 이를 **`"저장하지 못했습니다."`**라는 제목으로 표시한다. `:201`의 저장 상태 표시도 `"변경 내용을 저장하지 못함"`으로 바뀐다.

**IndexedDB 접근은 시도조차 되지 않았는데, 화면은 저장 실패를 보고한다.**

**재현 절차 (미실행)**

개행으로 끝나는 MD 파일을 가져온다 → 원문 뷰어 맨 아래의 빈 줄을 두 번 클릭 → "맥락 내용"에 아무 문장이나 입력 → "맥락 남기기" 클릭. 공백만 있는 줄(`"   "`)도 동일하다.

**영향**

같은 문제가 더 넓게 적용된다. `review.ts`의 모든 도메인 검증 오류 — `"검토 문장을 입력해 주세요."`(`:15`), `"인용과 실제 원문이 일치하지 않습니다..."`(`:53`), `"함께 결정할 질문을 입력해 주세요."`(`:134`), `"남은 맥락을 확인하거나 이번 검토에서 제외해 주세요."`(`:141`) — 이 전부 "저장하지 못했습니다"로 표시된다. `Workspace.tsx:107`의 **로드** 실패도 같은 배너를 쓰므로, IndexedDB를 못 여는 브라우저에서는 "이 브라우저에서 로컬 저장소를 사용할 수 없습니다"라는 본문이 "저장하지 못했습니다"라는 제목 아래에 놓인다.

`docs/PRODUCT.md:21`은 완료 기준에 *"저장 실패나 다른 탭 충돌을 저장 성공으로 안내하지 않는다"*를 넣었다. 방향은 지켜졌지만 반대 방향의 오안내가 남아 있다. 사용자가 저장이 깨졌다고 판단해 새로고침하면, 실제로는 멀쩡한 저장 상태를 두고 불필요한 불안을 겪는다.

**최소 수정안**

1. `Workspace.tsx:180`의 `rangeValid`에 공백 검사를 추가한다:
   `&& version.lines.slice(Number(startLine) - 1, Number(endLine)).join("\n").trim() !== ""`
   그러면 버튼이 비활성되고 `:242`의 기존 안내문이 자연스럽게 노출된다.
2. 오류 상태를 두 개로 분리한다. `change()`에서 `saveProject` 호출 **이전**에 발생한 오류는 `inputError`, 저장 중 오류는 `saveError`로 나눈다. 구현은 간단하다 — `operation(project)`를 별도 try로 감싸면 된다. `:206`의 배너 제목과 `:201`의 저장 상태 표시는 `saveError`만 참조한다.

---

### [중] F-4. 자료·버전을 지울 수단이 없어, 저장 공간이 차면 전체 삭제 외에 복구 방법이 없다

**파일:행**
- `src/core/review.ts` 전체 — `removeSource`/`pruneVersion`류 export 없음 (모듈 내 검색 확인)
- `src/core/import.ts:101` — 재가져오기마다 `versions: [...existing.versions, version]`로 전체 본문을 추가
- `src/core/import.ts:3` — 제한은 **가져오기 1회당** `maxFiles: 200`, `maxFileBytes: 1 MiB`, `maxTotalBytes: 5 MiB`. 프로젝트 누적 상한은 없다
- `src/core/storage.ts:128` — 매 저장마다 `store.put(project, ACTIVE_KEY)`로 프로젝트 전체를 다시 쓴다
- `src/core/storage.ts:59-61` — `QuotaExceededError`는 "저장 공간을 확보하라"고만 안내
- `src/components/Workspace.tsx:223` — 자료 행의 유일한 조작은 포함/제외 체크박스
- `src/components/Workspace.tsx:273` — 유일한 삭제는 프로젝트 전체 삭제

**코드 경로 증명**

`setSourceIncluded`(`review.ts:111-123`)는 `included` 불리언만 뒤집는다. 제외된 자료의 `text`와 `lines`는 그대로 남는다. 새 버전이 생길 때마다(`import.ts:99-102`) 이전 버전 전체 본문이 보존된다 — 이는 `docs/PRODUCT.md:25`("원문은 변경하지 않는다")를 지키기 위한 의도적 설계이고 `tests/core.test.ts:145`가 검증한다. 그러나 **줄일 방법이 하나도 없다.**

한 폴더를 반복해서 가져오는 실제 사용 패턴에서, 매번 내용이 조금이라도 바뀐 파일은 전체 사본을 하나씩 더 쌓는다. 5 MiB 폴더를 10번 재가져오면 최대 50 MiB가 단일 IndexedDB 값에 들어간다. 그리고 `storage.ts:128`은 체크박스 하나를 토글할 때조차 그 전부를 다시 직렬화해 쓴다.

할당량을 초과하면 `storage.ts:59`가 오류를 반환하고, `Workspace.tsx:127`에서 `setProject(next)`가 실행되지 않아 변경이 되돌아간다. 문제는 **저장 공간을 줄이는 동작 자체가 저장을 필요로 한다는 점**이다. "검토에서 제외"도 `change()`를 거쳐 전체 프로젝트를 다시 쓰므로 실패한다. 남는 선택지는 `Workspace.tsx:273`의 전체 삭제뿐이다.

**영향**

큰 폴더를 다루는 사용자가 작업 전체를 잃는 경로다. 발생 확률은 F-1보다 훨씬 높다 — 브라우저 origin 할당량은 일반적으로 넉넉하지만 모바일 Safari나 저장 공간이 빠듯한 기기에서는 현실적이다. 부수적으로, 매 조작마다 수 MB를 `structuredClone`하는 비용이 모바일에서 체감된다(측정하지 않음).

**최소 수정안**

`review.ts`에 다음을 추가한다.

1. **`pruneVersions(project)`** — 현재 버전이 아니고, 어떤 finding의 evidence에서도 참조되지 않으며, `project.approval.findings`의 evidence에서도 참조되지 않는 `SourceVersion`의 `text`/`lines`를 비운다. `id`/`hash`/`bytes`/`createdAt`/`status`/`reason`은 남겨 출처 기록을 지킨다.
   - **제약**: `storage.ts:29-30`이 `lines.length === readLines`와 `readLines <= totalLines`를 요구하므로, 비울 때 `readLines: 0`으로 함께 낮춰야 한다. `totalLines`는 유지해도 검증을 통과한다.
   - `quoteAt`(`review.ts:36-38`)은 `readLines !== totalLines`인 버전을 거부하므로, 참조되지 않는 버전만 대상으로 삼는 조건이 안전성의 핵심이다.
2. **`removeSource(project, sourceId)`** — 해당 자료를 근거로 삼는 finding이 하나라도 있으면 개수를 담아 throw한다. UI는 그 개수를 확인 문구에 노출한 뒤, 사용자가 동의하면 finding들을 먼저 `dismissed`로 바꾸고 삭제한다.
3. `Workspace.tsx:224`의 자료 행에 두 동작을 노출하고, `storage.ts:60`의 할당량 오류 메시지에서 이 정리 화면으로 안내한다.

---

### [중] F-5. 렌더마다 모든 근거에 대해 원문 전체를 다시 이어붙여 검증한다

**파일:행**
- `src/core/review.ts:37` — `version.lines.join("\n") !== version.text` (전체 원문 재조립)
- `src/core/review.ts:82-86` — `findingState`가 finding마다 `requireEvidence` → `quoteAt` 호출
- `src/components/Workspace.tsx:182` — `confirmedCount`가 전체 finding에 `findingState` 호출
- `src/components/Workspace.tsx:183` — `pendingCount`가 **다시** 전체 finding에 호출
- `src/components/Workspace.tsx:43` — `FindingEntry`가 항목마다 **또** 호출
- `src/core/review.ts:173,178` — `approvalState`의 `JSON.stringify` 2회 (인용 문자열 전체 포함)

**코드 경로 증명**

`Workspace.tsx:181-186`의 파생 값들은 `useMemo` 없이 **모든 렌더에서** 계산된다. `confirmedCount`와 `pendingCount`는 각각 `project.findings` 전체를 순회하며 `findingState`를 부른다. `findingState`는 `dismissed`가 아니면 `requireEvidence`(`review.ts:45`)를 거쳐 evidence마다 `quoteAt`을 호출하고, `quoteAt`은 `review.ts:37`에서 **자료 전체 본문을 매번 `join`해 문자열 비교**한다.

React state가 바뀌면 `Workspace` 전체가 리렌더된다. 여기에는 `noteText`(`:91`, 맥락 입력 textarea), `query`(`:81`, 자료 검색창), `startLine`/`endLine`(`:87-88`)이 포함된다. 즉 **맥락 입력창에 한 글자 칠 때마다** finding 수 N에 대해 원문 전체 크기의 `join`이 최소 2N번 일어난다. 맥락 검토 화면에서는 `FindingEntry`(`:43`)가 더해져 3N번이 된다.

허용 파일 크기가 1 MiB(`import.ts:3`)이므로, 1 MiB 자료에 finding 10개면 키 입력 한 번에 약 20~30 MB 규모의 문자열 할당과 비교가 메인 스레드에서 발생한다.

**보정**: `approvalState`는 생각보다 저렴하다. `review.ts:168`에서 `approval`이 없으면 즉시 `"none"`, `:169`에서 revision/title/question이 다르면 즉시 `"stale"`을 반환한다. 비싼 경로는 확정본이 현재 상태와 일치할 때만 실행된다. 주된 비용은 `Workspace.tsx:182-183`의 두 카운트다.

**영향**

입력 지연. 측정하지 않았으나 구조적으로 명확하다. `e2e/workspace.spec.ts:7`의 고정 데이터는 4줄짜리이고 finding은 1~2개라, 이 테스트 4개가 모두 통과해도 문제는 드러나지 않는다. `docs/STATUS.md:11`의 "브라우저 테스트 4개 통과"를 실제 규모 자료에서의 반응성 보증으로 해석하면 안 된다.

**최소 수정안**

`lines ↔ text` 일관성 검사를 **신뢰 경계에서 1회만** 수행하고 핫 패스에서 제거한다.

1. `storage.ts:24-31`의 `version()` 검증자에 `value.lines.join("\n") === value.text` 조건을 추가한다 — 저장 데이터를 읽는 시점에 딱 한 번 실행된다.
2. `import.ts`에서 버전을 만들 때는 `lines`가 `text.split("\n")`의 결과이므로(`:73`) 일관성이 구조적으로 보장된다.
3. 이제 `review.ts:37`에서 `version.lines.join("\n") !== version.text` 항을 제거한다. 나머지 조건(`readLines !== totalLines`, `totalLines !== lines.length`)은 O(1)이라 그대로 둔다. 무결성 보증은 사라지지 않고 경계로 이동할 뿐이다.
4. 추가로 `Workspace.tsx:181-185`를 `useMemo(..., [project])`로 감싼다.

---

### [중·낮음] F-6. 내보낸 SHA-256은 BOM·CRLF를 포함한 원본 바이트 해시인데, 정규화된 인용문 바로 옆에 검증 가능한 값처럼 제시된다

**파일:행**
- `src/core/import.ts:68` — `crypto.subtle.digest("SHA-256", bytes)` — **정규화 이전의 원본 ArrayBuffer**
- `src/core/import.ts:71` — 그 **다음** 줄에서 `TextDecoder("utf-8")` 디코딩(BOM 제거) + `.replace(/\r\n?/g, "\n")`
- `src/core/review.ts:203-204` — 내보내기가 `근거: 경로 · N–M줄` / `SHA-256: <hash>` / 인용 블록을 나란히 출력
- `tests/core.test.ts:28,38,43` — 이 차이를 명시적으로 확인하는 근거

**코드 경로 증명**

`tests/core.test.ts`가 이 격차를 스스로 증명한다. `:28`에서 `"\uFEFF# 목표\r\n첫 소개를 준비합니다.\r\n"`을 가져온 뒤, `:38`은 `version.text`가 `"# 목표\n첫 소개를 준비합니다.\n"`임을 확인하고(BOM 없음, LF), `:43`은 `version.bytes`가 **BOM과 CRLF를 포함한** 원본 인코딩 길이와 같음을 확인한다. `hash`는 `bytes`와 같은 버퍼에서 계산된다.

따라서 `exportBrief`가 출력하는 `SHA-256` 값은 **바로 아래 인용 블록의 다이제스트가 아니고**, `version.text` 전체의 다이제스트도 아니다. 원본 파일 바이트의 다이제스트다. 이 문서를 받은 사람이 인용문의 진위를 해시로 확인하려면 원본 파일 사본과 정규화 규칙에 대한 지식이 모두 필요하다.

**영향**

지금은 문서 정확성 문제(중·낮음)다. `docs/ARCHITECTURE.md:27`은 이 구분을 이미 인지하고 있다: *"현재 hash는 원본 바이트의 값이고 저장 text는 줄바꿈을 정규화한 값이므로..."*. 다만 그 인식이 실제 내보내기 문구(`review.ts:203-204`)에는 반영되지 않았다.

M2에서는 이것이 설계 결함으로 승격된다. 서버가 정규화된 `text`를 받으면 `hash`를 **절대 재현할 수 없다**. `docs/INFRASTRUCTURE.md:44`("현재 모델의 ID·원본 바이트 해시·확인 상태를 서버가 신뢰하지 않고 어떤 값으로 다시 검증할 것인가?")가 던진 질문의 답이 여기 있다 — 두 번째 다이제스트가 필요하며, 지금 모델에는 그 필드가 없다.

**최소 수정안**

1. `review.ts:204`의 레이블을 `SHA-256: ` 에서 `원본 파일 바이트 SHA-256 (BOM·CRLF 포함): ` 으로 바꾼다. 코드 한 줄이고 즉시 정확해진다.
2. M2 착수 시 `SourceVersion`에 `textHash`(정규화된 `text`의 SHA-256)를 추가하고, 서버가 검증할 대상은 이 값 또는 전송 구간 자체의 해시로 명시한다. 스키마 변경이므로 **F-1의 마이그레이션 경로 이후**에 진행한다.

---

### [낮음] F-7. `review.ts:202`의 non-null 단언은 우회 경로로만 안전하다

**파일:행**: `src/core/review.ts:202` / `src/core/storage.ts:46-53`

```ts
const source = snapshot.sources.find((entry) => entry.sourceId === reference.sourceId && entry.versionId === reference.versionId)!;
```

**증명**: 이 `!`가 성립하는 이유는 `exportBrief`의 `approvalState === "current"` 가드(`:189`)가 `approval.sources`/`approval.findings`를 **프로젝트로부터 재도출한 값과 JSON 비교**하기 때문이다(`:173,178`). 스냅샷 자체의 내부 정합성은 어디에서도 검증되지 않는다 — `storage.ts:46-53`의 `assertProject`는 `approval.findings`의 evidence가 가리키는 `sourceId`/`versionId`가 `approval.sources`에 존재하는지 **확인하지 않는다**.

**영향**: 현재는 도달 불가라 실제 버그가 아니다. 그러나 F-2의 수정(stale 스냅샷 내보내기 허용)을 넣는 순간 살아나는 TypeError다. 잠재 결함으로 기록한다.

**최소 수정안**: `assertProject`의 approval 검증에 참조 무결성 조건을 추가하고, `review.ts:202`의 `!`를 명시적 확인으로 대체한다.

---

### [낮음] F-8. 저장이 일어나지 않았는데 "저장했습니다" 알림이 뜬다

**파일:행**: `src/components/Workspace.tsx:127-128` / `src/core/import.ts:111`

**증명**: `change()`에서 `setNotice(success)`(`:128`)는 `if (next !== project)` 블록 **밖**에 있다. `importSources`는 변경이 전혀 없으면 `import.ts:111`에서 입력 프로젝트를 그대로 반환한다(`tests/core.test.ts:131`의 `assert.strictEqual`이 확인). 이때 `Workspace.tsx:145`의 성공 문구 `"가져온 자료의 읽기 결과를 저장했습니다."`가 `role="status"` 영역(`:207`)에 출력된다.

**영향**: 낮다. 동일한 폴더를 재가져오기 할 때만 발생하고, 옆의 요약(`:217`)이 "동일한 자료 N"을 정확히 표시한다. `updateProject`/`updateFinding`의 no-op 반환 경로는 UI에서 버튼 비활성으로 막혀 있어 도달하지 않는다.

**최소 수정안**: `change()`가 `{ ok, saved }`를 반환하게 하고, 호출자가 저장 없는 경우 `"변경된 내용이 없습니다."`를 표시한다.

---

### 결함이 아니라고 판단한 것

검토 중 확인했으나 문제 없다고 결론 낸 항목을 근거와 함께 남긴다.

- **경로 검증**: `import.ts:5-26`은 절대경로·URL 스킴·제어문자·`..`(퍼센트 디코딩 포함)·민감 파일명을 **읽기 전에** 차단하고, `tests/core.test.ts:47-66`이 `reads === 0`으로 이를 확인한다. `decodeURIComponent` 실패를 삼키는 처리(`:14`)도 리터럴 `%`를 위한 의도적 선택이며 위험을 늘리지 않는다.
- **탭 간 충돌**: `storage.ts:112-131`이 `get`과 `put`을 하나의 readwrite 트랜잭션에 두고, `:126`에서 `project.revision <= existing.revision`까지 막는다. `Workspace.tsx:127`은 저장 성공 후에만 `setProject`하므로 in-memory 상태가 저장소보다 앞서 나가지 않는다. `tests/storage.test.ts:17-41`과 `e2e/workspace.spec.ts:82-96`의 조합이 이 경로를 잘 덮는다.
- **저장 실패 시 사용자 입력 보존**: `addNote`는 성공 시에만 `setNoteText("")`(`:161`), `FindingEntry`의 편집 폼은 `onChange`가 false면 편집 모드를 유지(`:46`)한다. 체크박스는 `source.included`에 바인딩된 제어 컴포넌트라 실패 시 자동으로 되돌아간다. 올바르다.
- **재가져오기 시 확정 상태 무효화**: `import.ts:116-117`이 `confirmed` finding을 `pending`으로 낮추고, 별개로 `findingState`가 `versionId` 불일치를 `"stale"`로 보고한다(`review.ts:84`). 두 겹의 방어이며 `tests/core.test.ts:146-151`이 확인한다.
- **원문 XSS**: `Workspace.tsx:236`, `:56`, `:265`가 모두 JSX 텍스트 노드로 렌더한다. `src` 전체 검색 결과 `dangerouslySetInnerHTML` 사용처 없음 — `docs/ARCHITECTURE.md:19`의 주장과 일치.
- **제외 자료 재포함 시 확인 상태**: `review.ts:120-121`이 재포함해도 `confirmed`를 자동 복원하지 않는다. `tests/core.test.ts:163`이 검증. `docs/PRODUCT.md:24`("사람의 확인을 자동으로 기록하지 않는다")와 일치하는 올바른 동작이다.

---

## 3. 문서 주장 검증과 알려진 한계

### 코드로 대조해 확인한 주장

| 주장 | 위치 | 판정 | 근거 |
| --- | --- | --- | --- |
| 단위 테스트 22개 | `STATUS.md:9`, `README.md:15` | **일치** | `tests/core.test.ts` 15개 + `tests/storage.test.ts` 7개 = 22 (파일에서 직접 셈, 실행 아님) |
| 브라우저 테스트 4개 | `STATUS.md:11` | **일치** | `e2e/workspace.spec.ts`에 `test(` 4개 |
| Supabase SDK·클라이언트·Auth·migration·Storage 코드 없음 | `INFRASTRUCTURE.md:12` | **일치** | `package.json`·`package-lock.json`에 supabase 문자열 0건, `src` 전체에 0건 |
| 서버 AI 호출·업로드 API 미구현 | `INFRASTRUCTURE.md:13-14` | **일치** | `src/app`에 `page.tsx`/`layout.tsx`/`globals.css`뿐. route handler·middleware 없음. `src` 전체에 `fetch(` 0건 |
| revision 비교를 같은 readwrite 트랜잭션에서 수행 | `ARCHITECTURE.md:8` | **일치** | `storage.ts:113-131` |
| 한 번에 200개·파일당 1 MiB·읽기 예산 5 MiB | `ARCHITECTURE.md:22` | **일치** | `import.ts:3` |
| 부분을 조용히 잘라 읽지 않음 | `ARCHITECTURE.md:22` | **일치** | `import.ts:56-58`이 파일 단위로 제외. `tests/core.test.ts:79-94` |
| 하나의 활성 프로젝트만 저장 | `INFRASTRUCTURE.md:11` | **일치** | `storage.ts:5`의 단일 `ACTIVE_KEY` |
| 원본 바이트 해시와 정규화 text는 다른 값 | `ARCHITECTURE.md:27` | **일치** | `import.ts:68` vs `:71`. **다만 내보내기 문구에는 미반영 — F-6** |
| 네트워크 검사는 해당 시나리오의 POST/PUT/PATCH 한정, 전체 감사 아님 | `INFRASTRUCTURE.md:16` | **정확하며 적절히 한정됨** | `e2e:40`은 `page` 객체의 3개 메서드만, 4개 중 1개 테스트에서만 기록. GET·beacon·WebSocket·다른 페이지는 대상 밖. 문서가 이 한계를 정확히 서술함 |

### 검증할 수 없었던 주장

읽기 전용 환경이므로 다음은 **참·거짓을 판정하지 않았다**. 반증한 것이 아니라 확인 수단이 없었다.

- `STATUS.md:13` — "설치된 전체 의존성 audit 0, production 의존성 audit 0"
- `STATUS.md:14`, `README.md:15` — GitHub CI 실행 #34296128699의 성공 여부
- `STATUS.md:15,27` — Vercel 배포 `dpl_EPH8TPYqNM4gFHfHafjuYyvazM9L`의 READY 상태, 공개 주소 HTTP 200
- `STATUS.md:18-20` — 스크린샷 2장의 내용
- `STATUS.md:23` — GitHub/Vercel 프로젝트 연결 구성
- `docs/BRAND.md` 및 브랜드 SVG 일치 여부 (이번 검토 범위 밖 — `REVIEW_GUIDE.md:25`)

### 과장으로 판단한 서술

1. **`STATUS.md:31` — "새 검토본 확정은 마지막 확정본을 교체하며 전체 확정 이력 탐색은 아직 없다."**
   실제로는 "탐색이 없다"보다 강하다. **이전 확정본은 파괴되고, 파괴 직전에 내보낼 수단도 UI에서 제거되어 있다**(F-2). 표현을 "이전 확정본은 새 확정 시 삭제되며 stale 상태에서는 내보낼 수 없다. 필요한 검토본은 확정 직후 다운로드해야 한다"로 고치는 것이 정확하다.

2. **`STATUS.md:12` — "모바일 390×844 빈 상태·자료 상태의 Axe WCAG A/AA 검사 위반 없음."**
   서술 자체는 정확하다(`e2e:99,101,108`이 정확히 그 두 상태를 검사). 다만 **검사 범위가 좁다**: Chromium 단독(`playwright.config.ts:9`), 390×844 단독, 상태 2개(빈 화면 / 자료 1건 가져온 직후)뿐이다. 맥락 검토 화면, 검토본 화면, 오류 배너 표시 상태, 모달 4종(`Workspace.tsx:270-273`), `stale` finding 경고 상태는 접근성 검사를 거치지 않았다. `REVIEW_GUIDE.md:45`가 이 확대 해석을 스스로 경계하고 있으므로 문서 간 모순은 없으나, 접근성 보증 범위로 인용될 때 주의가 필요하다.

3. **`README.md:11` — "M1 완료: ... 사람의 검토와 Markdown 내보내기가 동작합니다."**
   맞다. 다만 "Markdown 내보내기"는 **현재 유효한 확정본에 한해서만** 동작한다(F-2). `STATUS.md:31`은 이를 밝히지만 README는 밝히지 않는다.

### 정당한 한계 (결함으로 분류하지 않음)

문서가 미구현으로 명시했고 코드도 그에 일치하므로 결함이 아니다: Supabase 연동, 서버 AI 호출, 사용자 계정, 기기 간 동기화, 팀 공유, GitHub 수집, MD/TXT 외 형식. `docs/PRODUCT.md:18`이 요구한 "활성 버튼으로 흉내 내지 않는다"도 지켜졌다 — 해당 기능의 비활성 버튼조차 없고, 도움말 모달(`Workspace.tsx:270`)이 미제공 범위를 명시한다.

한 가지 설계 선택은 짚어 둔다. **IndexedDB를 쓸 수 없는 브라우저에서는 앱이 전혀 동작하지 않는다**(`storage.ts:67-69` → `Workspace.tsx:107` → `project`가 null로 남아 어떤 화면도 렌더되지 않음). 원문 읽기와 인용 작성만이라도 휘발성으로 제공할 수 있었으나, "기록되지 않았다면 저장 완료를 표시하지 않는다"(`ARCHITECTURE.md:8`)는 원칙과는 일관된다. 의도된 트레이드오프로 보이며, 다만 **문서 어디에도 명시되어 있지 않다.** `PRODUCT.md`의 한계 항목에 한 줄 추가할 것을 권한다.

---

## 4. Supabase 도입 및 M2 첫 구현 제안

### 4.1 `INFRASTRUCTURE.md:42`의 질문에 대한 답

> *"최소 인증을 M2에 두고 전체 클라우드 저장을 M3에 두는 순서가 실제 사용자 가치와 운영 비용에 맞는가?"*

**맞다. 다만 한 단계 더 조여야 한다.**

동의하는 부분: 전체 자료 저장·팀 공유를 M2 앞에 두면 AI 가설 검증이 몇 주 늦어지는데, 그 저장 스키마를 설계할 근거(AI가 실제로 무엇을 만들어 내는지)가 아직 없다. 순서가 뒤집혀 있다. `INFRASTRUCTURE.md:30`의 판단이 옳다.

수정하고 싶은 부분: 문서는 인증을 "M2의 선행 조건"으로 서술한다(`INFRASTRUCTURE.md:32`, `ROADMAP.md:15`). 이를 **"M2 첫 PR의 구성 요소"**로 바꾸기를 권한다.

**근거 세 가지.**

1. **보호할 대상이 없는 인증은 검증할 수 없다.** 로그인만 먼저 만들면 "로그인이 된다"는 것 외에 확인할 게 없고, 정작 중요한 "인증되지 않은 요청이 AI 호출을 못 한다"는 성질은 AI 라우트가 생겨야 테스트 가능하다. `AGENTS.md:11`의 "test user-visible failures"와 `ROADMAP.md:37`의 "한 기능은 실제 입력→저장→화면→실패 처리→검증까지 닫고 다음으로 간다"는 원칙에도 이쪽이 맞다.
2. **요청 제한 저장소는 AI 라우트와 동시에 존재해야 한다.** `INFRASTRUCTURE.md:32`가 이미 지적했듯 Vercel 함수 인스턴스 메모리는 전역 한도가 되지 못한다. 지속적 카운터가 필요하고, 그것이 곧 Postgres 한 테이블이다. **이 테이블이 Supabase를 M2에 도입할 실질적 이유이며, 사용자 원문 저장과는 무관하다.** 두 사안을 분리해 사고해야 한다.
3. **인증 없는 AI 라우트는 공개 배포에 올릴 수 없다.** `beforemeet-app.vercel.app`은 이미 공개되어 있다. 인증 없이 라우트를 먼저 병합하면 배포 즉시 무제한 비용 노출이다.

### 4.2 M2에서 Supabase가 저장할 것과 저장하지 않을 것

**M2 범위 (Supabase에 둔다)**
- Auth: 사용자 신원. 초기에는 매직 링크 또는 단일 provider 하나면 충분하다.
- `ai_requests` 테이블 하나: `id`, `user_id`, `created_at`, `input_bytes`, `output_bytes`, `model`, `status`, `idempotency_key`. 사용자별 일일 한도, 전체 비용 상한, 중복 실행 방지(`idempotency_key` 유니크 제약)를 이 하나로 전부 처리한다. RLS는 "본인 행만 select" 정도로 시작한다.

**M2 범위 밖 (M3로 유지)**
- 원문 파일, `SourceVersion.text`, finding 본문, 확정 스냅샷. **IndexedDB가 계속 단일 진실 원천이다.**
- private Storage bucket, 프로젝트 소유권 테이블, 공유·철회.

이렇게 나누면 M2의 마이그레이션은 테이블 1개이고, `docs/INFRASTRUCTURE.md:45`("데이터 모델과 마이그레이션을 어떤 첫 기능에 맞춰 최소화할 것인가?")에 대한 답이 된다.

**대안과 기각 사유.** 공유 비밀키 기반 테스터 허용목록은 더 싸지만 사용자별 비용 귀속이 불가능해 `ROADMAP.md:15`의 "사용자별 요청·동시 실행 제한"을 만족시키지 못한다. 권하지 않는다.

### 4.3 `INFRASTRUCTURE.md:44`의 질문에 대한 답: 서버가 무엇을 신뢰하지 않고 무엇을 재도출할 것인가

이것이 M2 설계에서 가장 중요한 지점이며, **F-6에서 발견한 해시 격차가 직접적인 제약이 된다.**

**서버가 신뢰하지 않을 것**: 클라이언트가 보내는 `sourceId`, `versionId`, `hash`, `review`, `startLine`/`endLine`. 이들은 전부 브라우저가 만든 값이며 서버 관점에서는 **불투명한 라벨**일 뿐이다. 그대로 되돌려 주기만 하고 어떤 판단의 근거로도 쓰지 않는다.

**서버가 스스로 도출할 것**:
1. 수신한 **정확한 바이트**에 대한 자체 SHA-256. `import.ts:68`의 `hash`와는 **다른 값이며 달라야 정상이다** — 후자는 BOM과 CRLF를 포함한 원본 파일의 해시이고, 서버가 받는 것은 정규화된 텍스트이기 때문이다(F-6). 이 두 값을 같은 이름으로 부르면 안 된다.
2. 수신 텍스트의 자체 줄 분할. 모델 응답의 근거 줄 번호는 **서버 자신의 분할에 대한 인덱스**여야 한다.
3. `input_bytes` 예산 검사를 클라이언트가 신고한 크기가 아니라 실제 수신 본문에 대해 수행.

**응답 형식의 핵심 설계**: 서버는 줄 번호만이 아니라 **인용 문자열 자체**를 함께 반환해야 한다. 그러면 클라이언트가 `createEvidence`(`review.ts:66`)와 `addFinding`(`:71`)의 기존 경로를 그대로 타고, `review.ts:52`의 `quoteAt(...) !== reference.quote` 검사가 **AI가 만든 근거에도 자동으로 적용된다**. 서버가 존재하지 않는 줄을 지목하거나 원문에 없는 문장을 인용하면 클라이언트에서 거부된다. 이미 구현되어 테스트된 불변 조건(`tests/core.test.ts:169-186`)이 M2의 방어선으로 재사용되는 구조이며, 새로 만들 것이 거의 없다. **이 재사용성이 M2 설계의 가장 큰 자산이다.**

### 4.4 권장 실행 순서

**0단계 (선행, M2 착수 전)** — `storage.ts:35`의 `schemaVersion === 1` 하드코딩을 마이그레이션 가능한 구조로 바꾸고, F-1의 복구 경로를 넣는다.
`docs/ROADMAP.md:20`은 M2에서 "생성 주체·generation ID·모델"을 구분하라고 요구하는데, `model.ts:36-43`의 `Finding`에는 그런 필드가 없다. 추가하려면 `schemaVersion` 상향이 불가피하고, 마이그레이션 없이 배포하면 **기존 사용자 전원이 F-1의 영구 차단 상태에 빠진다.** 이것이 F-1을 최고 심각도로 둔 이유다. 순수한 로컬 작업이며 계정·키가 필요 없다.

**1단계** — Supabase 프로젝트 생성, Auth 연결, `ai_requests` 테이블 1개, 라우트 없이 로그인/로그아웃만. 사용자의 계정 접근이 필요한 첫 시점이다.

**2단계 (M2의 실질적 첫 구현 단위)** — 다음을 **하나의 흐름**으로 닫는다. `ROADMAP.md:14`의 성공 기준과 일치한다.

> 사용자가 **한 자료의 한 줄 범위**를 선택하고 → 전송될 원문·제공자·예상 입력 크기를 **보고 나서** 명시적으로 전송하고 → 서버가 인증·예산·중복을 확인한 뒤 모델을 1회 호출하고 → **초안 finding 하나**가 인용문과 함께 돌아오고 → 클라이언트가 기존 `createEvidence`/`addFinding` 경로로 검증하며 → 화면에 **AI 초안**으로 표시되고 → 사용자가 편집하거나 확인해야만 `confirmed`가 된다.

이 단위 안에서 함께 처리할 것:
- `Finding`에 `origin: "human" | "ai"`, `generationId`, `model` 추가 (`model.ts:36-43`), `schemaVersion` → 2.
- **`review.ts:207`의 내보내기 문구를 같은 변경에서 반드시 수정한다.** 현재 값은 *"이 기록은 사용자가 원문을 검토하고 확정한 내용입니다. AI가 자동 생성하거나 타인에게 공유한 기록이 아닙니다."* — AI 초안이 들어오는 순간 **거짓이 된다**. `origin`에 따라 분기해야 하며, `Workspace.tsx:249`의 *"자료를 읽은 결과이며, AI가 생성한 해석은 포함하지 않습니다."*와 `:265`의 브리프 푸터도 같다. `ROADMAP.md:20`이 "화면·Markdown의 데이터 전송 및 생성 출처 설명을 함께 갱신한다"고 이미 적어 둔 항목이며, 이 지점을 놓치기 쉬우니 강조한다.
- 제공 자료 내 지시문을 실행 지시로 취급하지 않기 (`ROADMAP.md:21`) — 시스템 프롬프트에서 사용자 자료를 데이터로만 다루도록 경계 짓고, 이를 검증하는 테스트를 넣는다.

**3단계** — 실패 경로 검증: 키 없음(명시적 "준비되지 않음" 오류, `ARCHITECTURE.md:25`에 따라 mock 자동 전환 금지), timeout, 예산 초과, 모델이 존재하지 않는 줄을 지목한 경우, 중복 요청.

**M3는 그대로 둔다.** 원문 클라우드 저장·기기 간 복원·공유는 M2 완료 후 착수한다.

### 4.5 제품 가치에 대한 독립적 소견

`REVIEW_GUIDE.md:41`의 요청에 따라 순서를 독립 평가한다.

현재 M1의 실질 가치는 냉정히 보면 **"인용 무결성이 보증되는 메모장"**이다. 사용자가 직접 파일을 읽고 직접 줄을 고르고 직접 문장을 쓴다. 얻는 것은 원문 버전 고정과 변경 감지뿐이고, 이는 실무자가 "그 문서 어느 부분이었죠?"를 겪을 때만 값어치가 있다. `PRODUCT.md:4`가 약속한 "결정에 필요한 맥락을 모으고"의 **모으는 부분이 통째로 비어 있다.**

그럼에도 순서 자체는 옳다고 본다. 근거는 M2 설계에서 확인된 재사용성이다(4.3) — `review.ts`의 인용 검증 불변 조건이 이미 존재하기 때문에, AI가 만든 근거의 진위 검증이 **새 코드 없이 자동으로 적용된다.** AI를 먼저 만들었다면 "그럴듯한 인용을 지어내는 초안"을 잡느라 훨씬 오래 걸렸을 것이다. 기반을 먼저 깐 판단은 결과적으로 타당했다.

다만 **지금이 그 기반을 실제 가치로 전환해야 할 시점**이며, 더 미룰수록 검증되지 않은 가정 위에 코드가 쌓인다. 그래서 4.4의 2단계를 "한 범위 → 한 초안"이라는 최소 단위로 좁혔다. 여러 자료를 가로지르는 맥락 수집이나 관점 정렬은 이 최소 흐름이 실제 사용자에게 쓸모 있음을 확인한 다음에 넓힐 문제다.

---

## 5. 실행하지 못한 검사

이 환경은 저장소 추적 파일의 사본이며 읽기 전용 도구만 주어졌다. **아래 항목을 나는 하나도 실행하지 않았다.** 보고한 모든 결함은 코드 경로 추적으로 도출한 것이고, 재현 절차는 예측이다.

**실행하지 않은 명령**

```
npm ci          npm run check     npm run build
npm test        npm run test:e2e  npm run dev
npx playwright install chromium   npm audit
git status --short   git log   git diff
```

**수행하지 않은 확인**
- 브라우저에서 앱을 열지 않았다. UI 렌더링, 실제 파일 가져오기, 다운로드, 새로고침 복원, 다중 탭 동작, 모바일 레이아웃, 접근성을 직접 보지 않았다.
- IndexedDB의 실제 동작(할당량 임계, `onblocked` 타이밍, `structuredClone` 실패 조건)을 관찰하지 않았다.
- F-5의 성능 비용을 **측정하지 않았다**. 구조적 논거만 제시했다.
- GitHub·Vercel·Supabase에 접속하지 않았다. CI 실행 #34296128699, 배포 상태, 계정·키를 확인하지 않았다.
- `docs/screenshots/`의 이미지를 열지 않았다.
- `package-lock.json`의 의존성 트리와 취약점을 검토하지 않았다.
- `REVIEW_CONTEXT.md:11`이 "37e195a 이후 구현·테스트·의존성 변경 없음"이라 기록했으나, `.git`이 없어 **직접 대조하지 않았다.** 저자 기록을 그대로 인용한 것이다.

**기존 CI 기록과의 구분**

`STATUS.md:9-14`와 `README.md:15`의 검사 통과 기록은 **저자가 커밋 `37e195a`에서 실행한 결과**다. 나는 이를 재현하지 않았고 반증하지도 않았다. 테스트 개수(22개·4개)만 소스 파일에서 직접 세어 문서 서술과 일치함을 확인했다.

**남은 검증 공백**

F-1(손상 데이터), F-3(빈 줄 선택), F-4(할당량 초과)는 **실제 브라우저에서 1회씩 재현해 확인할 것을 권한다.** 각각 5분 내외의 수동 확인으로 판정할 수 있고, 세 건 모두 현재 자동화 테스트가 닿지 않는 영역이다. F-2(stale 확정본)는 `e2e/workspace.spec.ts:55` 직후에 검토본 탭에서 다운로드 버튼 부재를 단언하는 한 줄을 추가하면 회귀 테스트로 고정된다.