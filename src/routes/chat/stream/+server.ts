import { error } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { llmConfig } from '$lib/server/ai/config';
import { llmConfigured } from '$lib/server/ai/llm';
import { runChat, type ChatEvent } from '$lib/server/ai/chat';
import type { RequestHandler } from './$types';

/** Answers one question as a stream of server-sent events (see ChatEvent). */
export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.authenticated) error(401);
	const cfg = llmConfig();
	if (!llmConfigured(cfg)) error(400, 'No AI model is set up.');
	const body = (await request.json().catch(() => ({}))) as { chatId?: number; question?: string };
	const question = String(body.question ?? '').slice(0, 4000);
	if (!question.trim()) error(400, 'Ask a question.');

	const encoder = new TextEncoder();
	const stream = new ReadableStream({
		async start(controller) {
			const send = (e: ChatEvent) => {
				try {
					controller.enqueue(encoder.encode(`data: ${JSON.stringify(e)}\n\n`));
				} catch {
					/* the browser went away */
				}
			};
			try {
				await runChat(db(), cfg, {
					chatId: body.chatId ? Number(body.chatId) : null,
					question,
					onEvent: send,
					signal: request.signal
				});
			} catch (e) {
				send({ type: 'error', message: (e as Error).message });
			}
			try {
				controller.close();
			} catch {
				/* already closed */
			}
		}
	});
	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			'X-Accel-Buffering': 'no'
		}
	});
};
