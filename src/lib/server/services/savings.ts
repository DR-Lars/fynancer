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

	// Money moved into (or out of) an account whose own transactions aren't imported:
	// only the other side exists, so count it here (e.g. pension savings paid from ING).
	const oneSided = await db.execute<{
		account_id: number;
		month: string;
		incoming: string;
		outgoing: string;
	}>(sql`
		select tr.in_account_id as account_id, to_char(t.booking_date, 'YYYY-MM') as month,
			-sum(t.amount_cents) as incoming, 0 as outgoing
		from transfers tr join transactions t on t.id = tr.out_transaction_id
		join accounts a_out on a_out.id = tr.out_account_id join accounts a_in on a_in.id = tr.in_account_id
		where tr.in_transaction_id is null and tr.status = 'confirmed' and a_out.role <> a_in.role
			and t.booking_date between ${from} and ${to}
		group by 1, 2
		union all
		select tr.out_account_id, to_char(t.booking_date, 'YYYY-MM'), 0, -sum(t.amount_cents)
		from transfers tr join transactions t on t.id = tr.in_transaction_id
		join accounts a_out on a_out.id = tr.out_account_id join accounts a_in on a_in.id = tr.in_account_id
		where tr.out_transaction_id is null and tr.status = 'confirmed' and a_out.role <> a_in.role
			and t.booking_date between ${from} and ${to}
		group by 1, 2
	`);

	const balances = await balanceSeries(db, months.map(monthEnd));
	const byKey = new Map(flows.map((f) => [`${f.accountId}|${f.month}`, { ...f }]));
	for (const o of oneSided) {
		const key = `${o.account_id}|${o.month}`;
		const f = byKey.get(key) ?? {
			accountId: Number(o.account_id),
			month: o.month,
			inFromOwn: 0,
			outToOwn: 0,
			income: 0,
			spent: 0
		};
		f.inFromOwn += Number(o.incoming);
		f.outToOwn += Number(o.outgoing);
		byKey.set(key, f);
	}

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

export interface PensionYear {
	accountId: number;
	name: string;
	year: number;
	paidCents: number;
	payments: number;
	capCents: number | null;
	taxRatePct: number | null;
	/** min(paid, cap) × rate. */
	expectedTaxReductionCents: number | null;
	remainingCents: number | null;
}

/**
 * Pension savings per calendar year: what went in (transfers into the pension account, also
 * when only the paying side is imported), against the tax-deductible cap.
 */
export async function pensionYears(db: Db, year: number): Promise<PensionYear[]> {
	const pension = await db
		.select({
			id: accounts.id,
			name: accounts.name,
			cap: accounts.yearlyCapCents,
			rate: accounts.taxRatePct
		})
		.from(accounts)
		.where(and(eq(accounts.isOwn, true), eq(accounts.type, 'pension')));
	const out: PensionYear[] = [];
	for (const p of pension) {
		const [r] = await db.execute<{ paid: string | null; n: string }>(sql`
			select sum(amount) as paid, count(*) as n from (
				select -t.amount_cents as amount from transfers tr join transactions t on t.id = tr.out_transaction_id
				where tr.in_account_id = ${p.id} and tr.status = 'confirmed' and extract(year from t.booking_date) = ${year}
				union all
				select t.amount_cents from transactions t
				where t.account_id = ${p.id} and t.status = 'booked' and t.amount_cents > 0
					and extract(year from t.booking_date) = ${year}
					and not exists (select 1 from transfers tr where tr.in_transaction_id = t.id and tr.out_transaction_id is not null)
			) x
		`);
		const paid = Number(r?.paid ?? 0);
		out.push({
			accountId: p.id,
			name: p.name,
			year,
			paidCents: paid,
			payments: Number(r?.n ?? 0),
			capCents: p.cap,
			taxRatePct: p.rate,
			expectedTaxReductionCents:
				p.cap !== null && p.rate !== null
					? Math.round((Math.min(paid, p.cap) * p.rate) / 100)
					: null,
			remainingCents: p.cap !== null ? Math.max(0, p.cap - paid) : null
		});
	}
	return out;
}
