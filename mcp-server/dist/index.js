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
            // TODO: API 호출로 회의 목록 가져오기
            return {
                content: [
                    {
                        type: 'text',
                        text: `Connected to ${BM_URL}\nToken: ${token.slice(0, 20)}...\n\n회의 목록 API는 아직 구현되지 않았습니다.\n대신 참석자 링크로 직접 접속하세요: ${BM_URL}/p/${token}`,
                    },
                ],
            };
        }
        if (name === 'submit_stance') {
            const { token, path, message } = args;
            // 파일/폴더 읽기
            const content = readPath(path);
            // TODO: API 호출로 입장 제출
            return {
                content: [
                    {
                        type: 'text',
                        text: `입장 제출 준비 완료\n경로: ${path}\n내용: ${content.length} chars\n메시지: ${message || '(없음)'}\n\n입장 제출 API는 아직 구현되지 않았습니다.\n수동으로 제출하려면: ${BM_URL}/p/${token}`,
                    },
                ],
            };
        }
        if (name === 'get_brief') {
            const { token } = args;
            // TODO: API 호출로 브리프 가져오기
            return {
                content: [
                    {
                        type: 'text',
                        text: `브리프 조회 준비\n토큰: ${token.slice(0, 20)}...\n\n브리프 조회 API는 아직 구현되지 않았습니다.\n직접 확인하려면: ${BM_URL}/p/${token}`,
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
