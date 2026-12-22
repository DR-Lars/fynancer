import { sql } from 'drizzle-orm';
import type { Db } from '../db';
import { countsPersonal, myAmount, myPart, offBankShares, TX_ID } from './transactions';
import { categories, transactionCategories, transactions } from '../db/schema';

export interface MonthTotals {
	month: string; // YYYY-MM
	incomeCents: number;
	expenseCents: number; // negative
}

/** Income and spending per calendar month, without transfers and refused payments. */
export async function monthlyTotals(db: Db, from: string, to: string): Promise<MonthTotals[]> {
	// Your own part only (3.3): shared payments count for your part, repayments not at all,
	// and your part of costs someone else paid counts as spending.
	const rows = await db.execute<{ month: string; income: string; expense: string }>(sql`
		select month, sum(income) as income, sum(expense) as expense from (
			select to_char(${transactions.bookingDate}, 'YYYY-MM') as month,
				coalesce(sum(${myAmount}) filter (where ${myAmount} > 0), 0) as income,
				coalesce(sum(${myAmount}) filter (where ${myAmount} < 0), 0) as expense
			from ${transactions}
			where ${countsPersonal} and ${transactions.bookingDate} between ${from} and ${to}
			group by 1
			union all
			select to_char(o.date, 'YYYY-MM'), 0, sum(o.amount)
			from ${offBankShares} o
			where o.date between ${from} and ${to}
			group by 1
		) x
		group by 1 order by 1
	`);
	const byMonth = new Map(rows.map((r) => [r.month, r]));

	// Every month in the range, also the empty ones, so the chart has no gaps.
	const out: MonthTotals[] = [];
	const d = new Date(from.slice(0, 7) + '-01T00:00:00Z');
	const end = to.slice(0, 7);
	while (d.toISOString().slice(0, 7) <= end) {
		const m = d.toISOString().slice(0, 7);
		const r = byMonth.get(m);
		out.push({
			month: m,
			incomeCents: Number(r?.income ?? 0),
			expenseCents: Number(r?.expense ?? 0)
		});
		d.setUTCMonth(d.getUTCMonth() + 1);
	}
	return out;
}

export interface CategorySpend {
	categoryId: number | null;
	name: string;
	cents: number; // positive = money spent
}

/** Spending per main category (splits counted per part). Uncategorised spending is one bucket. */
export async function spendingByCategory(
	db: Db,
	from: string,
	to: string
): Promise<CategorySpend[]> {
	const rows = await db.execute<{ id: number | null; name: string; spent: string }>(sql`
		select id, name, -sum(part) as spent from (
			select coalesce(p.id, c.id) as id,
				coalesce(p.name, c.name, 'Uncategorised') as name,
				coalesce(${myPart(sql`tc.amount_cents`)}, ${myAmount}) as part
			from ${transactions}
			left join ${transactionCategories} tc on tc.transaction_id = ${TX_ID}
			left join ${categories} c on c.id = tc.category_id
			left join ${categories} p on p.id = c.parent_id
			where ${countsPersonal}
				and ${myAmount} < 0
				and ${transactions.bookingDate} between ${from} and ${to}
			union all
			select coalesce(p.id, c.id), coalesce(p.name, c.name, 'Uncategorised'), o.amount
			from ${offBankShares} o
			left join ${categories} c on c.id = o.category_id
			left join ${categories} p on p.id = c.parent_id
			where o.date between ${from} and ${to}
		) x
		group by 1, 2
		having sum(part) < 0
		order by 3 desc
	`);
	return rows.map((r) => ({ categoryId: r.id, name: r.name, cents: Number(r.spent) }));
}

/** Last date with data, so "this month" makes sense for imported history. */
export async function lastTransactionDate(db: Db): Promise<string | null> {
	const [r] = await db.execute<{ d: string | null }>(
		sql`select max(${transactions.bookingDate})::text as d from ${transactions}`
	);
	return r?.d ?? null;
}
