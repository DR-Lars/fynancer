/**
 * Client for an OpenAI-compatible chat API (Ollama's /v1, llama.cpp server, LM Studio, vLLM…).
 * Only `fetch`; streaming via server-sent events. Tool calls are collected from the stream.
 */

export interface LlmConfig {
	/** e.g. http://drodysseus:11434/v1 */
	baseUrl?: string;
	model?: string;
	embedModel?: string;
	apiKey?: string;
}

export const llmConfigured = (c: LlmConfig) => !!c.baseUrl && !!c.model;

export class LlmError extends Error {}

export interface ToolCall {
	id: string;
	type: 'function';
	function: { name: string; arguments: string };
}

export type ChatMessage =
	| { role: 'system' | 'user'; content: string }
	| { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
	| { role: 'tool'; content: string; tool_call_id: string; name?: string };

export interface ToolSpec {
	type: 'function';
	function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface CompletionResult {
	content: string;
	toolCalls: ToolCall[];
}

const headers = (c: LlmConfig) => ({
	'Content-Type': 'application/json',
	...(c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {})
});

const url = (c: LlmConfig, path: string) => c.baseUrl!.replace(/\/+$/, '') + path;

/** Node's fetch only says "fetch failed": the real reason (ENOTFOUND, ECONNREFUSED…) is the cause. */
export function unreachable(c: LlmConfig, e: unknown): LlmError {
	const cause = (e as { cause?: { code?: string; message?: string } }).cause;
	const why = cause?.code ?? cause?.message ?? (e as Error).message;
	const hint =
		cause?.code === 'ENOTFOUND' || cause?.code === 'EAI_AGAIN'
			? ' (the host name does not resolve from here; try its IP address)'
			: cause?.code === 'ECONNREFUSED'
				? ' (nothing listens there; is Ollama started with OLLAMA_HOST=0.0.0.0?)'
				: '';
	return new LlmError(`The model server at ${c.baseUrl} cannot be reached: ${why}${hint}`);
}

/** Removes <think>…</think> blocks some models put in their answer. */
export function stripThinking(text: string): string {
	return text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trimStart();
}

async function check(res: Response) {
	if (res.ok) return;
	const body = (await res.text()).slice(0, 300);
	throw new LlmError(`The model server answered ${res.status}: ${body || res.statusText}`);
}

/**
 * One chat completion, streamed. `onText` gets the visible answer as it comes (thinking left
 * out). Returns the full text and any tool calls.
 */
export async function chatCompletion(
	c: LlmConfig,
	p: {
		messages: ChatMessage[];
		tools?: ToolSpec[];
		temperature?: number;
		onText?: (delta: string) => void;
		signal?: AbortSignal;
		fetchImpl?: typeof fetch;
	}
): Promise<CompletionResult> {
	if (!llmConfigured(c)) throw new LlmError('No AI model is set up (AI_BASE_URL, AI_MODEL).');
	let res: Response;
	try {
		res = await (p.fetchImpl ?? fetch)(url(c, '/chat/completions'), {
			method: 'POST',
			headers: headers(c),
			signal: p.signal,
			body: JSON.stringify({
				model: c.model,
				messages: p.messages,
				...(p.tools?.length ? { tools: p.tools } : {}),
				temperature: p.temperature ?? 0.2,
				stream: true
			})
		});
	} catch (e) {
		if ((e as Error).name === 'AbortError') throw e;
		throw unreachable(c, e);
	}
	await check(res);
	if (!res.body) throw new LlmError('The model server sent no answer.');

	let raw = '';
	let shown = 0;
	const calls = new Map<number, ToolCall>();
	const emit = () => {
		// Only pass on text that is surely outside a <think> block.
		const visible = stripThinking(raw);
		const open = raw.lastIndexOf('<think>') > raw.lastIndexOf('</think>');
		if (!open && visible.length > shown) {
			p.onText?.(visible.slice(shown));
			shown = visible.length;
		}
	};

	const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
	let buf = '';
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		buf += value;
		let nl: number;
		while ((nl = buf.indexOf('\n')) >= 0) {
			const line = buf.slice(0, nl).trim();
			buf = buf.slice(nl + 1);
			if (!line.startsWith('data:')) continue;
			const data = line.slice(5).trim();
			if (data === '[DONE]') continue;
			let chunk: {
				choices?: {
					delta?: {
						content?: string | null;
						tool_calls?: {
							index?: number;
							id?: string;
							function?: { name?: string; arguments?: string };
						}[];
					};
				}[];
				error?: { message?: string };
			};
			try {
				chunk = JSON.parse(data);
			} catch {
				continue;
			}
			if (chunk.error) throw new LlmError(chunk.error.message ?? 'The model failed.');
			const delta = chunk.choices?.[0]?.delta;
			if (!delta) continue;
			if (delta.content) {
				raw += delta.content;
				emit();
			}
			for (const tc of delta.tool_calls ?? []) {
				const i = tc.index ?? calls.size;
				const cur = calls.get(i) ?? {
					id: tc.id ?? `call_${i}`,
					type: 'function' as const,
					function: { name: '', arguments: '' }
				};
				if (tc.id) cur.id = tc.id;
				if (tc.function?.name) cur.function.name += tc.function.name;
				if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
				calls.set(i, cur);
			}
		}
	}
	emit();
	return { content: stripThinking(raw).trim(), toolCalls: [...calls.values()] };
}

/** Embeddings for a batch of texts (5.4). */
export async function embed(
	c: LlmConfig,
	texts: string[],
	fetchImpl: typeof fetch = fetch
): Promise<number[][]> {
	if (!c.baseUrl || !c.embedModel)
		throw new LlmError('No embedding model is set up (AI_BASE_URL, AI_EMBED_MODEL).');
	let res: Response;
	try {
		res = await fetchImpl(url(c, '/embeddings'), {
			method: 'POST',
			headers: headers(c),
			body: JSON.stringify({ model: c.embedModel, input: texts })
		});
	} catch (e) {
		throw unreachable(c, e);
	}
	await check(res);
	const body = (await res.json()) as { data: { index: number; embedding: number[] }[] };
	return [...body.data].sort((a, b) => a.index - b.index).map((d) => d.embedding);
}
