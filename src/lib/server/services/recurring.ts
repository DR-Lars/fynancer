import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	categories,
	recurringDismissals,
	recurringOccurrences,
	recurringSeries,
	transactions
} from '../db/schema';
import { detectRecurring, type RecurringInput } from './recurringDetect';
import { isTransferSql, TX_ID } from './transactions';

/** Recomputes all recurring series (called from refreshDerived). */
export async function refreshRecurring(db: Db): Promise<number> {
	const rows = await db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents,
			counterpartyIban: transactions.counterpartyIban,
			counterpartyName: transactions.counterpartyName,
			transactionType: transactions.transactionType,
			isTransfer: sql<boolean>`${isTransferSql}`,
			categoryId: sql<
				number | null
			>`(select tc.category_id from transaction_categories tc where tc.transaction_id = ${TX_ID} order by tc.id limit 1)`
		})
		.from(transactions)
		.where(eq(transactions.status, 'booked'));

	const ends = await db
		.select({
			accountId: transactions.accountId,
			end: sql<string>`max(${transactions.bookingDate})::text`
		})
		.from(transactions)
		.groupBy(transactions.accountId);
	const dismissed = new Set((await db.select().from(recurringDismissals)).map((d) => d.key));

	const found = detectRecurring(
		rows as RecurringInput[],
		new Map(ends.map((e) => [e.accountId, e.end])),
		dismissed
	);

	await db.transaction(async (tx) => {
		await tx.delete(recurringSeries);
		for (const s of found) {
			const { transactionIds, ...values } = s;
			const [row] = await tx
				.insert(recurringSeries)
				.values(values)
				.returning({ id: recurringSeries.id });
			await tx
				.insert(recurringOccurrences)
				.values(transactionIds.map((transactionId) => ({ seriesId: row.id, transactionId })));
		}
	});
	return found.length;
}

export async function listRecurring(db: Db) {
	return db
		.select({
			id: recurringSeries.id,
			key: recurringSeries.key,
			accountId: recurringSeries.accountId,
			accountName: accounts.name,
			direction: recurringSeries.direction,
			label: recurringSeries.label,
			counterpartyIban: recurringSeries.counterpartyIban,
			interval: recurringSeries.interval,
			lastAmountCents: recurringSeries.lastAmountCents,
			previousAmountCents: recurringSeries.previousAmountCents,
			averageAmountCents: recurringSeries.averageAmountCents,
			yearlyCents: recurringSeries.yearlyCents,
			occurrences: recurringSeries.occurrences,
			firstDate: recurringSeries.firstDate,
			lastDate: recurringSeries.lastDate,
			nextDate: recurringSeries.nextDate,
			status: recurringSeries.status,
			isTransfer: recurringSeries.isTransfer,
			accountRole: accounts.role,
			categoryName: categories.name
		})
		.from(recurringSeries)
		.innerJoin(accounts, eq(accounts.id, recurringSeries.accountId))
		.leftJoin(categories, eq(categories.id, recurringSeries.categoryId))
		.orderBy(asc(recurringSeries.nextDate));
}

/** "Not recurring": hides the series for good. */
export async function dismissRecurring(db: Db, key: string) {
	await db.insert(recurringDismissals).values({ key }).onConflictDoNothing();
	await db.delete(recurringSeries).where(eq(recurringSeries.key, key));
}

export async function restoreDismissed(db: Db) {
	await db.delete(recurringDismissals);
}

/** Transactions belonging to one series, newest first. */
export async function seriesTransactions(db: Db, seriesId: number) {
	return db
		.select({
			id: transactions.id,
			bookingDate: transactions.bookingDate,
			amountCents: transactions.amountCents
		})
		.from(recurringOccurrences)
		.innerJoin(transactions, eq(transactions.id, recurringOccurrences.transactionId))
		.where(eq(recurringOccurrences.seriesId, seriesId))
		.orderBy(sql`${transactions.bookingDate} desc`);
}
