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

# Set API key (one of these)
export LAB_API_KEY=your-key        # Lab gateway (default)
export OPENAI_API_KEY=your-key     # Or OpenAI
export ANTHROPIC_API_KEY=your-key  # Or Anthropic

# Run
npm run dev

# Open http://localhost:3000
```

**Demo data:**
```bash
npm run seed:demo -- http://localhost:3000 approved
```

---

## Architecture

- **Stack:** Next.js 16 App Router, React 19, TypeScript strict, Node.js SQLite
- **AI:** Works with lab gateway (default), OpenAI, or Anthropic APIs
- **Design:** Server-side command dispatch, event sourcing, role-based views
- **Tests:** 322 unit tests, 14 e2e specs (Playwright + axe)

See `AGENTS.md` for development rules and `docs/spec/` for domain specs.

---

## Bring Your Own API Key

Set one of these environment variables (checked in order):

1. `LAB_API_KEY` — Lab gateway (모두의 AI 실험실, default until Dec 2026)
2. `OPENAI_API_KEY` — OpenAI-compatible endpoint
3. `ANTHROPIC_API_KEY` — Anthropic API

The system auto-detects the model family from the configured model name.

---

## MCP Integration (AI Agents)

Submit stances directly from your AI agent (Claude Code, Cursor, Codex, ChatGPT):

```bash
# Install MCP server
cd mcp-server && npm install && npm run build
```

**Configure your AI:**

Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`):
```json
{
  "mcpServers": {
    "beforemeet": {
      "command": "node",
      "args": ["/path/to/beforeMeet/mcp-server/dist/index.js"]
    }
  }
}
```

**Usage:**
```
Submit my stance to beforeMeet.
Token: par_xxxxx...
Use files from ./my-work-folder
```

See `mcp-server/README.md` for full documentation.

---

## License

[GNU Affero General Public License v3.0](LICENSE)

This means:
- ✅ Free to use, modify, and distribute
- ✅ Source code must remain open
- ⚠️ If you run a modified version as a web service, you must share your changes

For commercial licensing inquiries, contact the maintainer.

---

## Contributing

1. Read `AGENTS.md` for code style and architecture
2. Run `npm run check` before committing
3. Sign the CLA on your first PR (automated)

---

## Product Evolution

- **v0 (current):** Full flow for one meeting (create → submit → cases → brief → decide)
- **Next:** MCP connector for AI agents, Slack/messenger integration
- **Vision:** "각자의 AI로 일해도, 팀은 같은 방향으로" (Work with your AI, align as a team)

See `재설계/60_제품재정의/` for research and concept evolution.

---

**Status:** Private beta. Public launch planned after design partner validation.

Built with [Claude Code](https://claude.com/claude-code) and scientific method-driven product iteration.
