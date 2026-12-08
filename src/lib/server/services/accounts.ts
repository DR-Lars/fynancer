import { asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, balances, transactions } from '../db/schema';

export type AccountType = (typeof accounts.$inferSelect)['type'];
export const ACCOUNT_TYPES: AccountType[] = [
	'checking',
	'savings',
	'investment',
	'pension',
	'cash',
	'credit'
];

/** Belgian pension savings (pensioensparen), income year 2026: €1.050 at 30 % (or €1.350 at 25 %). */
export const PENSION_DEFAULTS = { yearlyCapCents: 105000, taxRatePct: 30 };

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
			role: accounts.role,
			monthlyTargetCents: accounts.monthlyTargetCents,
			yearlyCapCents: accounts.yearlyCapCents,
			taxRatePct: accounts.taxRatePct,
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

export function normaliseIban(input: string | null | undefined): string | null {
	const s = (input ?? '').replace(/\s+/g, '').toUpperCase();
	return s ? s : null;
}

export class AccountError extends Error {}

async function assertIbanFree(db: Db, iban: string | null, exceptId?: number) {
	if (!iban) return;
	const [other] = await db
		.select({ id: accounts.id, name: accounts.name })
		.from(accounts)
		.where(eq(accounts.iban, iban));
	if (other && other.id !== exceptId)
		throw new AccountError(`${iban} already belongs to "${other.name}".`);
}

export type AccountRole = (typeof accounts.$inferSelect)['role'];
export const ACCOUNT_ROLES: AccountRole[] = [
	'main',
	'short_term',
	'long_term',
	'business',
	'other'
];

export interface AccountPatch {
	name: string;
	type: AccountType;
	isOwn: boolean;
	role?: AccountRole;
	monthlyTargetCents?: number | null;
	yearlyCapCents?: number | null;
	taxRatePct?: number | null;
	/** Only editable for accounts whose exports don't contain it (e.g. Keytrade). */
	iban?: string | null;
}

export async function updateAccount(db: Db, id: number, patch: AccountPatch) {
	const values: Partial<typeof accounts.$inferInsert> = {
		name: patch.name,
		type: patch.type,
		isOwn: patch.isOwn
	};
	if (patch.role) values.role = patch.role;
	if (patch.monthlyTargetCents !== undefined) values.monthlyTargetCents = patch.monthlyTargetCents;
	if (patch.yearlyCapCents !== undefined) values.yearlyCapCents = patch.yearlyCapCents;
	if (patch.taxRatePct !== undefined) values.taxRatePct = patch.taxRatePct;
	// A new pension account starts with this year's Belgian defaults (editable).
	if (patch.type === 'pension') {
		const [current] = await db
			.select({ cap: accounts.yearlyCapCents, rate: accounts.taxRatePct })
			.from(accounts)
			.where(eq(accounts.id, id));
		if (current && current.cap === null && values.yearlyCapCents === undefined)
			values.yearlyCapCents = PENSION_DEFAULTS.yearlyCapCents;
		if (current && current.rate === null && values.taxRatePct === undefined)
			values.taxRatePct = PENSION_DEFAULTS.taxRatePct;
	}
	if (patch.iban !== undefined) {
		values.iban = normaliseIban(patch.iban);
		await assertIbanFree(db, values.iban, id);
	}
	await db.update(accounts).set(values).where(eq(accounts.id, id));
}

/**
 * Adds an account by hand, e.g. a savings account you don't import, so that transfers to
 * it are recognised as transfers between your own accounts.
 */
export async function createAccount(
	db: Db,
	input: { bank: string; name: string; iban: string | null; type: AccountType; role?: AccountRole }
): Promise<number> {
	const iban = normaliseIban(input.iban);
	await assertIbanFree(db, iban);
	const [row] = await db
		.insert(accounts)
		.values({
			bank: input.bank,
			name: input.name,
			iban,
			type: input.type,
			role:
				input.role && input.role !== 'other'
					? input.role
					: input.type === 'pension'
						? 'long_term'
						: 'other',
			...(input.type === 'pension' ? PENSION_DEFAULTS : {})
		})
		.returning({ id: accounts.id });
	return row.id;
}
