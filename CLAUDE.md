# beforeMeet

[AGENTS.md](AGENTS.md)를 먼저 읽는다. 명세는 `docs/spec/`에 있다.

- AI 호출은 로컬에 로그인된 공식 Claude Code 구독 CLI(`ClaudeCliTransport`, `claude -p`)로만 수행하며 외부 게이트웨이나 상용 API 키를 쓰지 않는다.
- 코드·문서를 수정한 뒤에는 `npm run check`와 `npm run check:ssot`으로 정본 일관성과 테스트(앱 + `mcp-server`)를 함께 검증한다.
- 검토를 맡으면 기존 결론을 추인하지 않는다. 발견 사항은 심각도, 파일·행, 재현 또는 검증 방법, 영향, 최소 수정안 순서로 쓰고, 현재 결함과 v0 범위 밖 항목을 구분한다.
