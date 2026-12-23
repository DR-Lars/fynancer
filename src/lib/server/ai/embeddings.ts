/**
 * Phase 5.4: embeddings of transaction texts (pgvector), used by the similarity learning of
 * 2.2 to find look-alike transactions that share no words.
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Db } from '../db';
import { transactionEmbeddings } from '../db/schema';
import { embed, type LlmConfig } from './llm';

/** The text that is embedded: who, what, and how it was paid. */
export function embeddingText(t: {
	counterpartyName: string | null;
	description: string | null;
	transactionType: string | null;
}): string {
	return [t.counterpartyName, t.description, t.transactionType]
		.map((x) => x?.replace(/\s+/g, ' ').trim())
		.filter(Boolean)
		.join(' | ')
		.slice(0, 500);
}

export const textHash = (text: string) =>
	createHash('sha256').update(text).digest('hex').slice(0, 32);

/**
 * Embeds transactions that have no embedding from the current model yet (newest first).
 * Returns how many were added. Throws LlmError when the model server fails.
 */
export async function embedTransactions(
	db: Db,
	cfg: LlmConfig,
	opts: { limit?: number; batch?: number; fetchImpl?: typeof fetch } = {}
): Promise<number> {
	if (!cfg.baseUrl || !cfg.embedModel) return 0;
	const rows = (await db.execute<{
		id: number;
		counterparty_name: string | null;
		description: string | null;
		transaction_type: string | null;
	}>(sql`
		select t.id, t.counterparty_name, t.description, t.transaction_type
		from transactions t
		left join transaction_embeddings e on e.transaction_id = t.id
		where e.transaction_id is null or e.model <> ${cfg.embedModel}
		order by t.booking_date desc, t.id desc
		limit ${opts.limit ?? 2000}
	`)) as unknown as {
		id: number;
		counterparty_name: string | null;
		description: string | null;
		transaction_type: string | null;
	}[];
	const items = rows
		.map((r) => ({
			id: Number(r.id),
			text: embeddingText({
				counterpartyName: r.counterparty_name,
				description: r.description,
				transactionType: r.transaction_type
			})
		}))
		.map((x) => ({ ...x, text: x.text || '(no text)' }));

	let done = 0;
	const size = opts.batch ?? 64;
	for (let i = 0; i < items.length; i += size) {
		const part = items.slice(i, i + size);
		const vectors = await embed(
			cfg,
			part.map((x) => x.text),
			opts.fetchImpl
		);
		await db
			.insert(transactionEmbeddings)
			.values(
				part.map((x, j) => ({
					transactionId: x.id,
					model: cfg.embedModel!,
					textHash: textHash(x.text),
					embedding: vectors[j]
				}))
			)
			.onConflictDoUpdate({
				target: transactionEmbeddings.transactionId,
				set: {
					model: sql`excluded.model`,
					textHash: sql`excluded.text_hash`,
					embedding: sql`excluded.embedding`,
					createdAt: sql`now()`
				}
			});
		done += part.length;
	}
	return done;
}

export const NEIGHBOUR_COUNT = 10;

/**
 * For every uncategorised transaction with an embedding: its nearest transactions you
 * categorised by hand (same model), with the cosine similarity. Empty without embeddings.
 */
export async function embeddingNeighbours(db: Db): Promise<Map<number, Map<number, number>>> {
	const rows = (await db.execute<{ cand: number; ex: number; cos: number }>(sql`
		select c.transaction_id as cand, n.transaction_id as ex, n.cos
		from transaction_embeddings c
		join transactions t on t.id = c.transaction_id
		cross join lateral (
			select e.transaction_id, 1 - (e.embedding <=> c.embedding) as cos
			from transaction_embeddings e
			join transaction_categories tc on tc.transaction_id = e.transaction_id and tc.source = 'manual'
			where e.model = c.model and e.transaction_id <> c.transaction_id
			order by e.embedding <=> c.embedding
			limit ${NEIGHBOUR_COUNT}
		) n
		where t.status = 'booked'
			and not exists (select 1 from transaction_categories x where x.transaction_id = t.id)
	`)) as unknown as { cand: number; ex: number; cos: number }[];
	const out = new Map<number, Map<number, number>>();
	for (const r of rows) {
		const cand = Number(r.cand);
		if (!out.has(cand)) out.set(cand, new Map());
		out.get(cand)!.set(Number(r.ex), Number(r.cos));
	}
	return out;
}
