import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '../db';
import { accounts, transactions } from '../db/schema';
import { balanceSeries } from './balances';
import { isTransferSql } from './transactions';

export type AccountRole = (typeof accounts.$inferSelect)['role'];

export const ROLE_LABELS: Record<AccountRole, string> = {
	main: 'Main account',
	short_term: 'Short-term savings',
	long_term: 'Long-term savings & investments',
	business: 'Business',
	other: 'Other'
};

export interface MonthFlows {
	month: string; // YYYY-MM
	/** Moved in from your other accounts. */
	inFromOwn: number;
	/** Moved out to your other accounts (negative). */
	outToOwn: number;
	/** Income that is not a transfer (interest, salary, refunds…). */
	income: number;
	/** Paid directly from this account (negative). */
	spent: number;
	/** inFromOwn + outToOwn: what was put aside net. */
	putAside: number;
	/** Balance at the end of the month, if known. */
	balance: number | null;
}

export interface AccountEnvelope {
	id: number;
	name: string;
	role: AccountRole;
	targetCents: number | null;
	months: MonthFlows[];
	/** Average net put aside per month over the period. */
	averagePutAside: number;
	/** Months in which the target was reached. */
	monthsOnTarget: number;
	/** Total paid directly from this account in the period (a savings account "rule break"). */
	totalSpent: number;
}

const monthEnd = (ym: string) => {
	const d = new Date(ym + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() + 1, 0);
	return d.toISOString().slice(0, 10);
};

/** Months (YYYY-MM) ending with `lastMonth`. */
export function monthRange(lastMonth: string, count: number): string[] {
	const out: string[] = [];
	const d = new Date(lastMonth + '-01T00:00:00Z');
	d.setUTCMonth(d.getUTCMonth() - (count - 1));
	for (let i = 0; i < count; i++) {
		out.push(d.toISOString().slice(0, 7));
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return out;
}

/**
 * Per own account and month (business accounts last): what came in from your other accounts, what went out to
 * them, other income, and what was paid directly from it. For savings accounts this is the
 * envelope view; spending straight from a savings account is shown, not blocked.
 */
export async function accountEnvelopes(
	db: Db,
	lastMonth: string,
	count = 12
): Promise<AccountEnvelope[]> {
	const months = monthRange(lastMonth, count);
	const from = `${months[0]}-01`;
	const to = monthEnd(months.at(-1)!);

	const own = await db
		.select({
			id: accounts.id,
			name: accounts.name,
			role: accounts.role,
			target: accounts.monthlyTargetCents
		})
		.from(accounts)
		.where(eq(accounts.isOwn, true))
		.orderBy(
			sql`array_position(array['main','short_term','long_term','other','business']::account_role[], ${accounts.role})`,
			accounts.name
		);

	// A transfer between two accounts with the same role (e.g. Keytrade cash → Keytrade funds)
	// stays inside the envelope: it is neither put aside nor taken out.
	const withinRole = sql`exists (
		select 1 from transfers tr
		join accounts a_out on a_out.id = tr.out_account_id
		join accounts a_in on a_in.id = tr.in_account_id
		where (tr.out_transaction_id = "transactions"."id" or tr.in_transaction_id = "transactions"."id")
			and a_out.role = a_in.role
	)`;
	const crossTransfer = sql`(${isTransferSql} and not ${withinRole})`;

	const flows = await db
		.select({
			accountId: transactions.accountId,
			month: sql<string>`to_char(${transactions.bookingDate}, 'YYYY-MM')`,
			inFromOwn:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} > 0 and ${crossTransfer}), 0)`.mapWith(
					Number
				),
			outToOwn:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} < 0 and ${crossTransfer}), 0)`.mapWith(
					Number
				),
			income:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} > 0 and not ${isTransferSql}), 0)`.mapWith(
					Number
				),
			spent:
				sql<number>`coalesce(sum(${transactions.amountCents}) filter (where ${transactions.amountCents} < 0 and not ${isTransferSql}), 0)`.mapWith(
					Number
				)
		})
		.from(transactions)
		.where(
			and(
				eq(transactions.status, 'booked'),
				sql`${transactions.bookingDate} between ${from} and ${to}`
			)
		)
		.groupBy(transactions.accountId, sql`2`);

	const balances = await balanceSeries(db, months.map(monthEnd));
	const byKey = new Map(flows.map((f) => [`${f.accountId}|${f.month}`, f]));

	return own.map((a) => {
		const bal = balances.find((b) => b.accountId === a.id);
		const rows: MonthFlows[] = months.map((m, i) => {
			const f = byKey.get(`${a.id}|${m}`);
			const inFromOwn = f?.inFromOwn ?? 0;
			const outToOwn = f?.outToOwn ?? 0;
			return {
				month: m,
				inFromOwn,
				outToOwn,
				income: f?.income ?? 0,
				spent: f?.spent ?? 0,
				putAside: inFromOwn + outToOwn,
				balance: bal?.values[i] ?? null
			};
		});
		return {
			id: a.id,
			name: a.name,
			role: a.role,
			targetCents: a.target,
			months: rows,
			averagePutAside: Math.round(rows.reduce((s, r) => s + r.putAside, 0) / rows.length),
			monthsOnTarget: a.target ? rows.filter((r) => r.putAside >= a.target!).length : 0,
			totalSpent: rows.reduce((s, r) => s + r.spent, 0)
		};
	});
}

/** Net amount put aside per savings role over a period (for the dashboard). */
export async function putAsideByRole(db: Db, from: string, to: string) {
	const rows = await db
		.select({
			role: accounts.role,
			cents: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`.mapWith(Number)
		})
		.from(transactions)
		.innerJoin(accounts, eq(accounts.id, transactions.accountId))
		.where(
			and(
				eq(transactions.status, 'booked'),
				sql`${accounts.role} in ('short_term', 'long_term')`,
				sql`${transactions.bookingDate} between ${from} and ${to}`,
				isTransferSql,
				sql`not exists (
					select 1 from transfers tr
					join accounts a_out on a_out.id = tr.out_account_id
					join accounts a_in on a_in.id = tr.in_account_id
					where (tr.out_transaction_id = "transactions"."id" or tr.in_transaction_id = "transactions"."id")
						and a_out.role = a_in.role
				)`
			)
		)
		.groupBy(accounts.role);
	return {
		shortTerm: rows.find((r) => r.role === 'short_term')?.cents ?? 0,
		longTerm: rows.find((r) => r.role === 'long_term')?.cents ?? 0
	};
}
