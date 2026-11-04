#!/usr/bin/env node
/**
 * BeforeMeet MCP Server
 *
 * AI 에이전트(Claude, Codex, Cursor, ChatGPT)에서 beforeMeet에 입장을 제출합니다.
 *
 * 도구:
 * - list_meetings: 내 회의 목록
 * - submit_stance: 폴더 또는 파일에서 입장 추출 후 제출
 * - get_brief: 브리프 받기
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
const server = new Server({
    name: 'beforemeet-mcp-server',
    version: '0.1.0',
}, {
    capabilities: {
        tools: {},
    },
});
// BeforeMeet 서버 URL (환경변수 또는 기본값)
const BM_URL = process.env.BM_SERVER_URL || 'http://127.0.0.1:3010';
/**
 * 도구 목록
 */
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'list_meetings',
                description: 'List my meetings (requires participant link token)',
                inputSchema: {
                    type: 'object',
                    properties: {
                        token: {
                            type: 'string',
                            description: 'Participant link token (from beforeMeet invitation)',
                        },
                    },
                    required: ['token'],
                },
            },
            {
                name: 'submit_stance',
                description: 'Submit stance from folder or file. Reads files, extracts stance, and submits to beforeMeet.',
                inputSchema: {
                    type: 'object',
                    properties: {
                        token: {
                            type: 'string',
                            description: 'Participant link token',
                        },
                        path: {
                            type: 'string',
                            description: 'Folder or file path to submit as stance material',
                        },
                        message: {
                            type: 'string',
                            description: 'Optional message to include with submission',
                        },
                    },
                    required: ['token', 'path'],
                },
            },
            {
                name: 'get_brief',
                description: 'Get brief from meeting (after cases are triaged)',
                inputSchema: {
                    type: 'object',
                    properties: {
                        token: {
                            type: 'string',
                            description: 'Participant link token',
                        },
                    },
                    required: ['token'],
                },
            },
        ],
    };
});
/**
 * 폴더 또는 파일을 읽어서 내용 반환
 */
function readPath(path, maxFiles = 20, maxSize = 100_000) {
    const stat = statSync(path);
    if (stat.isFile()) {
        const content = readFileSync(path, 'utf8');
        if (content.length > maxSize) {
            return content.slice(0, maxSize) + `\n... (truncated, total ${content.length} chars)`;
        }
        return content;
    }
    if (stat.isDirectory()) {
        const files = readdirSync(path, { recursive: false, withFileTypes: true })
            .filter(f => f.isFile() && !f.name.startsWith('.'))
            .slice(0, maxFiles)
            .map(f => {
            const fullPath = join(path, f.name);
            const rel = relative(path, fullPath);
            const content = readFileSync(fullPath, 'utf8').slice(0, 10_000);
            return `=== ${rel} ===\n${content}`;
        });
        return files.join('\n\n');
    }
    throw new Error('Path must be a file or directory');
}
/**
 * 도구 실행
 */
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
        if (name === 'list_meetings') {
            const { token } = args;
            const response = await fetch(`${BM_URL}/api/participant`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
            });
            if (!response.ok) {
                throw new Error(`API error: ${response.status} ${await response.text()}`);
            }
            const data = await response.json();
            if (!data.meetings || data.meetings.length === 0) {
                return {
                    content: [
                        {
                            type: 'text',
                            text: '✓ Connected to beforeMeet\n\nNo meetings found.',
                        },
                    ],
                };
            }
            const meeting = data.meetings[0];
            // view API로 상세 정보 가져오기
            const viewResponse = await fetch(`${BM_URL}/api/view`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
            });
            let statusText = `✓ Connected to beforeMeet\n\nMeeting: ${meeting.title}\nMeeting ID: ${meeting.meetingId}\nParticipant ID: ${meeting.participantId}`;
            if (viewResponse.ok) {
                const viewData = await viewResponse.json();
                const { readiness, me } = viewData.view;
                if (readiness) {
                    const { phase, submitted, participants } = readiness;
                    statusText += `\n\n📊 Status: ${phase}`;
                    statusText += `\n• Submitted: ${submitted}/${participants} participants`;
                    statusText += `\n• You: ${me.submitted ? '✅ Submitted' : '⏳ Not submitted yet'}`;
                    // 안건별 진행 상황
                    if (readiness.agendas && readiness.agendas.length > 0) {
                        const totalSharedCards = readiness.agendas.reduce((sum, a) => sum + a.sharedCards, 0);
                        const totalCasesOpen = readiness.agendas.reduce((sum, a) => sum + a.casesOpen, 0);
                        const totalCasesRevealed = readiness.agendas.reduce((sum, a) => sum + a.casesRevealed, 0);
                        if (totalSharedCards > 0) {
                            statusText += `\n• Shared cards: ${totalSharedCards}`;
                        }
                        if (totalCasesOpen > 0) {
                            statusText += `\n• Open cases: ${totalCasesOpen}`;
                        }
                        if (totalCasesRevealed > 0) {
                            statusText += `\n• Revealed cases: ${totalCasesRevealed}`;
                        }
                    }
                }
            }
            statusText += `\n\nOpen in browser: ${BM_URL}/p/${token}`;
            return {
                content: [
                    {
                        type: 'text',
                        text: statusText,
                    },
                ],
            };
        }
        if (name === 'submit_stance') {
            const { token, path, message } = args;
            // 파일/폴더 읽기
            const content = readPath(path);
            // API 호출로 입장 제출
            const response = await fetch(`${BM_URL}/api/participant/stance`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify({
                    artifacts: [
                        {
                            name: path.split('/').pop() || 'artifact',
                            kind: 'doc',
                            content,
                        },
                    ],
                    message: message || '',
                }),
            });
            if (!response.ok) {
                const text = await response.text();
                let errorData;
                try {
                    errorData = JSON.parse(text);
                }
                catch {
                    throw new Error(`Failed to submit stance: ${response.status} ${text}`);
                }
                throw new Error(`Failed to submit stance: ${errorData.error?.message || errorData.error || response.statusText}`);
            }
            await response.json();
            return {
                content: [
                    {
                        type: 'text',
                        text: `✓ Stance submitted successfully\n\nFile: ${path}\nSize: ${content.length} characters\n\nView your submission: ${BM_URL}/p/${token}`,
                    },
                ],
            };
        }
        if (name === 'get_brief') {
            const { token } = args;
            const response = await fetch(`${BM_URL}/api/participant/brief`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                },
            });
            if (!response.ok) {
                if (response.status === 404) {
                    return {
                        content: [
                            {
                                type: 'text',
                                text: `Brief not ready yet. The meeting may be in an earlier phase.\n\nCheck status: ${BM_URL}/p/${token}`,
                            },
                        ],
                    };
                }
                throw new Error(`API error: ${response.status} ${await response.text()}`);
            }
            const data = await response.json();
            const brief = data.brief;
            // Format brief content
            let briefText = `# Meeting Brief\n\n`;
            if (brief.current) {
                briefText += `## Summary\n${brief.current.summary || '(No summary)'}\n\n`;
                if (brief.current.items && brief.current.items.length > 0) {
                    briefText += `## Items\n`;
                    brief.current.items.forEach((item, i) => {
                        briefText += `\n### ${i + 1}. ${item.title}\n`;
                        if (item.description)
                            briefText += `${item.description}\n`;
                        if (item.positions && item.positions.length > 0) {
                            briefText += `\n**Positions:**\n`;
                            item.positions.forEach((pos) => {
                                briefText += `- ${pos.participant}: ${pos.stance}\n`;
                            });
                        }
                    });
                }
            }
            briefText += `\n\nFull view: ${BM_URL}/p/${token}`;
            return {
                content: [
                    {
                        type: 'text',
                        text: briefText,
                    },
                ],
            };
        }
        throw new Error(`Unknown tool: ${name}`);
    }
    catch (error) {
        return {
            content: [
                {
                    type: 'text',
                    text: `Error: ${error instanceof Error ? error.message : String(error)}`,
                },
            ],
            isError: true,
        };
    }
});
async function main() {
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('BeforeMeet MCP server running on stdio');
}
main().catch(console.error);
