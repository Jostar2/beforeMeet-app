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
```
Show my beforeMeet meetings. My token is par_xxxxx...
```

### Submit stance
```
Submit my stance to beforeMeet. 
Token: par_xxxxx...
Use files from ./my-work-folder
Message: "Initial design proposal based on user research"
```

### Get brief
```
Get the brief from my beforeMeet meeting. Token: par_xxxxx...
```

## Tools

- `list_meetings`: List your meetings (requires participant token)
- `submit_stance`: Submit stance from folder/file
- `get_brief`: Get brief after cases are triaged

## Environment

- `BM_SERVER_URL`: BeforeMeet server URL (default: http://127.0.0.1:3010)

## Status

**Alpha**: Core tools work, API integration in progress.

Currently returns placeholder responses. Full API integration coming soon.

## License

AGPL-3.0 (same as BeforeMeet)
