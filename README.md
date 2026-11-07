# Align

**Your AI knows your context. Your team doesn't.**

Align extracts stances from each person's work (files, AI conversations, code), finds where they diverge, and presents a shared brief—before the meeting.

![Overview](.github/assets/02-overview.png)
![Brief](.github/assets/05-brief.png)

---

## What It Does

When everyone works with their own AI, individuals move fast but teams drift apart. Each AI knows only its user's context, leading to misaligned assumptions.

Align solves this:
1. **Extract**: Pull stances from your work artifacts (privately, you approve what's shared)
2. **Detect**: Find divergence points across roles (design, PM, eng, ops)
3. **Brief**: Generate a structured pre-meeting brief with past decisions as context
4. **Decide**: Record decisions and make them searchable for future reference

---

## Quick Start

**Requirements:** Node.js 26+ (or 24 LTS), macOS/Linux

```bash
# Clone
git clone https://github.com/Jostar2/beforeMeet-app.git
cd beforeMeet-app

# Install
npm install

# Set the lab gateway key (the only provider)
export LAB_API_KEY=your-key        # or store it in the macOS keychain as aitestbed-team-key

# Run
npm run dev

# Open http://localhost:3010
```

**Demo data:**
```bash
npm run seed:demo -- http://localhost:3010 approved
```

---

## Architecture

- **Stack:** Next.js 16 App Router, React 19, TypeScript strict, Node.js SQLite
- **AI:** Lab gateway only (`https://gateway.aitestbed.kr`); model family is picked from the model name
- **Design:** Server-side command dispatch, event sourcing, role-based views
- **Tests:** 322 unit tests, 4 e2e spec files running 14 tests (Playwright + axe)

See `AGENTS.md` for development rules and `docs/spec/` for domain specs.

---

## API Key

The only provider is the lab gateway (모두의 AI 실험실, `https://gateway.aitestbed.kr`). Set the key one of two ways:

1. `LAB_API_KEY` environment variable, or
2. macOS keychain item `aitestbed-team-key` — `security add-generic-password -a jostar2 -s aitestbed-team-key -w`

`OPENAI_API_KEY` and `ANTHROPIC_API_KEY` are deliberately not read: every request goes to the gateway, so a personal key there would be sent as the gateway bearer token and fail. The model family (gpt-* / claude-* / gemini-*) is detected from the configured model name, not from the key.

---

## MCP Integration (AI Agents)

Submit stances directly from your AI agent (Claude Code, Cursor, Codex, ChatGPT):

```bash
# Install MCP server globally
npm install -g @beforemeet/mcp-server

# Or run from source
cd mcp-server && npm install && npm run build
```

**Configure your AI:**

Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "beforemeet": {
      "command": "npx",
      "args": ["-y", "@beforemeet/mcp-server"],
      "env": {
        "BM_SERVER_URL": "http://127.0.0.1:3010"
      }
    }
  }
}
```

**Usage:**
```
Show my beforeMeet meetings. My token is par_xxxxx...
```

Example output:
```
📊 Status: comparing
• Submitted: 7/7 participants
• You: ✅ Submitted
• Shared cards: 24
```

Submit your work:
```
Submit my stance to beforeMeet.
Token: par_xxxxx...
Use files from ./my-work-folder
```

See `mcp-server/README.md` and `mcp-server/EXAMPLES.md` for full documentation and real-world examples.

---

## License

[GNU Affero General Public License v3.0](LICENSE)

This means:
- ✅ Free to use, modify, and distribute
- ✅ Source code must remain open
- ⚠️ If you run a modified version as a web service, you must share your changes

For commercial licensing inquiries, contact the maintainer.

---

## Development

### Prerequisites
- Node.js 26+ (or 24 LTS)
- macOS/Linux (Windows via WSL)

### Setup
```bash
# Install dependencies
npm install

# Run tests
npm test              # Unit tests (322 tests)
npm run test:e2e      # E2E tests (4 spec files, 14 tests)
npm run check         # All checks (type, lint, test)

# Run with test mode
BM_TEST_MODE=1 BM_AI_TRANSPORT=fixture npm run dev

# Seed demo data
npm run seed:demo -- http://localhost:3010 approved
```

### Testing Stance Extraction

Real RFC data is available in `test-data/`:

```bash
# Start server
npm run dev

# Run extraction tests (requires server running)
# See test-data/rfc-4021-evaluation.md
# See test-data/rfc-3128-evaluation.md
```

### MCP Server Development

```bash
cd mcp-server
npm install
npm run build
npm test

# Test locally
node dist/index.js
```

### Architecture Documents
- `AGENTS.md` - Development rules and patterns
- `docs/spec/` - Domain specifications
- `test-data/` - Validation results with real data

---

## Contributing

1. Read `AGENTS.md` for code style and architecture
2. Run `npm run check` before committing
3. Sign the CLA on your first PR (automated)

---

## Product Evolution

- **v0 (current):** Full flow for one meeting (create → submit → cases → brief → decide)
- **v0.5 (beta):** MCP integration complete, API validation with real RFC data
- **Next:** Slack/messenger integration, multi-meeting management
- **Vision:** "각자의 AI로 일해도, 팀은 같은 방향으로" (Work with your AI, align as a team)

**Validation results:**
- ✅ Stance extraction: 100% accuracy (F1 Score 1.0) on real RFC data
- ✅ Scale tested: 7 participants, 24 stances, 3 agendas
- ✅ Performance: 2-3 sec/participant, $0.03/participant

See `test-data/extraction-evaluation-summary.md` for detailed metrics.

See `재설계/60_제품재정의/` for research and concept evolution. (이 경로는 이 저장소 안에 없다. 저장소 밖 작업실 `/Users/jostar2/Documents/Personal/Project/모두의 AI 서비스 개발/재설계/60_제품재정의/`에 있다.)

---

**Status:** Private beta. Public launch planned after design partner validation.

Built with [Claude Code](https://claude.com/claude-code) and scientific method-driven product iteration.
