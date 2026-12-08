import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import {
	accounts,
	balances,
	positionSnapshots,
	securityTransactions,
	transactions
} from '../db/schema';
import { portfolioValueOn } from './portfolio';

/** Records a balance you read in your banking app (source "manual"). */
export async function setManualBalance(
	db: Db,
	accountId: number,
	date: string,
	balanceCents: number
) {
	await db
		.insert(balances)
		.values({ accountId, date, balanceCents, source: 'manual' })
		.onConflictDoUpdate({
			target: [balances.accountId, balances.date],
			set: { balanceCents, source: 'manual' }
		});
}

export interface Anchor {
	date: string;
	cents: number;
}

/**
 * Balance on `date` from one known balance (the anchor) and the daily totals of booked
 * transactions: walk forward or backward from the anchor.
 * `dailyTotals` is [date, sum] sorted by date.
 */
export function balanceOn(date: string, anchor: Anchor, dailyTotals: [string, number][]): number {
	let cents = anchor.cents;
	if (date >= anchor.date) {
		for (const [d, sum] of dailyTotals) if (d > anchor.date && d <= date) cents += sum;
	} else {
		for (const [d, sum] of dailyTotals) if (d > date && d <= anchor.date) cents -= sum;
	}
	return cents;
}

/**
 * Known balance (anchor) and daily totals for a cash-like account. Besides its own
 * transactions, money moved to or from it by a transfer whose other side wasn't imported
 * counts too (e.g. a pension savings account you only pay into from ING).
 * An account with nothing imported and no known balance starts at 0: its value is then the
 * sum of what was moved into it (an estimate).
 */
async function cashAccountData(db: Db, accountId: number) {
	const [anchor] = await db
		.select({ date: balances.date, cents: balances.balanceCents })
		.from(balances)
		.where(eq(balances.accountId, accountId))
		.orderBy(desc(balances.date))
		.limit(1);
	const rows = await db.execute<{ date: string; sum: string; own: boolean }>(sql`
		select d::text as date, sum(amount) as sum, bool_or(own) as own from (
			select booking_date as d, amount_cents as amount, true as own
			from transactions where account_id = ${accountId} and status = 'booked'
			union all
			select t.booking_date, -t.amount_cents, false
			from transfers tr join transactions t on t.id = tr.out_transaction_id
			where tr.in_account_id = ${accountId} and tr.in_transaction_id is null and tr.status = 'confirmed'
			union all
			select t.booking_date, -t.amount_cents, false
			from transfers tr join transactions t on t.id = tr.in_transaction_id
			where tr.out_account_id = ${accountId} and tr.out_transaction_id is null and tr.status = 'confirmed'
		) x group by d order by d
	`);
	const daily = rows.map((d) => [d.date, Number(d.sum)] as [string, number]);
	const hasOwn = rows.some((r) => r.own);
	if (!anchor && !hasOwn && daily.length) {
		return { anchor: { date: '1900-01-01', cents: 0 }, daily, estimated: true };
	}
	return { anchor: anchor ?? null, daily, estimated: false };
}

async function isInvestmentAccount(db: Db, accountId: number): Promise<boolean> {
	const [a] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(positionSnapshots)
		.where(eq(positionSnapshots.accountId, accountId));
	const [b] = await db
		.select({ n: sql<number>`count(*)::int` })
		.from(securityTransactions)
		.where(eq(securityTransactions.accountId, accountId));
	return a.n + b.n > 0;
}

export interface AccountSeries {
	accountId: number;
	name: string;
	type: string;
	role: string;
	/** One value per requested date; null when unknown. */
	values: (number | null)[];
	/** True for dates where the value is an estimate (investments before the first snapshot). */
	estimated: boolean[];
}

/**
 * Balance of each own account on each of the given dates.
 * Cash accounts need one known balance (from the bank, e.g. KBC, or entered by hand);
 * investment accounts use their position snapshots.
 */
export async function balanceSeries(db: Db, dates: string[]): Promise<AccountSeries[]> {
	const own = await db
		.select({ id: accounts.id, name: accounts.name, type: accounts.type, role: accounts.role })
		.from(accounts)
		.where(eq(accounts.isOwn, true))
		.orderBy(accounts.name);

	const out: AccountSeries[] = [];
	for (const a of own) {
		if (await isInvestmentAccount(db, a.id)) {
			const values: (number | null)[] = [];
			const estimated: boolean[] = [];
			for (const d of dates) {
				const v = await portfolioValueOn(db, a.id, d);
				values.push(v?.cents ?? null);
				estimated.push(v?.estimated ?? false);
			}
			out.push({ accountId: a.id, name: a.name, type: a.type, role: a.role, values, estimated });
			continue;
		}
		const { anchor, daily, estimated } = await cashAccountData(db, a.id);
		const first = daily[0]?.[0] ?? anchor?.date;
		out.push({
			accountId: a.id,
			name: a.name,
			type: a.type,
			role: a.role,
			values: dates.map((d) =>
				anchor && first && d >= first.slice(0, 7) + '-01' ? balanceOn(d, anchor, daily) : null
			),
			estimated: dates.map(() => estimated)
		});
	}
	return out;
}

/** Current balance per own account (on its last transaction date, or the anchor date). */
export async function currentBalances(
	db: Db
): Promise<Map<number, { cents: number; date: string; estimated: boolean }>> {
	const own = await db.select({ id: accounts.id }).from(accounts).where(eq(accounts.isOwn, true));
	const result = new Map<number, { cents: number; date: string; estimated: boolean }>();
	for (const a of own) {
		if (await isInvestmentAccount(db, a.id)) {
			const today = new Date().toISOString().slice(0, 10);
			const v = await portfolioValueOn(db, a.id, today);
			const [snap] = await db
				.select({ d: sql<string>`max(${positionSnapshots.date})::text` })
				.from(positionSnapshots)
				.where(eq(positionSnapshots.accountId, a.id));
			if (v) result.set(a.id, { cents: v.cents, date: snap?.d ?? today, estimated: v.estimated });
			continue;
		}
		const { anchor, daily, estimated } = await cashAccountData(db, a.id);
		if (!anchor) continue;
		const last = daily.at(-1)?.[0];
		const date = last && last > anchor.date ? last : anchor.date;
		result.set(a.id, { cents: balanceOn(date, anchor, daily), date, estimated });
	}
	return result;
}
