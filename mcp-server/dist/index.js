#!/usr/bin/env node
/**
 * BeforeMeet MCP Server
 *
 * AI 에이전트(Claude, Codex, Cursor, ChatGPT)에서 beforeMeet에 입장을 제출하고 브리프를 읽습니다.
 *
 * 도구:
 * - list_meetings: 내 회의 및 안건 목록 조회
 * - submit_stance: 호스트가 읽어 넘긴 파일 내용 및 안건별 답변/카드로 입장 제출
 * - get_brief: 게시된 사전 브리프 조회
 *
 * 이 서버는 파일 시스템을 읽지 않는다. 파일을 고르고 읽는 일은 호스트 에이전트의 Read 도구가 하며,
 * 그때 호스트의 파일 읽기 권한 확인이 개입한다.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, } from '@modelcontextprotocol/sdk/types.js';
import { buildStancePayload, formatBriefMarkdown, resolveStanceRequestBody, } from './payload.js';
const server = new Server({
    name: 'beforemeet-mcp-server',
    version: '0.1.0',
}, {
    capabilities: {
        tools: {},
    },
});
const BM_URL = (process.env.BM_SERVER_URL || 'http://127.0.0.1:3010').replace(/\/+$/, '');
const FETCH_TIMEOUT_MS = 15_000;
server.setRequestHandler(ListToolsRequestSchema, async () => {
    return {
        tools: [
            {
                name: 'list_meetings',
                description: 'List my meeting status and agenda items (requires participant link token)',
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
                description: 'Submit your stance with agenda responses and/or text artifacts you have already read. ' +
                    'This server does not read the file system; use your Read tool first and pass text content only (no secrets or PII).',
                inputSchema: {
                    type: 'object',
                    properties: {
                        token: {
                            type: 'string',
                            description: 'Participant link token',
                        },
                        artifacts: {
                            type: 'array',
                            description: 'Optional text files to attach (max 20 files, 1 MiB each). Raw contents are purged upon submission.',
                            items: {
                                type: 'object',
                                properties: {
                                    name: { type: 'string', description: 'File name, e.g. "api-proposal.md"' },
                                    content: { type: 'string', description: 'Full UTF-8 text content of the file' },
                                    kind: {
                                        type: 'string',
                                        enum: ['doc', 'code', 'config', 'design-note', 'ai-chat', 'other'],
                                        description: 'Optional. Guessed from the extension when omitted.',
                                    },
                                },
                                required: ['name', 'content'],
                            },
                        },
                        responses: {
                            type: 'array',
                            description: 'Recommended: Direct answers per agenda item (use agenda IDs from list_meetings).',
                            items: {
                                type: 'object',
                                properties: {
                                    agendaId: { type: 'string', description: 'Agenda ID (e.g. agd_...)' },
                                    thought: { type: 'string', description: 'Current thought on this agenda (1-1000 chars)' },
                                    blocker: { type: 'string', description: 'Optional decision needed / blocker (max 200 chars)' },
                                },
                                required: ['agendaId', 'thought'],
                            },
                        },
                        goal: {
                            type: 'string',
                            description: 'Your understanding of the meeting goal (used when submitting stance cards without agenda responses).',
                        },
                        cards: {
                            type: 'array',
                            description: 'Optional explicit stance cards.',
                            items: {
                                type: 'object',
                                properties: {
                                    agendaId: { type: ['string', 'null'] },
                                    kind: { type: 'string', enum: ['requirement', 'constraint', 'priority', 'assumption', 'question', 'goal'] },
                                    text: { type: 'string' },
                                },
                                required: ['agendaId', 'kind', 'text'],
                            },
                        },
                        message: {
                            type: 'string',
                            description: 'Optional summary message to include with submission',
                        },
                    },
                    required: ['token'],
                },
            },
            {
                name: 'get_brief',
                description: 'Get the published pre-meeting brief (sections: goal, owner, decide, inform, aligned, pending, precedents)',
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
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {
        if (name === 'list_meetings') {
            const { token } = args;
            const response = await fetch(`${BM_URL}/api/participant`, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            if (!response.ok) {
                throw new Error(`API error: ${response.status} ${await response.text()}`);
            }
            const data = await response.json();
            if (!data.meetings || data.meetings.length === 0) {
                return {
                    content: [{ type: 'text', text: '✓ Connected to beforeMeet\n\nNo meetings found.' }],
                };
            }
            const meeting = data.meetings[0];
            const viewResponse = await fetch(`${BM_URL}/api/view`, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
            });
            let statusText = `✓ Connected to beforeMeet\n\nMeeting: ${meeting.title}\nMeeting ID: ${meeting.meetingId}\nParticipant ID: ${meeting.participantId}`;
            if (viewResponse.ok) {
                const viewData = await viewResponse.json();
                const { readiness, me, agenda } = viewData.view;
                if (readiness) {
                    const { phase, submitted, participants } = readiness;
                    statusText += `\n\n📊 Status: ${phase}`;
                    statusText += `\n• Submitted: ${submitted}/${participants} participants`;
                    statusText += `\n• You: ${me.submitted ? '✅ Submitted' : '⏳ Not submitted yet'}`;
                }
                if (Array.isArray(agenda) && agenda.length > 0) {
                    statusText += `\n\n📋 Agenda:`;
                    for (const item of agenda) {
                        statusText += `\n• [${item.id}] ${item.question}`;
                    }
                }
            }
            statusText += `\n\nOpen in browser: ${BM_URL}/p/${token}`;
            return { content: [{ type: 'text', text: statusText }] };
        }
        if (name === 'submit_stance') {
            const { token, artifacts: inputs, message, goal, cards, responses } = args;
            const payload = buildStancePayload({ artifacts: inputs, message, goal, cards, responses });
            const requestBody = resolveStanceRequestBody(payload);
            const response = await fetch(`${BM_URL}/api/participant/stance`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify(requestBody),
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
                const errMsg = typeof errorData?.error === 'object' ? errorData.error?.message : errorData?.error;
                throw new Error(`Failed to submit stance: ${errMsg || response.statusText}`);
            }
            await response.json();
            const names = payload.artifacts.map((a) => a.name).join(', ') || '(none)';
            const chars = payload.artifacts.reduce((sum, a) => sum + a.content.length, 0);
            return {
                content: [
                    {
                        type: 'text',
                        text: `✓ Stance submitted successfully\n\n` +
                            `Files: ${names}\n` +
                            `Size: ${chars} characters\n` +
                            (payload.responses ? `Agenda responses: ${payload.responses.length}\n\n` : '\n') +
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
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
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
            const data = (await response.json());
            const briefText = formatBriefMarkdown(data.brief, `${BM_URL}/p/${token}`);
            return {
                content: [{ type: 'text', text: briefText }],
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
