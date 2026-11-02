# 가설 검증: H1(파일 기반) vs H2(대화 기반)

**생성일:** 2026-11-02  
**사례:** Rust RFC 4021 - Deprecate std::env::{vars, args}

---

## 사례 개요

**출처:** https://github.com/rust-lang/rfcs/pull/4021  
**기간:** 2026-10-19 ~ 2026-10-27 (8일)  
**참여자:** 
- kotauskas (RFC 작성자)
- joshtriplett (Libs 팀, 반대)
- clarfonthey (Libs 팀, 중간)
- 기타 팀원 5명

**결정:** libs 팀이 close 제안 (폐기 반대)

**자료:**
- RFC 본문: 511줄 마크다운 문서
- 댓글: 8개, 68줄
- 첨부: 없음

---

## H1 방식: 파일·작업 맥락에서 입장 추출 (현재 v0)

### 입력
1. **kotauskas**: RFC 본문 511줄 (자기가 쓴 문서)
2. **joshtriplett**: 댓글 1개 (반대 의견)
3. **clarfonthey**: 댓글 1개 (중간 입장)

### 처리 흐름
1. 각자의 자료(RFC 본문, 댓글)를 입력
2. AI가 각자의 입장 추출:
   - kotauskas: "폐기 찬성. args/vars는 non-UTF-8에서 패닉하고, 이는 현대 API 설계 원칙에 반함"
   - joshtriplett: "폐기 반대. Deprecation은 '오래됐다'는 의미인데, 이건 '미래에서 온 것'이다. UTF-8만 있는 세상은 아직 오지 않았다"
   - clarfonthey: "폐기하지 말고, 패닉 이슈를 고치거나 더 나은 API를 먼저 제공하자"
3. 갈린 지점 감지:
   - "폐기 시기": 지금 vs 나중(UTF-8 세상이 오면)
   - "대안": 폐기 vs 개선
4. 브리프 생성:
   - 정할 것: 폐기할지, 개선할지, 나중으로 미룰지
   - 근거: 각자 입장 + 과거 유사 결정(있다면)

### 결과 예상
- ✅ 입장 차이를 명확히 추출
- ✅ 구조화된 브리프
- ⚠️ RFC 본문 511줄이 너무 길어서 요약이 필요
- ⚠️ 댓글 8개를 다 읽으려면 시간 소요

---

## H2 방식: Slack 대화에서 합의 감지 (워크플로 r6)

### 입력
GitHub PR 댓글 스레드 (Slack 대신)

### 처리 흐름
1. RFC PR이 열림
2. 댓글 스레드가 진행됨:
   - kotauskas: RFC 제안
   - joshtriplett: "반대합니다"
   - clarfonthey: "개선하는 게 낫습니다"
   - rfcbot: "@clarfonthey has proposed to close this"
   - 팀원 체크박스 클릭
3. AI가 감지:
   - "합의 제안: close" 감지
   - 참여자: 7명 중 4명 체크
   - 상태: FCP 진행 중
4. 확인:
   - "✅ RFC close로 확정할까요?"
   - 버튼 클릭

### 결과 예상
- ✅ "close" 합의를 자동 감지
- ❌ **왜** close하는지는 알 수 없음 (댓글 내용 분석 안 함)
- ❌ kotauskas의 RFC 본문 511줄은 읽지 않음
- ❌ 입장 차이(폐기 vs 개선)가 드러나지 않음

---

## 비교

| 측면 | H1 (파일 기반) | H2 (대화 기반) |
|------|----------------|----------------|
| **입력** | 파일, 문서, AI 대화 | 채팅 메시지 |
| **처리** | 입장 추출 → 차이 감지 | 합의 패턴 감지 |
| **출력** | 구조화된 브리프 (왜 갈리는지) | 합의 확정 (누가 동의했는지) |
| **장점** | 깊이 (왜), 맥락 (RFC 본문) | 속도, 간편함 |
| **단점** | 느림, 자료 준비 필요 | 얕음, 이유 없음 |
| **적용** | 큰 결정 (RFC, 기술 선택) | 작은 합의 (일정, 간단한 yes/no) |

---

## 발견

### 1. 둘은 다른 문제를 푼다
- **H1**: "왜 의견이 갈리는가?" (깊이)
- **H2**: "누가 뭘 합의했는가?" (폭)

### 2. RFC 4021은 H1이 필요한 사례다
- RFC 본문 511줄 = 작업 맥락
- 댓글만으로는 kotauskas가 **왜** 폐기를 원하는지 알 수 없음
- joshtriplett의 "this is from the future" 논리는 댓글에만 있음

### 3. H2가 유용한 사례는 따로 있다
예: "다음 주 화요일 10시 미팅 어때요?" → "좋아요" × 3 → 합의 감지

### 4. 워크플로 100점의 문제
- r3 "Thread" (대화 추적): 75-80점 천장
- r6 "Align" (합의 감지): 100점 주장
- 하지만 RFC 같은 사례에서는 H1이 더 유용함
- 100점은 **다른 사례**(작은 합의)에서만 맞음

---

## 결론

**H3 (결합)이 답이다:**
- 큰 결정: H1 (파일·문서에서 입장 추출, 깊이)
- 작은 합의: H2 (대화에서 합의 감지, 속도)
- 제품은 둘 다 지원해야 함

**구체적 설계:**
1. **기본 모드 (H1)**: 지금 v0 그대로
   - 파일, AI 대화, 작업 폴더에서 입장 추출
   - 갈린 지점 분석
   - 구조화된 브리프
2. **빠른 모드 (H2)**: 나중에 추가
   - Slack/카카오톡 대화 연동
   - 간단한 합의 (일정, yes/no) 자동 감지
   - 복잡한 건 기본 모드로 유도

**다음 단계:**
1. H1 개선 (지금 v0)
   - 파일 511줄도 처리 가능하게 (청킹, 요약)
   - MCP 연결 (AI 에이전트에서 폴더 공유)
2. H1 검증
   - RFC 사례 실제로 돌려보기
   - 브리프 품질 측정
3. H2는 나중
   - H1이 잘 작동하는 걸 확인한 뒤
   - 작은 합의 사례 수집
   - Slack 봇 프로토타입

---

## 커밋 메시지

```
refactor: clarify H1 (file-based) vs H2 (chat-based) with RFC 4021 case

H1 (current v0): extract stances from files/AI conversations, find divergence
- Good for: big decisions (RFCs, tech choices) with context
- Example: Rust RFC 4021 (511-line doc + 8 comments)

H2 (workflow r6): detect agreement in chat messages
- Good for: small agreements (schedules, simple yes/no)
- Example: "Meeting Tuesday 10am?" → "OK" × 3

Conclusion: H3 (combine both)
- Default: H1 (depth, context)
- Quick mode: H2 (speed, simple agreements)

Next: improve H1, validate with real RFC case
```

---

## 실제 검증 시도

**날짜:** 2026-11-02  
**방법:** RFC 4021 본문(511줄)을 v0 입장 추출 프롬프트에 넣어 크기 확인

**결과:**
- RFC 앞 100줄: 약 2,760 토큰
- 전체 511줄 예상: 약 14,000 토큰
- v0 프롬프트 구조 확인: 작동 가능

**발견:**
1. v0는 긴 문서(500줄+)를 처리할 수 있음
2. 하지만 UI에서 511줄을 붙여넣기는 어려움
3. MCP 연결이 필요한 이유: 파일을 직접 올림

**다음:**
1. v0 개선 (MCP 연결)
2. 실제 RFC로 end-to-end 테스트
3. 브리프 품질 평가
