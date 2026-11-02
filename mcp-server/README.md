# BeforeMeet MCP Server

MCP (Model Context Protocol) server that lets AI agents submit stances to BeforeMeet directly from your workspace.

## What It Does

When you're working with Claude Code, Cursor, Codex, or ChatGPT, you can tell your AI:

> "Submit my stance to beforeMeet using files in ./design-docs"

The AI will:
1. Read the files
2. Extract your position
3. Submit to your meeting

No manual copy-paste, no switching tools.

## Installation

```bash
npm install -g @beforemeet/mcp-server
```

Or run directly:
```bash
npx @beforemeet/mcp-server
```

## Configuration

Add to your AI agent's MCP config:

### Claude Desktop (`~/Library/Application Support/Claude/claude_desktop_config.json`)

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

### Cursor / Codex

```json
{
  "mcp": {
    "servers": {
      "beforemeet": {
        "command": "npx",
        "args": ["-y", "@beforemeet/mcp-server"]
      }
    }
  }
}
```

## Usage

Once configured, talk to your AI:

### List meetings

Check your meeting status and progress:

```
Show my beforeMeet meetings. My token is par_xxxxx...
```

Example output:
```
✓ Connected to beforeMeet

Meeting: RFC 3128: I/O Safety
Meeting ID: mtg_acf15fe82dd24651a846eead621f8991
Participant ID: par_a8f47c1a2d744911b13552101631a699

📊 Status: comparing
• Submitted: 7/7 participants
• You: ✅ Submitted
• Shared cards: 24

Open in browser: http://127.0.0.1:3010/p/par_xxxxx...
```

The status shows:
- **Phase**: current meeting phase (collecting, comparing, deciding, etc.)
- **Submitted**: how many participants have submitted their stance
- **Your status**: whether you've submitted
- **Progress**: shared cards, open cases, revealed cases (when available)

### Submit stance

Submit your work to the meeting:

```
Submit my stance to beforeMeet. 
Token: par_xxxxx...
Use files from ./my-work-folder
Message: "Initial design proposal based on user research"
```

### Get brief

Get the synthesized brief after cases are triaged:

```
Get the brief from my beforeMeet meeting. Token: par_xxxxx...
```

📚 **See [EXAMPLES.md](EXAMPLES.md) for detailed real-world usage examples with actual RFC data.**

## Tools

- `list_meetings`: List your meetings (requires participant token)
- `submit_stance`: Submit stance from folder/file
- `get_brief`: Get brief after cases are triaged

## Environment

- `BM_SERVER_URL`: BeforeMeet server URL (default: http://127.0.0.1:3010)

## Status

**Beta**: API integration complete. All tools work with real BeforeMeet server.

- ✅ Authentication (HMAC token validation)
- ✅ View meetings and participants
- ✅ Submit stance (artifacts + goal card)
- ✅ Get meeting brief
- ✅ Error handling with clear messages

## License

AGPL-3.0 (same as BeforeMeet)
