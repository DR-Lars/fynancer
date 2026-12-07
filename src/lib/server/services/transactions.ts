import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, transactions } from '../db/schema';

export interface TransactionFilter {
	accountId?: number;
	from?: string;
	to?: string;
	search?: string;
	page?: number;
	pageSize?: number;
}

function conditions(f: TransactionFilter): SQL | undefined {
	const parts: (SQL | undefined)[] = [];
	if (f.accountId) parts.push(eq(transactions.accountId, f.accountId));
	if (f.from) parts.push(gte(transactions.bookingDate, f.from));
	if (f.to) parts.push(lte(transactions.bookingDate, f.to));
	if (f.search?.trim()) {
		const q = `%${f.search.trim().replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		parts.push(
			or(
				ilike(transactions.description, q),
				ilike(transactions.counterpartyName, q),
				ilike(transactions.counterpartyIban, q),
				ilike(transactions.transactionType, q)
			)
		);
	}
	return parts.length ? and(...parts) : undefined;
}

export async function listTransactions(db: Db, f: TransactionFilter) {
	const pageSize = Math.min(f.pageSize ?? 100, 500);
	const page = Math.max(f.page ?? 1, 1);
	const where = conditions(f);

	const rows = await db
		.select({
			id: transactions.id,
			accountId: transactions.accountId,
			accountName: accounts.name,
			bookingDate: transactions.bookingDate,
			valueDate: transactions.valueDate,
			amountCents: transactions.amountCents,
			currency: transactions.currency,
			counterpartyName: transactions.counterpartyName,
			counterpartyIban: transactions.counterpartyIban,
			description: transactions.description,
			structuredReference: transactions.structuredReference,
			transactionType: transactions.transactionType,
			status: transactions.status,
			statusReason: transactions.statusReason,
			balanceAfterCents: transactions.balanceAfterCents
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.where(where)
		.orderBy(desc(transactions.bookingDate), desc(transactions.id))
		.limit(pageSize)
		.offset((page - 1) * pageSize);

	// Totals only count booked rows: refused payments never moved money.
	const [totals] = await db
		.select({
			count: sql<number>`count(*)::int`,
			incomeCents:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} > 0 and ${transactions.status} = 'booked'), 0)::bigint`.mapWith(
					Number
				),
			expenseCents:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} < 0 and ${transactions.status} = 'booked'), 0)::bigint`.mapWith(
					Number
				)
		})
		.from(transactions)
		.where(where);

	return {
		rows,
		page,
		pageSize,
		total: totals.count,
		pages: Math.max(1, Math.ceil(totals.count / pageSize)),
		incomeCents: totals.incomeCents,
		expenseCents: totals.expenseCents
	};
}
