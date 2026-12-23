import { redirect } from '@sveltejs/kit';
import { db } from '$lib/server/db/client';
import { llmConfig } from '$lib/server/ai/config';
import { llmConfigured, type ToolCall } from '$lib/server/ai/llm';
import { deleteChat, getChat, listChats } from '$lib/server/ai/chat';
import type { Actions, PageServerLoad } from './$types';

export interface ShownMessage {
	role: 'user' | 'assistant';
	content: string;
	tools: { id: string; name: string; args: string; ok: boolean }[];
}

export const load: PageServerLoad = async ({ url }) => {
	const cfg = llmConfig();
	const id = Number(url.searchParams.get('id')) || null;
	const current = id ? await getChat(db(), id) : null;

	// For the page: questions, answers, and the tool calls that led to each answer.
	const shown: ShownMessage[] = [];
	let pending: ShownMessage['tools'] = [];
	for (const m of current?.messages ?? []) {
		if (m.role === 'user') {
			shown.push({ role: 'user', content: m.content ?? '', tools: [] });
			pending = [];
		} else if (m.role === 'assistant' && m.toolCalls) {
			for (const tc of m.toolCalls as ToolCall[])
				pending.push({ id: tc.id, name: tc.function.name, args: tc.function.arguments, ok: true });
		} else if (m.role === 'tool') {
			const t = pending.find((x) => x.id === m.toolCallId);
			if (t && m.isError) t.ok = false;
		} else if (m.role === 'assistant') {
			shown.push({ role: 'assistant', content: m.content ?? '', tools: pending });
			pending = [];
		}
	}

	return {
		configured: llmConfigured(cfg),
		model: cfg.model ?? null,
		chats: await listChats(db()),
		chatId: current?.chat.id ?? null,
		title: current?.chat.title ?? null,
		messages: shown
	};
};

export const actions: Actions = {
	delete: async ({ request, url }) => {
		const id = Number((await request.formData()).get('id'));
		await deleteChat(db(), id);
		if (Number(url.searchParams.get('id')) === id) redirect(303, '/chat');
		return { deleted: id };
	}
};
