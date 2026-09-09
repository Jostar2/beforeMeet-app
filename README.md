# beforeMeet

흩어진 작업 자료를 원문 근거와 함께 검토하고, 대화 전에 함께 볼 맥락을 만드는 작업 공간.

새 실제 개발 저장소: **Jostar2/beforeMeet-app**. 기존 `Jostar2/BeforeMeet`과 기존 Vercel 서비스는 보존합니다.

## 현재 개발 단위

M1은 실제 UTF-8 MD/TXT·폴더 가져오기, 정확한 읽기 범위, 원문 줄 인용, 사람의 검토와 Markdown 내보내기를 구현합니다. 원문과 검토 기록은 **이 브라우저의 IndexedDB**에 저장하며 서버에 업로드하지 않습니다. 다른 기기로 동기화되지 않으며 사이트 데이터 삭제 시 지워집니다.

AI 자동 생성·GitHub 연결·문서 변환·계정 및 팀 공유는 이후 단계입니다. 현재 동작으로 가장하지 않습니다.

## 실행

Node.js 22 또는 24, npm을 사용합니다.

```sh
npm ci
npm run dev
```

개발 앱은 http://localhost:3010 입니다. 기존 앱의 포트와 별개입니다. M1에는 환경변수나 API 키가 필요하지 않습니다.

```sh
npm run check
npm run build
npx playwright install chromium
npm run test:e2e
```

## 문서

- [제품 정의와 완료 기준](docs/PRODUCT.md)
- [모듈 구조와 불변 조건](docs/ARCHITECTURE.md)
- [단계별 로드맵](docs/ROADMAP.md)
- [현재 진행 상태](docs/STATUS.md)
- [기존 프로젝트와 분리한 이유](docs/decisions/0001-separate-repository.md)
- [첫 개발 단위의 저장 선택](docs/decisions/0002-local-first-milestone.md)
- [승인 브랜드](docs/BRAND.md)

애플리케이션 및 브랜드 자산의 권리는 프로젝트 소유자에게 있습니다. 포함한 SUIT 폰트의 별도 라이선스는 public/fonts/SUIT-LICENSE.txt를 확인하세요.
