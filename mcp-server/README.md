# BeforeMeet MCP Server

MCP (Model Context Protocol) server that lets AI agents submit stances to BeforeMeet directly from your workspace.

## What It Does

When you're working with Claude Code, Cursor, Codex, or ChatGPT, you can tell your AI:

> "Submit my stance to beforeMeet using files in ./design-docs"

The AI will:
1. Read the files with its **own** file-reading tool (you approve that access in the host)
2. Pass their contents to `submit_stance`
3. beforeMeet extracts your position

The MCP server never touches your file system. It accepts file **contents**, not paths, so
whatever the host asks you before reading files still applies. Text files only, 1 MiB per file,
up to 20 files per call.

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
Read the files in ./my-work-folder and submit them.
Message: "Initial design proposal based on user research"
```

Because the agent reads the files itself, it can also pick a subset ("just the three .md files"),
skip large binaries, or summarize a folder first. If you ask it to submit a PDF or an image, it
will be rejected — this tool takes text only.

### Get brief

Get the synthesized brief after cases are triaged:

```
Get the brief from my beforeMeet meeting. Token: par_xxxxx...
```

📚 **See [EXAMPLES.md](EXAMPLES.md) for detailed real-world usage examples with actual RFC data.**

## Tools

- `list_meetings`: List your meetings (requires participant token)
- `submit_stance`: Submit stance from file contents the agent has already read (text only)
- `get_brief`: Get brief after cases are triaged

## Privacy

- The server keeps only what it needs for the meeting: your stance cards and, for each candidate,
  the quoted evidence lines (at most 20 lines / 2000 characters).
- **File contents are deleted on the beforeMeet server when you submit.** The database overwrites
  the rows and the freed pages (`secure_delete` + `VACUUM`), so the text is not recoverable from the
  database file. Copies in backups, snapshots or the filesystem journal are outside that guarantee.
  After submitting you can see which files you sent (name, line count) but not their text, and you
  cannot re-run extraction on them without uploading again.
- The MCP server reads no files and writes nothing to disk. It holds no key beyond the token you pass.

## Environment

- `BM_SERVER_URL`: BeforeMeet server URL (default: http://127.0.0.1:3010)

## Status

**Beta**: API integration complete. All tools work with real BeforeMeet server.

- ✅ Authentication (HMAC token validation)
- ✅ View meetings and participants
- ✅ Submit stance (artifact contents + goal card)
- ✅ Get meeting brief
- ✅ Error handling with clear messages

## License

AGPL-3.0 (same as BeforeMeet)
