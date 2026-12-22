import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, categories, people, settlements, sharedCosts, transactions } from '../db/schema';
import {
	balanceOf,
	ledger,
	repaymentSuggestions,
	shareOf,
	type LedgerEntry,
	type RepaymentCandidate
} from './sharedLedger';

export class SharedError extends Error {}

const normIban = (v: string | null | undefined) => {
	const s = (v ?? '').replace(/\s+/g, '').toUpperCase();
	return s || null;
};

/** Qualified id for correlated subqueries (Drizzle leaves "id" unqualified in single-table selects). */
const PERSON_ID = sql.raw('"people"."id"');

/** Everyone, with what they owe you (positive) or you owe them (negative). */
export async function listPeople(db: Db) {
	return db
		.select({
			id: people.id,
			name: people.name,
			iban: people.iban,
			note: people.note,
			balanceCents: sql<number>`(
				coalesce((select sum(c.amount_cents) from ${sharedCosts} c where c.person_id = ${PERSON_ID}), 0)
				- coalesce((select sum(s.amount_cents) from ${settlements} s where s.person_id = ${PERSON_ID}), 0)
			)`.mapWith(Number),
			entries: sql<number>`(
				(select count(*) from ${sharedCosts} c where c.person_id = ${PERSON_ID})
				+ (select count(*) from ${settlements} s where s.person_id = ${PERSON_ID})
			)::int`,
			lastDate: sql<string | null>`greatest(
				(select max(c.date) from ${sharedCosts} c where c.person_id = ${PERSON_ID}),
				(select max(s.date) from ${settlements} s where s.person_id = ${PERSON_ID})
			)::text`
		})
		.from(people)
		.orderBy(asc(people.name));
}

export interface PersonInput {
	name: string;
	iban?: string | null;
	note?: string | null;
}

export async function savePerson(db: Db, id: number | null, input: PersonInput): Promise<number> {
	const name = input.name.trim();
	if (!name) throw new SharedError('Give the person a name.');
	const values = { name, iban: normIban(input.iban), note: input.note?.trim() || null };
	if (id) {
		await db.update(people).set(values).where(eq(people.id, id));
		return id;
	}
	const [row] = await db.insert(people).values(values).returning({ id: people.id });
	return row.id;
}

export async function deletePerson(db: Db, id: number): Promise<void> {
	await db.delete(people).where(eq(people.id, id));
}

async function transactionOrThrow(db: Db, id: number) {
	const [t] = await db
		.select({
			id: transactions.id,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents,
			status: transactions.status,
			counterpartyName: transactions.counterpartyName,
			description: transactions.description
		})
		.from(transactions)
		.where(eq(transactions.id, id));
	if (!t) throw new SharedError('Transaction not found.');
	if (t.status !== 'booked') throw new SharedError('A refused payment can’t be shared.');
	return t;
}

/** Shares a bank transaction with a person: a percentage of it, or a fixed amount. */
export async function shareTransaction(
	db: Db,
	transactionId: number,
	personId: number,
	part: { percent: number } | { fixedCents: number }
): Promise<void> {
	const t = await transactionOrThrow(db, transactionId);
	if ('percent' in part && !(part.percent > 0 && part.percent <= 100))
		throw new SharedError('The percentage is between 1 and 100.');
	if ('fixedCents' in part && !(part.fixedCents > 0 && part.fixedCents <= Math.abs(t.amountCents)))
		throw new SharedError('Their share is more than zero and at most the whole amount.');
	const values = {
		date: t.bookingDate,
		description: t.counterpartyName ?? t.description,
		totalCents: Math.abs(t.amountCents),
		percent: 'percent' in part ? part.percent : null,
		amountCents: shareOf(t.amountCents, part)
	};
	await db
		.insert(sharedCosts)
		.values({ personId, transactionId, ...values })
		.onConflictDoUpdate({ target: [sharedCosts.transactionId, sharedCosts.personId], set: values });
}

/**
 * A shared cost without a bank transaction: they paid (you owe them your share) or you
 * paid in cash (they owe you theirs). amountCents positive = they owe you.
 */
export async function addSharedCost(
	db: Db,
	input: {
		personId: number;
		date: string;
		description: string | null;
		totalCents: number | null;
		amountCents: number;
		categoryId?: number | null;
	}
): Promise<void> {
	if (!input.amountCents) throw new SharedError('Enter an amount.');
	await db.insert(sharedCosts).values({ ...input, transactionId: null, percent: null });
}

export async function removeSharedCost(db: Db, id: number): Promise<void> {
	await db.delete(sharedCosts).where(eq(sharedCosts.id, id));
}

/**
 * Records a repayment. From a bank transaction its amount and date are used (money in =
 * they paid you); otherwise (cash) amount and date are given.
 */
export async function recordSettlement(
	db: Db,
	input: {
		personId: number;
		transactionId?: number;
		date?: string;
		amountCents?: number;
		note?: string | null;
	}
): Promise<void> {
	let date = input.date;
	let amount = input.amountCents;
	if (input.transactionId) {
		const t = await transactionOrThrow(db, input.transactionId);
		const [taken] = await db
			.select({ personId: settlements.personId })
			.from(settlements)
			.where(eq(settlements.transactionId, t.id));
		if (taken) throw new SharedError('This transaction is already recorded as a repayment.');
		date = t.bookingDate;
		amount = t.amountCents;
	}
	if (!date || !amount) throw new SharedError('Enter a date and an amount.');
	await db.insert(settlements).values({
		personId: input.personId,
		transactionId: input.transactionId ?? null,
		date,
		amountCents: amount,
		note: input.note?.trim() || null
	});
}

export async function removeSettlement(db: Db, id: number): Promise<void> {
	await db.delete(settlements).where(eq(settlements.id, id));
}

/** Shares and repayment for one transaction (transaction page). */
export async function sharingFor(db: Db, transactionId: number) {
	const shares = await db
		.select({
			id: sharedCosts.id,
			personId: sharedCosts.personId,
			name: people.name,
			percent: sharedCosts.percent,
			amountCents: sharedCosts.amountCents
		})
		.from(sharedCosts)
		.innerJoin(people, eq(people.id, sharedCosts.personId))
		.where(eq(sharedCosts.transactionId, transactionId))
		.orderBy(asc(people.name));
	const [settlement] = await db
		.select({
			id: settlements.id,
			personId: settlements.personId,
			name: people.name,
			amountCents: settlements.amountCents
		})
		.from(settlements)
		.innerJoin(people, eq(people.id, settlements.personId))
		.where(eq(settlements.transactionId, transactionId));
	return { shares, settlement: settlement ?? null };
}

/** One person's ledger, balance and bank transactions that look like a repayment. */
export async function personLedger(db: Db, personId: number) {
	const [person] = await db.select().from(people).where(eq(people.id, personId));
	if (!person) return null;

	const costs = await db
		.select({
			id: sharedCosts.id,
			date: sharedCosts.date,
			amountCents: sharedCosts.amountCents,
			transactionId: sharedCosts.transactionId,
			description: sharedCosts.description,
			totalCents: sharedCosts.totalCents,
			percent: sharedCosts.percent,
			categoryName: categories.name
		})
		.from(sharedCosts)
		.leftJoin(categories, eq(categories.id, sharedCosts.categoryId))
		.where(eq(sharedCosts.personId, personId));
	const paid = await db
		.select({
			id: settlements.id,
			date: settlements.date,
			amountCents: settlements.amountCents,
			transactionId: settlements.transactionId,
			description: settlements.note
		})
		.from(settlements)
		.where(eq(settlements.personId, personId));
	const entries: LedgerEntry[] = [
		...costs.map((c) => ({ ...c, kind: 'cost' as const })),
		...paid.map((s) => ({ ...s, kind: 'settlement' as const }))
	];
	const balance = balanceOf(entries);

	// Repayment candidates: their IBAN, or their name as counterparty; not linked yet.
	let candidates: (RepaymentCandidate & { accountName: string; description: string | null })[] = [];
	if (balance !== 0) {
		const match = person.iban
			? eq(transactions.counterpartyIban, person.iban)
			: sql`${transactions.counterpartyName} ilike ${'%' + person.name.trim().replace(/[\\%_]/g, (c) => '\\' + c) + '%'}`;
		candidates = await db
			.select({
				id: transactions.id,
				bookingDate: transactions.bookingDate,
				amountCents: transactions.amountCents,
				counterpartyIban: transactions.counterpartyIban,
				counterpartyName: transactions.counterpartyName,
				description: transactions.description,
				accountName: accounts.name
			})
			.from(transactions)
			.innerJoin(accounts, eq(accounts.id, transactions.accountId))
			.where(
				and(
					eq(transactions.status, 'booked'),
					match,
					sql`not exists (select 1 from ${settlements} s where s.transaction_id = ${transactions.id})`,
					sql`not exists (select 1 from ${sharedCosts} c where c.transaction_id = ${transactions.id})`
				)
			);
	}
	const firstDate = entries.map((e) => e.date).sort()[0];
	const suggestions = repaymentSuggestions(person, balance, candidates, firstDate);

	return {
		person,
		ledger: ledger(entries).reverse(),
		balanceCents: balance,
		suggestions: suggestions.map((s) => candidates.find((c) => c.id === s.id)!).slice(0, 10)
	};
}
