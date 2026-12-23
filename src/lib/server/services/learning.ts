import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { aiSuggestions, categories, transactionCategories, transactions } from '../db/schema';
import { AUTO_APPLY, prepare, SUGGEST, suggestCategory, type Example } from './similarity';
import { TX_ID } from './transactions';
import { embeddingNeighbours } from '../ai/embeddings';

const fields = {
	id: transactions.id,
	accountId: transactions.accountId,
	bookingDate: transactions.bookingDate,
	amountCents: transactions.amountCents,
	currency: transactions.currency,
	counterpartyIban: transactions.counterpartyIban,
	counterpartyName: transactions.counterpartyName,
	description: transactions.description,
	transactionType: transactions.transactionType
};

/** Examples: transactions you categorised by hand with one (non-transfer) category. */
async function loadExamples(db: Db) {
	const rows = await db
		.select({ ...fields, categoryId: transactionCategories.categoryId })
		.from(transactionCategories)
		.innerJoin(transactions, eq(transactions.id, transactionCategories.transactionId))
		.innerJoin(categories, eq(categories.id, transactionCategories.categoryId))
		.where(
			and(
				eq(transactionCategories.source, 'manual'),
				sql`${categories.kind} <> 'transfer'`,
				sql`(select count(*) from transaction_categories x where x.transaction_id = ${TX_ID}) = 1`
			)
		);
	return rows.map((r) => prepare(r as typeof r & Example));
}

/** Booked transactions without any category, with their embedding neighbours (5.4). */
async function loadUncategorised(db: Db) {
	const neighbours = await embeddingNeighbours(db);
	const rows = await db
		.select(fields)
		.from(transactions)
		.where(
			and(
				eq(transactions.status, 'booked'),
				sql`not exists (select 1 from transaction_categories tc where tc.transaction_id = ${TX_ID})`
			)
		);
	return rows.map((r) => ({
		...prepare({ ...r, categoryId: 0 }),
		embedSim: neighbours.get(r.id)
	}));
}

async function categoryNames(db: Db) {
	const rows = await db
		.select({
			id: categories.id,
			name: categories.name,
			parent: sql<
				string | null
			>`(select p.name from categories p where p.id = ${categories.parentId})`
		})
		.from(categories);
	const map = new Map(rows.map((r) => [r.id, r.parent ? `${r.parent} › ${r.name}` : r.name]));
	return (id: number) => map.get(id) ?? `#${id}`;
}

/** Removes the automatic similarity categories (done before rules run again). */
export async function clearSimilarity(db: Db) {
	await db.delete(transactionCategories).where(eq(transactionCategories.source, 'similarity'));
}

/**
 * Applies a category to uncategorised transactions when it's clear enough from your own
 * corrections (confidence ≥ AUTO_APPLY). Runs after transfers and rules.
 */
export async function applySimilarity(db: Db): Promise<number> {
	const examples = await loadExamples(db);
	if (!examples.length) return 0;
	const name = await categoryNames(db);
	const values: (typeof transactionCategories.$inferInsert)[] = [];
	for (const c of await loadUncategorised(db)) {
		const s = suggestCategory(c, examples, name);
		if (s && s.confidence >= AUTO_APPLY) {
			values.push({
				transactionId: c.id,
				categoryId: s.categoryId,
				amountCents: c.amountCents,
				source: 'similarity',
				confidence: s.confidence
			});
		}
	}
	for (let i = 0; i < values.length; i += 500)
		await db.insert(transactionCategories).values(values.slice(i, i + 500));
	return values.length;
}

/** Uncategorised transactions your corrections can't place (no suggestion ≥ SUGGEST). */
export async function unplacedTransactions(db: Db) {
	const examples = await loadExamples(db);
	const out = [];
	for (const c of await loadUncategorised(db)) {
		const s = examples.length ? suggestCategory(c, examples) : null;
		if (!s || s.confidence < SUGGEST) out.push(c);
	}
	return out;
}

/** AI suggestions (5.4) by transaction id, for the review queue. */
async function aiSuggestionMap(db: Db) {
	const rows = await db
		.select({
			id: aiSuggestions.transactionId,
			categoryId: aiSuggestions.categoryId,
			confidence: aiSuggestions.confidence,
			reason: aiSuggestions.reason,
			model: aiSuggestions.model
		})
		.from(aiSuggestions)
		.where(sql`${aiSuggestions.categoryId} is not null`);
	return new Map(rows.map((r) => [r.id, r]));
}

export interface ReviewItem {
	id: number;
	accountId: number;
	bookingDate: string;
	amountCents: number;
	currency: string;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	description: string | null;
	transactionType: string | null;
	suggestion: { categoryId: number; label: string; confidence: number; basis: string } | null;
	/** Category applied automatically from similarity (already counted). */
	applied: boolean;
}

/**
 * The review queue: uncategorised transactions with a suggestion (SUGGEST ≤ confidence <
 * AUTO_APPLY), and the ones categorised automatically from similarity, to double-check.
 */
export async function reviewQueue(
	db: Db,
	limit = 200
): Promise<{ suggested: ReviewItem[]; applied: ReviewItem[]; withoutSuggestion: number }> {
	const examples = await loadExamples(db);
	const name = await categoryNames(db);
	const ai = await aiSuggestionMap(db);
	const suggested: ReviewItem[] = [];
	let withoutSuggestion = 0;
	for (const c of await loadUncategorised(db)) {
		const s = examples.length ? suggestCategory(c, examples, name) : null;
		if (s && s.confidence >= SUGGEST) {
			suggested.push(
				toItem(
					c,
					{
						categoryId: s.categoryId,
						label: name(s.categoryId),
						confidence: s.confidence,
						basis: s.basis
					},
					false
				)
			);
		} else if (ai.get(c.id) && ai.get(c.id)!.confidence >= SUGGEST) {
			const a = ai.get(c.id)!;
			suggested.push(
				toItem(
					c,
					{
						categoryId: a.categoryId!,
						label: name(a.categoryId!),
						confidence: Math.round(a.confidence * 100) / 100,
						basis: `AI (${a.model})${a.reason ? `: ${a.reason}` : ''}`
					},
					false
				)
			);
		} else withoutSuggestion++;
	}
	suggested.sort(
		(a, b) =>
			b.suggestion!.confidence - a.suggestion!.confidence ||
			b.bookingDate.localeCompare(a.bookingDate)
	);

	const appliedRows = await db
		.select({
			...fields,
			categoryId: transactionCategories.categoryId,
			confidence: transactionCategories.confidence
		})
		.from(transactionCategories)
		.innerJoin(transactions, eq(transactions.id, transactionCategories.transactionId))
		.where(eq(transactionCategories.source, 'similarity'))
		.orderBy(sql`${transactions.bookingDate} desc`)
		.limit(limit);
	const applied = appliedRows.map((r) =>
		toItem(
			r,
			{
				categoryId: r.categoryId,
				label: name(r.categoryId),
				confidence: r.confidence ?? 0,
				basis: 'applied automatically'
			},
			true
		)
	);
	return { suggested: suggested.slice(0, limit), applied, withoutSuggestion };
}

function toItem(
	c: Omit<ReviewItem, 'suggestion' | 'applied'>,
	suggestion: ReviewItem['suggestion'],
	applied: boolean
): ReviewItem {
	return {
		id: c.id,
		accountId: c.accountId,
		bookingDate: c.bookingDate,
		amountCents: c.amountCents,
		currency: c.currency,
		counterpartyIban: c.counterpartyIban,
		counterpartyName: c.counterpartyName,
		description: c.description,
		transactionType: c.transactionType,
		suggestion,
		applied
	};
}

/** Accepting turns suggestions into your own (manual) choices, so they teach the next ones. */
export async function acceptSuggestions(
	db: Db,
	items: { transactionId: number; categoryId: number }[]
) {
	if (!items.length) return;
	await db.transaction(async (tx) => {
		await tx.delete(transactionCategories).where(
			inArray(
				transactionCategories.transactionId,
				items.map((i) => i.transactionId)
			)
		);
		const amounts = await tx
			.select({ id: transactions.id, amountCents: transactions.amountCents })
			.from(transactions)
			.where(
				inArray(
					transactions.id,
					items.map((i) => i.transactionId)
				)
			);
		const byId = new Map(amounts.map((a) => [a.id, a.amountCents]));
		await tx.insert(transactionCategories).values(
			items.map((i) => ({
				transactionId: i.transactionId,
				categoryId: i.categoryId,
				amountCents: byId.get(i.transactionId)!,
				source: 'manual' as const
			}))
		);
	});
}
