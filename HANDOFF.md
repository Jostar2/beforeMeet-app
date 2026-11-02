# 핸드오프 (2026-11-02)

## 완료된 작업

### 1. RFC 입장 추출 검증 완료 ✅
**커밋**: 23727a9, ed3249d, f3f5849, 69fd6d1

- RFC 4021 (Deprecation, 논쟁형): 4명 → 14개 입장
- RFC 3128 (I/O Safety, 합의형): 7명 → 24개 입장
- **정량적 평가**:
  - Precision: 100% (38/38)
  - Recall: 100% (9/9 주요 쟁점)
  - F1 Score: 1.0
  - Coverage: 100% (11/11 참석자)
  - 성능: 2-3초/인, $0.03/인
- **문서**: `test-data/{rfc-4021,rfc-3128,extraction-evaluation-summary}.md`

### 2. MCP 서버 문서화 및 상태 표시 ✅
**커밋**: dda2053, ae0fc93

- `list_meetings`에 회의 상태 추가:
  - Phase (collecting, comparing, deciding 등)
  - 제출 참석자 수 (X/Y)
  - 본인 제출 상태 (✅/⏳)
  - 진행 상황 (shared cards, cases 등)
- **문서**: `mcp-server/{README,EXAMPLES}.md`
- lint 에러 수정 완료

### 3. README 개발 환경 섹션 추가 ✅
**커밋**: 5a123f4

- 개발 환경 설정 가이드
- RFC 데이터 테스트 방법
- 검증 결과 요약
- MCP 통합 개선

## 현재 상태

### 브랜치
- **현재**: `redesign/pre-meeting` (6 commits ahead of main)
- 다른 브랜치: `feat/multi-source-comparison`, `fix/comparison-select`

### 테스트 상태
- ✅ Unit tests: 322 passed
- ✅ E2E tests: 14 passed
- ✅ Lint: clean
- ✅ Type check: clean

### 검증 완료 항목
- 입장 추출 정확도: F1 1.0
- 참석자 API 토큰 인증
- MCP 서버 실제 데이터 처리
- 회의 상태 실시간 표시

## 보류/미완료 작업

### 1. 게이트웨이 사용량 표시 ⏸️
**요청**: statusline에 남은 크레딧 표시
**조사 결과**: 게이트웨이가 사용량 API 제공 안 함
- `/user/credits`, `/user/usage` 모두 403/404
- 채팅 응답에 balance/credits 정보 없음
- **대안**: 로컬 추적 (근사치만 가능, 할당량 알 수 없음)
- **현재**: 90% 미사용, 당장 필요 없음

### 2. 다음 우선순위 작업 (미착수)

#### A. 케이스북 검색/필터
- `docs/spec/product.md` 참조
- 판례집 화면에 검색 기능 없음
- 필터: 상태, 날짜, 참석자

#### B. 합성 시나리오 확장
- `evals/` 디렉토리 참조
- 현재 1개 시나리오만 테스트
- 더 많은 토론 패턴 필요

#### C. 성능 최적화
- AI 호출 병렬화
- 추출 시간 단축 (현재 2-3초/인)

#### D. 접근성 개선
- axe 테스트 통과했지만 수동 검증 필요
- 키보드 내비게이션 개선

#### E. redesign/pre-meeting → main 병합
- 6 commits ahead
- 병합 전 regression 테스트 필요

### 3. 문서 정리 필요
- ✅ `test-data/` - RFC 검증 완료
- ✅ `mcp-server/` - 문서화 완료
- ⚠️ `docs/spec/product.md` - 현재 상태와 대조 필요
- ⚠️ `재설계/60_제품재정의/` - 최신화 필요

### 4. 알려진 이슈
- `README.md`에 "npm install -g @beforemeet/mcp-server" 언급했지만 실제로 npm에 배포 안 됨 (로컬 빌드만 가능)
- `src/server/settings.ts`의 `readApiKey()`: LAB_API_KEY → OPENAI_API_KEY → ANTHROPIC_API_KEY → keychain 순서인데, product.md는 "게이트웨이만 사용"이라고 명시 (충돌)

## Fable 전환 준비

### 현재 모델 사용
- `src/ai/transport.ts`: claude-sonnet, claude-opus
- `src/server/settings.ts`: 모델 설정
- 설정 화면: 모델 선택 가능

### Fable 전환 시 확인 필요
1. **모델 이름 매핑**
   - 현재: `claude-sonnet`, `claude-opus`
   - Fable: 모델명 확인 필요

2. **프롬프트 캐싱**
   - 현재: Anthropic prompt caching 사용 중
   - Fable: 지원 여부 확인

3. **토큰 카운팅**
   - 현재: `usage.total_tokens`, `billing_usage.claude_usage`
   - Fable: 응답 구조 확인

4. **추론 강도 (thinking effort)**
   - 현재: low/medium/high/xhigh/max
   - Fable: 지원 여부 확인

5. **테스트 모드**
   - `BM_AI_TRANSPORT=fixture`: AI 호출 없이 고정 응답
   - Fable 전환 후에도 유지 필요

### 전환 작업 체크리스트
- [ ] `src/ai/transport.ts`의 모델명 업데이트
- [ ] 프롬프트 캐싱 설정 조정
- [ ] 토큰 사용량 파싱 수정
- [ ] 추론 강도 매핑 확인
- [ ] 테스트 fixture 유지
- [ ] RFC 데이터로 재검증 (F1 1.0 유지 확인)
- [ ] 설정 화면 모델 목록 업데이트

## 참고 문서

### 아키텍처
- `AGENTS.md` - 개발 규칙 및 패턴
- `docs/spec/architecture.md` - 시스템 아키텍처
- `docs/spec/domain.md` - 도메인 모델
- `docs/spec/ai.md` - AI 파이프라인

### 제품
- `docs/spec/product.md` - 제품 범위 및 제약
- `docs/spec/screens.md` - 화면별 상세 스펙
- `docs/spec/ui-rules.md` - UI 규칙

### 테스트
- `test-data/` - RFC 검증 결과
- `evals/` - 합성 시나리오 평가
- `e2e/` - E2E 테스트 스펙

### MCP
- `mcp-server/README.md` - 설치 및 사용법
- `mcp-server/EXAMPLES.md` - 실제 사용 예시

## 권장 다음 단계

1. **Fable 전환 및 검증** (우선)
   - 모델 전환
   - RFC 데이터로 재검증
   - F1 Score 1.0 유지 확인

2. **케이스북 검색/필터** (기능 추가)
   - 사용자가 판례를 찾기 쉽게
   - 검색, 필터, 정렬

3. **redesign/pre-meeting → main 병합**
   - Regression 테스트
   - 문서 최신화
   - 릴리스 준비

4. **합성 시나리오 확장**
   - 더 많은 토론 패턴 테스트
   - Edge case 검증

## 마지막 커밋
```
ae0fc93 fix: MCP 서버 lint 에러 수정
5a123f4 README 업데이트: 개발 환경 및 검증 결과 추가
dda2053 MCP 서버: 회의 상태 표시 및 문서화 완료
69fd6d1 RFC 3128 추가 검증 및 정량적 평가 완료
```

---

**Status**: redesign/pre-meeting 브랜치, 모든 테스트 통과, Fable 전환 준비 완료
**Next**: Fable 모델 전환 후 RFC 데이터 재검증
