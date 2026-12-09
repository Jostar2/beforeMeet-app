# 브랜드 출처

승인 마스터: 저장소 밖 `../repo/brand/2026-09-context-identity/identity.json`, identity `2026-09-context-identity-r2-original-outline`.

- coral #E75746, ink #2D3239, paper #F7F6F1.
- 원래 본문 강조색은 #B94336. 2026-11-16 웹 개편에서는 주 행동 #C44535(흰 글자 대비 4.94:1), 링크·작은 강조 글자 #B43B2C를 사용했고, **Consumer Apple Craft v4.1** 기준에서는 역할을 분리한다:
  - **Apple Blue**: 상호작용 주 행동(채움 주 버튼 `--cta` #0071E3 · 흰 글자 4.70:1, 밝은 면 위 강조 글자 `--cta-text` #0066CC · 5.07:1 이상, 포커스 고리).
  - **Warm Brand Coral**: 브랜드 정체성(로고 SVG #E75746, 촉각적 3D 매트 클레이 오브제 `public/images/3d/*.webp`, `"갈림"` 라벨 `--coral-text` #B43B2C / `--coral-wash` #FFF0EB).
  - 로고의 coral #E75746은 그대로 보존하며, 적용 규칙은 `docs/spec/ui-rules.md` 15절을 따른다.
- quoted 심볼과 기존 02의 가벼운 원본 윤곽선 워드마크를 보존한다.
- `public/brand`의 SVG와 `src/ui/brand/BrandWordmark.tsx`, `src/ui/brand/BrandSymbol.tsx`는 마스터에서 생성된 승인 자산의 복사본이다. 곡선을 새로 그리지 않는다.
- UI 폰트는 시스템 글꼴(`-apple-system`, SF Pro KR, Apple SD Gothic Neo) 우선에 Pretendard 가변(`public/fonts/PretendardVariable.woff2`, SIL OFL 1.1)을 더하며 `public/fonts/Pretendard-LICENSE.txt`를 함께 배포한다(E4 6차). UI 폰트는 로고 워드마크의 대체 서체가 아니다.
