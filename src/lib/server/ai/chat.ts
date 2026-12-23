/**
 * Phase 5.3: the chat. A local model answers questions about Lars's finances by calling the
 * read-only tools of 5.1; it never sees the database otherwise. Conversations are kept.
 */
import { asc, desc, eq } from 'drizzle-orm';
import type { Db } from '../db';
import { chatMessages, chats } from '../db/schema';
import { newestDataDate } from '../services/netWorth';
import {
	chatCompletion,
	LlmError,
	type ChatMessage,
	type LlmConfig,
	type ToolCall,
	type ToolSpec
} from './llm';
import { callTool, inputSchema, TOOLS } from './tools';

export const MAX_TOOL_ROUNDS = 8;
/** Earlier turns sent along (user questions and final answers only). */
export const HISTORY_TURNS = 10;

export type ChatEvent =
	| { type: 'chat'; id: number; title: string }
	| { type: 'tool'; name: string; args: unknown }
	| { type: 'tool_done'; name: string; ok: boolean }
	| { type: 'text'; delta: string }
	| { type: 'done' }
	| { type: 'error'; message: string };

export const toolSpecs = (): ToolSpec[] =>
	TOOLS.map((t) => ({
		type: 'function',
		function: { name: t.name, description: t.description, parameters: inputSchema(t) }
	}));

export function systemPrompt(dataUntil: string, today: string) {
	return `You are Fynancer's assistant: you help Lars understand his own finances. He lives in Belgium; his banks are ING (main account), KBC (short-term savings for fun things), Keytrade (long-term savings, investments) and Hello Bank (business, kept apart). There is also a pension savings fund.

Today is ${today}. The newest imported data is from ${dataUntil}: treat that as "now" for periods like "this month" or "last quarter", and say so when a period isn't fully covered.

Rules:
- Get every figure from the tools. Never guess or invent numbers, transactions or names. If the tools don't have it, say that you don't know.
- Call "overview" first when you don't know the accounts or categories yet.
- Spending and income count only Lars's own part of shared costs; transfers between his own accounts are neither; business accounts are left out unless asked about.
- Answer in the language of the question (Dutch or English). Write amounts the Belgian way: € 1.234,56. Use dates like 3 december 2026 or 3 Dec 2026.
- Be short and concrete. Use a small markdown table when comparing several numbers. You can only read data, not change it; tell him where in the app to do things.`;
}

export async function listChats(db: Db) {
	return db.select().from(chats).orderBy(desc(chats.updatedAt)).limit(100);
}

export async function getChat(db: Db, id: number) {
	const [chat] = await db.select().from(chats).where(eq(chats.id, id));
	if (!chat) return null;
	const messages = await db
		.select()
		.from(chatMessages)
		.where(eq(chatMessages.chatId, id))
		.orderBy(asc(chatMessages.id));
	return { chat, messages };
}

export async function deleteChat(db: Db, id: number) {
	await db.delete(chats).where(eq(chats.id, id));
}

/** Earlier turns, compact: questions and final answers (tool traffic left out). */
function history(rows: (typeof chatMessages.$inferSelect)[]): ChatMessage[] {
	const turns: ChatMessage[] = [];
	for (const m of rows) {
		if (m.role === 'user') turns.push({ role: 'user', content: m.content ?? '' });
		else if (m.role === 'assistant' && m.content && !m.toolCalls)
			turns.push({ role: 'assistant', content: m.content });
	}
	// Keep the last N question/answer pairs.
	let users = 0;
	let start = turns.length;
	while (start > 0 && users < HISTORY_TURNS) {
		start--;
		if (turns[start].role === 'user') users++;
	}
	return turns.slice(start);
}

function parseArgs(tc: ToolCall): unknown {
	const a = tc.function.arguments?.trim();
	if (!a) return {};
	try {
		return JSON.parse(a);
	} catch {
		return { __invalid: a };
	}
}

/**
 * Answers one question in a chat (a new one when chatId is null), calling tools as the model
 * asks. Everything is stored as it happens; events stream to the page.
 */
export async function runChat(
	db: Db,
	cfg: LlmConfig,
	p: {
		chatId: number | null;
		question: string;
		onEvent: (e: ChatEvent) => void;
		signal?: AbortSignal;
		fetchImpl?: typeof fetch;
		now?: Date;
	}
): Promise<number> {
	const question = p.question.trim();
	let chatId = p.chatId;
	let earlier: ChatMessage[] = [];
	if (chatId) {
		const c = await getChat(db, chatId);
		if (!c) throw new LlmError('This conversation no longer exists.');
		earlier = history(c.messages);
	} else {
		const title = question.length > 60 ? question.slice(0, 57) + '…' : question;
		[{ id: chatId }] = await db.insert(chats).values({ title }).returning({ id: chats.id });
	}
	const [chat] = await db.select().from(chats).where(eq(chats.id, chatId!));
	p.onEvent({ type: 'chat', id: chatId!, title: chat.title });

	const save = (m: Omit<typeof chatMessages.$inferInsert, 'chatId'>) =>
		db.insert(chatMessages).values({ ...m, chatId: chatId! });
	await save({ role: 'user', content: question });
	await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId!));

	const now = p.now ?? new Date();
	const messages: ChatMessage[] = [
		{
			role: 'system',
			content: systemPrompt(await newestDataDate(db), now.toISOString().slice(0, 10))
		},
		...earlier,
		{ role: 'user', content: question }
	];
	const tools = toolSpecs();

	try {
		for (let round = 0; ; round++) {
			const last = round >= MAX_TOOL_ROUNDS;
			const r = await chatCompletion(cfg, {
				messages,
				tools: last ? undefined : tools,
				onText: (delta) => p.onEvent({ type: 'text', delta }),
				signal: p.signal,
				fetchImpl: p.fetchImpl
			});
			if (!r.toolCalls.length || last) {
				const content = r.content || "I couldn't find an answer.";
				await save({ role: 'assistant', content });
				break;
			}
			messages.push({ role: 'assistant', content: r.content || null, tool_calls: r.toolCalls });
			await save({ role: 'assistant', content: r.content || null, toolCalls: r.toolCalls });
			for (const tc of r.toolCalls) {
				const args = parseArgs(tc);
				p.onEvent({ type: 'tool', name: tc.function.name, args });
				const res =
					args && typeof args === 'object' && '__invalid' in args
						? { ok: false, text: 'The arguments were not valid JSON. Try again.' }
						: await callTool(db, tc.function.name, args);
				p.onEvent({ type: 'tool_done', name: tc.function.name, ok: res.ok });
				messages.push({
					role: 'tool',
					tool_call_id: tc.id,
					name: tc.function.name,
					content: res.text
				});
				await save({
					role: 'tool',
					content: res.text,
					toolCallId: tc.id,
					toolName: tc.function.name,
					isError: !res.ok
				});
			}
		}
		p.onEvent({ type: 'done' });
	} catch (e) {
		const message =
			(e as Error).name === 'AbortError' ? 'Stopped.' : (e as Error).message || 'Failed.';
		await save({ role: 'assistant', content: `⚠ ${message}` });
		p.onEvent({ type: 'error', message });
	}
	await db.update(chats).set({ updatedAt: new Date() }).where(eq(chats.id, chatId!));
	return chatId!;
}
