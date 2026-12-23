import { error } from '@sveltejs/kit';
import { config } from '$lib/server/config';
import { db } from '$lib/server/db/client';
import { handleMcp, mcpAuthorized } from '$lib/server/ai/mcp';
import type { RequestHandler } from './$types';

/** MCP over Streamable HTTP (5.2). Off unless MCP_TOKEN is set; never uses the login cookie. */
const handle: RequestHandler = async ({ request }) => {
	const token = config().MCP_TOKEN;
	if (!token) error(404, 'Not found');
	if (!mcpAuthorized(request, token)) {
		return new Response(JSON.stringify({ error: 'unauthorized' }), {
			status: 401,
			headers: { 'Content-Type': 'application/json', 'WWW-Authenticate': 'Bearer' }
		});
	}
	return handleMcp(db(), request);
};

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
