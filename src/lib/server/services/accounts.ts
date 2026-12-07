import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, balances, transactions } from '../db/schema';

export type AccountType = (typeof accounts.$inferSelect)['type'];
export const ACCOUNT_TYPES: AccountType[] = ['checking', 'savings', 'investment', 'cash', 'credit'];

export async function listAccounts(db: Db) {
	const latestBalance = db
		.selectDistinctOn([balances.accountId], {
			accountId: balances.accountId,
			date: balances.date,
			balanceCents: balances.balanceCents
		})
		.from(balances)
		.orderBy(balances.accountId, sql`${balances.date} desc`)
		.as('latest_balance');

	const stats = db
		.select({
			accountId: transactions.accountId,
			count: sql<number>`count(*)::int`.as('count'),
			firstDate: sql<string>`min(${transactions.bookingDate})`.as('first_date'),
			lastDate: sql<string>`max(${transactions.bookingDate})`.as('last_date')
		})
		.from(transactions)
		.groupBy(transactions.accountId)
		.as('stats');

	return db
		.select({
			id: accounts.id,
			bank: accounts.bank,
			iban: accounts.iban,
			name: accounts.name,
			type: accounts.type,
			currency: accounts.currency,
			isOwn: accounts.isOwn,
			balanceCents: latestBalance.balanceCents,
			balanceDate: latestBalance.date,
			transactionCount: sql<number>`coalesce(${stats.count}, 0)`,
			firstDate: stats.firstDate,
			lastDate: stats.lastDate
		})
		.from(accounts)
		.leftJoin(latestBalance, eq(latestBalance.accountId, accounts.id))
		.leftJoin(stats, eq(stats.accountId, accounts.id))
		.orderBy(asc(accounts.bank), asc(accounts.name));
}

export async function updateAccount(
	db: Db,
	id: number,
	patch: { name: string; type: AccountType; isOwn: boolean }
) {
	await db.update(accounts).set(patch).where(eq(accounts.id, id));
}
