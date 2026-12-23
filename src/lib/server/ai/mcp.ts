/**
 * Phase 5.2: the tools of 5.1 as an MCP server (Streamable HTTP, stateless: a fresh server
 * per request, JSON responses). Mounted at /mcp behind a bearer token (MCP_TOKEN).
 */
import { timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Db } from '../db';
import { callTool, inputSchema, TOOLS } from './tools';

export const MCP_INSTRUCTIONS =
	'Read-only access to Lars\'s personal finances in Fynancer (Belgian bank accounts, amounts in euros). Call "overview" first: the newest data date is "now" for every figure. Business accounts are not personal; transfers between own accounts are neither income nor spending.';

export function createMcpServer(db: Db) {
	const server = new Server(
		{ name: 'fynancer', version: '1.0.0' },
		{ capabilities: { tools: {} }, instructions: MCP_INSTRUCTIONS }
	);
	server.setRequestHandler(ListToolsRequestSchema, async () => ({
		tools: TOOLS.map((t) => ({
			name: t.name,
			description: t.description,
			inputSchema: inputSchema(t) as { type: 'object' },
			annotations: { readOnlyHint: true, openWorldHint: false }
		}))
	}));
	server.setRequestHandler(CallToolRequestSchema, async (req) => {
		const r = await callTool(db, req.params.name, req.params.arguments ?? {});
		return { content: [{ type: 'text', text: r.text }], isError: !r.ok };
	});
	return server;
}

/** True when the request carries the configured token. */
export function mcpAuthorized(request: Request, token: string | undefined): boolean {
	if (!token) return false;
	const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '');
	if (!m) return false;
	const a = Buffer.from(m[1].trim());
	const b = Buffer.from(token);
	return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleMcp(db: Db, request: Request): Promise<Response> {
	const server = createMcpServer(db);
	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: undefined,
		enableJsonResponse: true
	});
	await server.connect(transport);
	try {
		return await transport.handleRequest(request);
	} finally {
		// Stateless: nothing to keep once the response is built.
		void server.close();
	}
}
