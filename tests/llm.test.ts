import { describe, expect, it } from 'vitest';
import { chatCompletion, embed, stripThinking } from '../src/lib/server/ai/llm';
import { renderMarkdown } from '../src/lib/markdown';

const sse = (chunks: unknown[]) =>
	(async () =>
		new Response(
			chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n',
			{ status: 200, headers: { 'Content-Type': 'text/event-stream' } }
		)) as unknown as typeof fetch;

const cfg = { baseUrl: 'http://llm.test/v1', model: 'm', embedModel: 'e' };

describe('chatCompletion', () => {
	it('streams the answer without the thinking part', async () => {
		const seen: string[] = [];
		const r = await chatCompletion(cfg, {
			messages: [{ role: 'user', content: 'hi' }],
			onText: (d) => seen.push(d),
			fetchImpl: sse([
				{ choices: [{ delta: { content: '<think>hmm' } }] },
				{ choices: [{ delta: { content: ' still</think>Hello' } }] },
				{ choices: [{ delta: { content: ' Lars' } }] }
			])
		});
		expect(r).toEqual({ content: 'Hello Lars', toolCalls: [] });
		expect(seen.join('')).toBe('Hello Lars');
	});

	it('collects tool calls sent in pieces', async () => {
		const r = await chatCompletion(cfg, {
			messages: [{ role: 'user', content: 'x' }],
			fetchImpl: sse([
				{
					choices: [
						{
							delta: {
								tool_calls: [{ index: 0, id: 'a', function: { name: 'overview', arguments: '' } }]
							}
						}
					]
				},
				{
					choices: [
						{
							delta: {
								tool_calls: [
									{ index: 1, id: 'b', function: { name: 'forecast', arguments: '{"mo' } }
								]
							}
						}
					]
				},
				{
					choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: 'nths":2}' } }] } }]
				}
			])
		});
		expect(r.toolCalls.map((t) => [t.id, t.function.name, t.function.arguments])).toEqual([
			['a', 'overview', ''],
			['b', 'forecast', '{"months":2}']
		]);
	});

	it('reports server errors and missing setup', async () => {
		const bad = (async () =>
			new Response('model not found', { status: 404 })) as unknown as typeof fetch;
		await expect(chatCompletion(cfg, { messages: [], fetchImpl: bad })).rejects.toThrow(
			/404: model not found/
		);
		await expect(chatCompletion({}, { messages: [] })).rejects.toThrow(/AI_BASE_URL/);
	});

	it('strips an unfinished thinking block', () => {
		expect(stripThinking('<think>a</think>b')).toBe('b');
		expect(stripThinking('<think>still going')).toBe('');
	});
});

describe('embed', () => {
	it('returns vectors in input order', async () => {
		const f = (async () =>
			Response.json({
				data: [
					{ index: 1, embedding: [2] },
					{ index: 0, embedding: [1] }
				]
			})) as unknown as typeof fetch;
		expect(await embed(cfg, ['a', 'b'], f)).toEqual([[1], [2]]);
	});
});

describe('renderMarkdown', () => {
	it('never lets HTML or script links through', () => {
		const html = renderMarkdown(
			'**€ 5** <img src=x onerror=alert(1)> [x](javascript:alert(1)) [ok](/budgets)\n\n<script>1</script>'
		);
		expect(html).toContain('<strong>€ 5</strong>');
		expect(html).not.toMatch(/<img|<script|javascript:/);
		expect(html).toContain('<a href="/budgets">ok</a>');
	});
});

import { parsePicks, AI_MAX_CONFIDENCE } from '../src/lib/server/ai/categorize';
import { embeddingText } from '../src/lib/server/ai/embeddings';
import { embedText, EMBED_FLOOR, EMBED_FULL } from '../src/lib/server/services/similarity';

describe('AI categorisation helpers', () => {
	it('reads the JSON answer, fenced or not, and caps confidence', () => {
		const picks = parsePicks(
			'Sure!\n```json\n[{"id": 1, "categoryId": 5, "confidence": 0.95, "reason": "shop"}, {"id": "2", "categoryId": null}]\n```'
		);
		expect(picks).toEqual([
			{ id: 1, categoryId: 5, confidence: AI_MAX_CONFIDENCE, reason: 'shop' },
			{ id: 2, categoryId: null, confidence: 0, reason: null }
		]);
		expect(() => parsePicks('no idea')).toThrow(/JSON/);
	});

	it('builds the embedded text and maps cosine to text similarity', () => {
		expect(
			embeddingText({
				counterpartyName: ' Delhaize  ',
				description: null,
				transactionType: 'Kaartbetaling'
			})
		).toBe('Delhaize | Kaartbetaling');
		expect(embedText(undefined)).toBe(0);
		expect(embedText(EMBED_FLOOR)).toBe(0);
		expect(embedText(EMBED_FULL)).toBe(1);
		expect(embedText((EMBED_FLOOR + EMBED_FULL) / 2)).toBeCloseTo(0.5);
	});
});

describe('unreachable model server', () => {
	it('names the real reason', async () => {
		const refused = (async () => {
			throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
		}) as unknown as typeof fetch;
		await expect(embed(cfg, ['a'], refused)).rejects.toThrow(
			/http:\/\/llm.test\/v1 cannot be reached: ECONNREFUSED \(nothing listens there/
		);
	});
});
