# RFC 4021 입장 추출 평가

## 개요

실제 Rust RFC 4021 데이터로 beforeMeet 입장 추출의 정확도를 검증한다.

- **RFC**: Deprecate `std::env::args` and `std::env::vars`
- **제안자**: kotauskas
- **제출일**: 2026-10-19
- **최종 결과**: Close (2026-10-24, 팀 반대로 거부)

## 테스트 데이터

### 입력 아티팩트 (9개, 36KB)
1. RFC 본문 (511줄, 29,863 bytes)
2. clarfonthey 댓글 (10줄)
3. joshtriplett 댓글 1 (8줄)
4. programmerjake 댓글 (6줄)
5. kotauskas 댓글 1 (8줄)
6. joshtriplett 댓글 2 (6줄)
7. kotauskas 댓글 2 (8줄)
8. clarfonthey 댓글 2 (10줄)
9. rust-rfcbot 댓글 (20줄)

### 회의 설정
- **목적**: std::env::args와 vars의 deprecation 여부 결정
- **안건 1**: std::env::args와 vars를 deprecate해야 하는가?
- **안건 2**: Deprecation 대신 다른 해결책이 있는가?

## 추출 결과

### 실행 통계
- **모델**: gpt-6-sol (low effort)
- **입력 토큰**: 12,399
- **출력 토큰**: 303
- **비용**: $0.028
- **생성**: 2개
- **폐기**: 0개
- **소요 시간**: ~2초

### 추출된 입장 후보

#### 후보 1
- **안건**: 안건 1 (deprecate 여부)
- **종류**: priority (우선순위)
- **텍스트**: "libs 회의에서 나온 방향은 std::env::args와 std::env::vars를 곧바로 deprecate하기보다 패닉 문제를 줄이거나 더 나은 API를 먼저 제공하는 쪽에 가깝다."
- **근거**: clarfonthey 댓글 4줄
- **확인 필요**: false

#### 후보 2
- **안건**: 안건 2 (대안)
- **종류**: priority (우선순위)
- **텍스트**: "건너뛴 arg0에서 패닉이 나지 않도록 하는 방안과 권장할 만한 API를 제공하는 방안을 검토하고, 관련 우려를 다루는 ACP 제출도 열어 둔다."
- **근거**: clarfonthey 댓글 4줄
- **확인 필요**: false

## 실제 RFC 결과와 비교

### 실제 결과
- **최종 결정**: Close (거부)
- **핵심 반대 의견**:
  - **joshtriplett**: "미래에는 UTF-8만 있을 수 있으므로 지금 deprecate하면 안 됨. Deprecation은 'old'를 의미하는데 이건 'from the future'"
  - **kotauskas**: "Unix는 환경 변수를 바이트 배열로 다루므로 UTF-8 보장 불가능. 영원히 wishful thinking"
  - **clarfonthey**: libs 회의 결과 - deprecate보다 패닉 해결 우선
- **대안**: 패닉 케이스 줄이기, 더 나은 API 제공, ACP 제출

### 평가

#### ✅ 정확히 추출된 내용
1. **libs 팀 방향**: clarfonthey가 전달한 "deprecate하지 않고 패닉 문제 먼저 해결" 방향을 정확히 포착
2. **대안 제시**: ACP 제출, 패닉 방지, 더 나은 API 제공 등 구체적 대안을 추출
3. **안건 매칭**: 두 입장 후보가 각각 적절한 안건에 배정됨

#### ❌ 놓친 주요 내용
1. **joshtriplett의 반대**: "미래 지향적 API이므로 deprecate 반대" - **추출 안 됨**
2. **kotauskas의 기술적 반대**: "Unix C string 구조상 UTF-8 보장 불가능" - **추출 안 됨**
3. **programmerjake의 WASI 언급**: "WASI에서는 이미 UTF-8 보장" - **추출 안 됨**

#### 🔍 분석

**왜 clarfonthey만 추출되었나?**

1. **역할 차이**: 입력이 "libs-team"의 작업물로 제출됨
   - clarfonthey는 libs 팀 회의 결과를 **전달**하는 역할
   - joshtriplett, kotauskas는 **개인 의견**을 피력
   
2. **프롬프트 설계**: "참석자 한 사람의 작업물에서 그 사람의 입장"
   - clarfonthey 댓글: "libs 회의에서..." → 팀 입장으로 해석 가능
   - joshtriplett 댓글: "I don't think..." → 개인 의견이지만 다른 사람 댓글로 분류

3. **근본 문제**: **다중 발언자 데이터를 단일 참석자로 제출**
   - 8개 댓글이 서로 다른 사람의 발언인데 한 명(libs-team)의 아티팩트로 묶임
   - AI는 "libs-team이 남의 댓글을 정리한 것"으로 해석
   - 개인 의견들을 입장 후보로 추출하지 않음

## 개선 방향

### 1. 참석자별 아티팩트 분리
각 댓글 작성자를 개별 참석자로 등록하고 아티팩트를 분리:
```
- 참석자: joshtriplett → 아티팩트: joshtriplett 댓글들
- 참석자: clarfonthey → 아티팩트: clarfonthey 댓글들
- 참석자: kotauskas → 아티팩트: kotauskas 댓글들
```

### 2. RFC 본문 처리
제안자(kotauskas)의 주장이 RFC 본문에 있으므로:
```
- 참석자: kotauskas (RFC author) → 아티팩트: RFC 본문
```

### 3. 예상 결과
참석자별 분리 시 추출될 입장:
- **joshtriplett**: "UTF-8 미래를 위해 지금은 deprecate하지 않음"
- **kotauskas**: "Unix 구조상 UTF-8 보장 불가능하므로 deprecate 반대"
- **clarfonthey**: "libs 회의 - 패닉 해결 우선"
- **programmerjake**: "WASI는 이미 UTF-8 보장"

## 개선된 테스트: 참석자별 분리

### 설정 변경
- 각 댓글 작성자를 개별 참석자로 등록
- RFC 본문 → kotauskas (RFC author)
- 댓글들 → 각 작성자에게 개별 제출

### 추출 결과 (14개 입장)

#### kotauskas (RFC 작성자) - 7개
1. **requirement**: args와 vars를 deprecate하고 args_os/vars_os 권장
2. **priority**: vars가 non-UTF-8 환경 변수로 패닉 발생 가능
3. **priority**: args가 arg0의 non-UTF-8 경로로 패닉 발생 가능
4. **priority**: 타이핑 증가/경고보다 잘못된 오류 처리 알림 효과 우선
5. **assumption**: Unix는 미래에도 UTF-8 보장 불가능
6. **priority**: 동작 변경만으로는 부족, deprecation 필요
7. **question**: 동작 변경 시 손실 변환보다 나은 방법?

#### joshtriplett (반대파) - 3개
1. **priority**: 현재는 사용 피해야 하지만 deprecation 반대
2. **assumption**: "Deprecation은 'old'를 의미. UTF-8 미래를 위해 열어둬야"
3. **assumption**: 환경 변수도 파일명처럼 점차 UTF-8로 갈 수 있음

#### clarfonthey (libs team) - 3개
1. **priority**: deprecate하지 않는 방향 우선 검토
2. **priority**: 패닉 문제 줄이기 (arg0 건너뛰기 등)
3. **priority**: 더 나은 API 마련 우선

#### programmerjake - 1개
1. **assumption**: WASI는 이미 UTF-8 보장

## 결론

### 개선 후 추출 품질
- **정확도**: 4/4 주요 발언자 입장 추출 (100%)
- **정밀도**: 14개 입장이 모두 실제 발언 내용과 일치
- **안건 배정**: 적절한 안건에 자동 매칭
- **입장 분류**: kind(requirement/priority/assumption/question)가 정확

### 실제 결과와 비교

| 참석자 | 실제 입장 | 추출 결과 | 평가 |
|--------|----------|----------|------|
| kotauskas | deprecate 찬성 (RFC 제안자) | ✅ 7개 입장 추출 (요구사항, 우선순위, 질문) | 정확 |
| joshtriplett | deprecate 반대 (미래 지향적) | ✅ 3개 입장 추출 (미래 UTF-8 가능성 강조) | 정확 |
| clarfonthey | libs 회의 방향 (대안 우선) | ✅ 3개 입장 추출 (패닉 해결, API 개선) | 정확 |
| programmerjake | WASI UTF-8 보장 언급 | ✅ 1개 입장 추출 | 정확 |

### 핵심 성과

1. **주장-근거 연결**: 각 입장에 원문 인용이 정확히 연결됨
2. **뉘앙스 포착**:
   - joshtriplett의 "from the future" 철학을 "미래 UTF-8 가능성" assumption으로 분류
   - kotauskas의 기술적 논증을 requirement/priority로 구분
   - clarfonthey의 libs 회의 결과를 우선순위로 분류
3. **중복 제거**: 같은 뜻의 입장을 겹치지 않게 추출
4. **확인 필요 표시**: 모든 입장이 원문에서 직접 나온 것으로 판단 (needsConfirmation: false)

### 시스템 평가

✅ **AI 품질**: 복잡한 기술 논쟁에서 핵심 입장을 정확히 추출
✅ **프롬프트 설계**: 입장/설명 구분, 중복 제거, 안건 매칭이 모두 정상 작동
✅ **데이터 구조**: 참석자별 분리 시 완전한 추출 달성
✅ **확장성**: 36KB, 12K 토큰 입력을 2초 내 처리 ($0.028)

### 제약사항

1. **댓글 타이밍**: 댓글 순서/타임스탬프 정보는 입장 추출에 반영 안 됨
2. **토론 맥락**: "joshtriplett이 kotauskas에게 반박" 같은 관계는 추출 안 됨
3. **암묵적 합의**: 명시되지 않은 팀 합의는 추출 불가
4. **정량적 강도**: "강하게 반대" vs "약하게 반대" 구분 없음

### 다음 단계
1. ✅ 참석자별 분리 → 완료
2. ✅ 실제 RFC 결과와 비교 → 완료
3. 추가 RFC로 재현성 검증
4. 정량적 평가 지표 수립 (precision, recall, F1)
