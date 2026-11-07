#!/usr/bin/env node
/**
 * BeforeMeet MCP Server
 *
 * AI 에이전트(Claude, Codex, Cursor, ChatGPT)에서 beforeMeet에 입장을 제출합니다.
 *
 * 도구:
 * - list_meetings: 내 회의 목록
 * - submit_stance: 호스트가 읽어 넘긴 파일 내용으로 입장 제출
 * - get_brief: 브리프 받기
 *
 * 이 서버는 파일 시스템을 읽지 않는다. 파일을 고르고 읽는 일은 호스트 에이전트의 Read 도구가 하며,
 * 그때 호스트의 파일 읽기 권한 확인이 개입한다. 여기서 경로를 직접 읽으면 그 확인을 건너뛰게 된다.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import { buildStancePayload } from './payload.js';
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
                description: 'Submit a stance from file contents you have already read. This server does not read the file system; ' +
                    'use your own Read tool to read the files, then pass name and content for each one (text files only, 1 MiB each, up to 20).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        token: {
                            type: 'string',
                            description: 'Participant link token',
                        },
                        artifacts: {
                            type: 'array',
                            description: 'Files to submit, one entry per file. Text files only (.md .txt .json .ts ...).',
                            items: {
                                type: 'object',
                                properties: {
                                    name: { type: 'string', description: 'File name, e.g. "api-proposal.md"' },
                                    content: { type: 'string', description: 'Full text content of the file' },
                                    kind: {
                                        type: 'string',
                                        enum: ['doc', 'code', 'config', 'design-note', 'ai-chat', 'other'],
                                        description: 'Optional. Guessed from the extension when omitted.',
                                    },
                                },
                                required: ['name', 'content'],
                            },
                        },
                        message: {
                            type: 'string',
                            description: 'Optional message to include with submission',
                        },
                    },
                    required: ['token', 'artifacts'],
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
            const { token, artifacts: inputs, message } = args;
            // 호스트가 읽어 넘긴 내용만 받는다. 여기서 파일 시스템을 읽지 않는다.
            const payload = buildStancePayload({ artifacts: inputs, message });
            // API 호출로 입장 제출
            const response = await fetch(`${BM_URL}/api/participant/stance`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`,
                },
                body: JSON.stringify(payload),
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
            const names = payload.artifacts.map((a) => a.name).join(', ');
            const chars = payload.artifacts.reduce((sum, a) => sum + a.content.length, 0);
            return {
                content: [
                    {
                        type: 'text',
                        text: `✓ Stance submitted successfully\n\n` +
                            `Files: ${names}\n` +
                            `Size: ${chars} characters\n\n` +
                            `The beforeMeet server keeps only your submitted cards and the quoted evidence lines. ` +
                            `File contents are deleted on the server when you submit.\n\n` +
                            `View your submission: ${BM_URL}/p/${token}`,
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
