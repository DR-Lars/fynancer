/**
 * Phase 5.4: the language model as a last resort for transactions that rules, transfers and
 * your own corrections can't place. Suggestions only: they go to the review queue with the
 * model's reason, and become your own choice when you accept them.
 */
import { inArray, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { aiSuggestions } from '../db/schema';
import { listCategories } from '../services/categories';
import { unplacedTransactions } from '../services/learning';
import { embeddingText, textHash } from './embeddings';
import { chatCompletion, LlmError, type LlmConfig } from './llm';

/** Highest confidence an AI suggestion can have: never enough to be applied by itself. */
export const AI_MAX_CONFIDENCE = 0.7;

export interface AiPick {
	id: number;
	categoryId: number | null;
	confidence: number;
	reason: string | null;
}

/** Reads the model's JSON answer (also inside ``` fences or with text around it). */
export function parsePicks(text: string): AiPick[] {
	const start = text.indexOf('[');
	const end = text.lastIndexOf(']');
	if (start < 0 || end < start) throw new LlmError('The model did not answer with a JSON list.');
	let list: unknown;
	try {
		list = JSON.parse(text.slice(start, end + 1));
	} catch {
		throw new LlmError('The model answered with invalid JSON.');
	}
	if (!Array.isArray(list)) throw new LlmError('The model did not answer with a JSON list.');
	return list
		.filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
		.map((x) => ({
			id: Number(x.id),
			categoryId: x.categoryId === null || x.categoryId === undefined ? null : Number(x.categoryId),
			confidence: Math.min(AI_MAX_CONFIDENCE, Math.max(0, Number(x.confidence) || 0)),
			reason: typeof x.reason === 'string' ? x.reason.slice(0, 200) : null
		}))
		.filter((x) => Number.isInteger(x.id));
}

function prompt(
	cats: { id: number; label: string; kind: string }[],
	txs: { id: number; date: string; amount: string; text: string }[]
) {
	return `Categorise Belgian bank transactions of one person. Choose for each transaction the best category id from this list, or null when you can't tell. Expense categories are for money out, income categories for money in.

Categories:
${cats.map((c) => `${c.id}: ${c.label} (${c.kind})`).join('\n')}

Transactions (id | date | amount in EUR, negative = money out | counterparty | description | type):
${txs.map((t) => `${t.id} | ${t.date} | ${t.amount} | ${t.text}`).join('\n')}

Answer with only a JSON array, one object per transaction:
[{"id": 123, "categoryId": 45, "confidence": 0.6, "reason": "supermarket"}]
confidence is 0–1: how sure you are. reason: a few words. Use null when unsure; don't guess.`;
}

/**
 * Asks the model about transactions nothing else could place and that it wasn't asked about
 * yet (for their current text and the current model). Returns how many suggestions it made.
 */
export async function suggestWithLlm(
	db: Db,
	cfg: LlmConfig,
	opts: { limit?: number; batch?: number; fetchImpl?: typeof fetch } = {}
): Promise<number> {
	const unplaced = await unplacedTransactions(db);
	if (!unplaced.length) return 0;
	const asked = await db
		.select({
			id: aiSuggestions.transactionId,
			hash: aiSuggestions.textHash,
			model: aiSuggestions.model
		})
		.from(aiSuggestions)
		.where(
			inArray(
				aiSuggestions.transactionId,
				unplaced.map((u) => u.id)
			)
		);
	const askedKey = new Set(asked.map((a) => `${a.id}|${a.hash}|${a.model}`));
	const todo = unplaced
		.map((u) => ({ ...u, text: embeddingText(u) }))
		.filter((u) => !askedKey.has(`${u.id}|${textHash(u.text)}|${cfg.model}`))
		.sort((a, b) => b.bookingDate.localeCompare(a.bookingDate))
		.slice(0, opts.limit ?? 60);
	if (!todo.length) return 0;

	const cats = (await listCategories(db))
		.filter((c) => c.kind !== 'transfer' && !c.systemKey)
		.map((c) => ({ id: c.id, label: c.label, kind: c.kind }));
	const kindOf = new Map(cats.map((c) => [c.id, c.kind]));

	let made = 0;
	const size = opts.batch ?? 20;
	for (let i = 0; i < todo.length; i += size) {
		const part = todo.slice(i, i + size);
		const r = await chatCompletion(cfg, {
			messages: [
				{
					role: 'user',
					content: prompt(
						cats,
						part.map((t) => ({
							id: t.id,
							date: t.bookingDate,
							amount: (t.amountCents / 100).toFixed(2),
							text: t.text || '(no text)'
						}))
					)
				}
			],
			temperature: 0,
			fetchImpl: opts.fetchImpl
		});
		const picks = new Map(parsePicks(r.content).map((p) => [p.id, p]));
		const values = part.map((t) => {
			const p = picks.get(t.id);
			// Only a category that exists and fits the direction (expense out, income in).
			const kind = p?.categoryId ? kindOf.get(p.categoryId) : undefined;
			const fits = kind === (t.amountCents < 0 ? 'expense' : 'income');
			const ok = !!p && !!p.categoryId && fits;
			if (ok) made++;
			return {
				transactionId: t.id,
				categoryId: ok ? p!.categoryId : null,
				confidence: ok ? p!.confidence : 0,
				reason: ok ? p!.reason : null,
				model: cfg.model!,
				textHash: textHash(t.text)
			};
		});
		await db
			.insert(aiSuggestions)
			.values(values)
			.onConflictDoUpdate({
				target: aiSuggestions.transactionId,
				set: {
					categoryId: sql`excluded.category_id`,
					confidence: sql`excluded.confidence`,
					reason: sql`excluded.reason`,
					model: sql`excluded.model`,
					textHash: sql`excluded.text_hash`,
					createdAt: sql`now()`
				}
			});
	}
	return made;
}
