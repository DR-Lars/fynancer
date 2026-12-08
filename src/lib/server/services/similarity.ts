/**
 * Learning from your corrections (2.2): suggest a category for an uncategorised transaction
 * from the transactions you categorised by hand that look most like it.
 *
 * Pure k-nearest-neighbours scoring, no database and no model. With a local AI model (5.x),
 * the text similarity can be replaced by embeddings without changing the callers.
 */

export interface Example {
	categoryId: number;
	amountCents: number;
	counterpartyIban: string | null;
	counterpartyName: string | null;
	description: string | null;
	transactionType: string | null;
}

export interface Suggestion {
	categoryId: number;
	/** 0–1. */
	confidence: number;
	/** Number of your transactions it is based on. */
	support: number;
	/** Why, in words. */
	basis: string;
}

/** Applied automatically (source "similarity"); you can still change it. */
export const AUTO_APPLY = 0.75;
/** Shown in the review queue. */
export const SUGGEST = 0.4;
const NEIGHBOURS = 7;
const MIN_SIMILARITY = 0.35;

const STOPWORDS = new Set([
	'the',
	'and',
	'van',
	'het',
	'een',
	'voor',
	'met',
	'naar',
	'aan',
	'bij',
	'via',
	'des',
	'les',
	'pour',
	'betaling',
	'kaart',
	'card',
	'payment',
	'bancontact',
	'maestro',
	'visa',
	'euro',
	'eur',
	'overschrijving',
	'instantoverschrijving',
	'domiciliering',
	'domiciliëring',
	'mededeling',
	'ref',
	'nr'
]);

export function tokens(text: string | null | undefined): Set<string> {
	const out = new Set<string>();
	for (const w of (text ?? '').toLowerCase().split(/[^a-zÀ-ɏ]+/)) {
		if (w.length >= 3 && !STOPWORDS.has(w)) out.add(w);
	}
	return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
	if (!a.size || !b.size) return 0;
	let shared = 0;
	for (const x of a) if (b.has(x)) shared++;
	return shared / (a.size + b.size - shared);
}

/** 1 for the same amount, falling to 0 at a factor of 4 apart. */
function amountCloseness(a: number, b: number): number {
	const x = Math.abs(a);
	const y = Math.abs(b);
	if (!x || !y) return 0;
	return Math.max(0, 1 - Math.abs(Math.log(x / y)) / Math.log(4));
}

interface Prepared extends Example {
	nameTokens: Set<string>;
	descTokens: Set<string>;
}

export function prepare<T extends Example>(e: T): T & Prepared {
	return { ...e, nameTokens: tokens(e.counterpartyName), descTokens: tokens(e.description) };
}

/** Similarity of two transactions, 0–1. Different directions (in vs out) never match. */
export function similarity(a: Prepared, b: Prepared): { score: number; sameIban: boolean } {
	if (Math.sign(a.amountCents) !== Math.sign(b.amountCents)) return { score: 0, sameIban: false };
	const amount = amountCloseness(a.amountCents, b.amountCents);
	const text = Math.max(jaccard(a.nameTokens, b.nameTokens), jaccard(a.descTokens, b.descTokens));
	if (a.counterpartyIban && a.counterpartyIban === b.counterpartyIban) {
		return { score: 0.75 + 0.15 * amount + 0.1 * text, sameIban: true };
	}
	const sameType = !!a.transactionType && a.transactionType === b.transactionType ? 1 : 0;
	// Without a shared counterparty, text has to carry it; type and amount alone stay weak.
	const score =
		text > 0 ? 0.65 * text + 0.15 * sameType + 0.2 * amount : 0.15 * sameType + 0.15 * amount;
	return { score, sameIban: false };
}

/**
 * Votes among the most similar examples, weighted by similarity.
 * confidence = (winning weight / total weight) × best similarity within the winner.
 */
export function suggestCategory(
	candidate: Prepared,
	examples: Prepared[],
	categoryName: (id: number) => string = (id) => `#${id}`
): Suggestion | null {
	const scored = examples
		.map((e) => ({ e, ...similarity(candidate, e) }))
		.filter((x) => x.score >= MIN_SIMILARITY)
		.sort((a, b) => b.score - a.score)
		.slice(0, NEIGHBOURS);
	if (!scored.length) return null;

	const weight = new Map<number, number>();
	const best = new Map<number, number>();
	const count = new Map<number, number>();
	const iban = new Map<number, number>();
	for (const s of scored) {
		const id = s.e.categoryId;
		weight.set(id, (weight.get(id) ?? 0) + s.score);
		best.set(id, Math.max(best.get(id) ?? 0, s.score));
		count.set(id, (count.get(id) ?? 0) + 1);
		if (s.sameIban) iban.set(id, (iban.get(id) ?? 0) + 1);
	}
	const total = [...weight.values()].reduce((a, b) => a + b, 0);
	const [winner, w] = [...weight].sort((a, b) => b[1] - a[1])[0];
	const confidence = (w / total) * best.get(winner)!;
	const n = count.get(winner)!;
	const basis = iban.get(winner)
		? `same counterparty as ${iban.get(winner)} transaction${iban.get(winner)! > 1 ? 's' : ''} you put in ${categoryName(winner)}`
		: `looks like ${n} transaction${n > 1 ? 's' : ''} you put in ${categoryName(winner)}`;
	return { categoryId: winner, confidence: Math.round(confidence * 100) / 100, support: n, basis };
}
